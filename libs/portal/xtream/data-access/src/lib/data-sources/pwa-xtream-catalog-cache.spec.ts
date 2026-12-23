import { provideHttpClient } from '@angular/common/http';
import {
    HttpTestingController,
    provideHttpClientTesting,
    type TestRequest,
} from '@angular/common/http/testing';
import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    PlaylistsService,
    SettingsStore,
    XTREAM_OPEN_CATALOGS,
    type XtreamOpenCatalog,
} from '@iptvnator/services';
import {
    CONNECTION_KEY,
    prepareSourceConnection,
} from '@iptvnator/services/source-sync/connection';
import type { AuroraCatalog } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import {
    XtreamApiService,
    type XtreamCredentials,
} from '../services/xtream-api.service';
import {
    IndexedDbPwaCatalogStore,
    toPwaCatalogLists,
    type PwaCatalogStore,
} from './pwa-catalog-cache';
import { isPcCatalogRow } from './pc-catalog-rows';
import {
    PWA_CATALOG_RELOAD_GATE,
    PWA_CATALOG_STORE,
    PwaXtreamDataSource,
} from './pwa-xtream-data-source';

/**
 * 3R-TEL-CATALOGUE, the phone's side: the catalog the PC sent is kept in
 * IndexedDB and shown from it at once; the PC is asked, in the background,
 * whether it changed. Synthetic data only.
 */

const API_URL = 'http://pc.test:4334/api';
const ACCOUNT = 'server-account-1';
const KEY = `${ACCOUNT}:movie`;
const credentials: XtreamCredentials = {
    serverUrl: 'http://provider.test',
    username: 'synthetic-user',
    password: 'synthetic-password',
};
const catalogUrl = (type: string, account = ACCOUNT) =>
    `${API_URL}/v1/aurora/catalog/${account}/${type}`;

/** A movie catalog as the PC's database gives it: its own ids. */
function pcCatalog(
    version: string,
    titles: readonly string[] = ['Film A', 'Film B']
): AuroraCatalog {
    return {
        version,
        type: 'movie',
        categories: [
            {
                id: 7,
                name: 'Films',
                playlist_id: 'pc-account-1',
                type: 'movies',
                xtream_id: 201,
                hidden: false,
            },
        ],
        items: titles.map((title, index) => ({
            id: 1000 + index,
            category_id: 7,
            title,
            rating: '7',
            added: '1700000000',
            poster_url: `https://img.example/${index}.jpg`,
            epg_channel_id: null,
            tv_archive: null,
            tv_archive_duration: null,
            direct_source: null,
            xtream_id: 50 + index,
            type: 'movie',
            backdrop_url: null,
            release_year: 2020,
        })),
    };
}

interface FakeRequest {
    result: unknown;
    onsuccess: (() => void) | null;
    onerror: (() => void) | null;
}

interface FakeOpenRequest extends FakeRequest {
    onupgradeneeded: (() => void) | null;
    onblocked: (() => void) | null;
}

interface FakeTransaction {
    oncomplete: (() => void) | null;
    onerror: (() => void) | null;
    onabort: (() => void) | null;
    objectStore(): FakeObjectStore;
}

interface FakeObjectStore {
    get(key: string): FakeRequest;
    put(value: unknown, key: string): void;
    delete(key: string): void;
}

interface FakeIndexedDb {
    readonly factory: IDBFactory;
    readonly open: jest.Mock;
    readonly records: Map<string, unknown>;
}

const later = (run: () => void) => setTimeout(run, 0);
const copy = (value: unknown): unknown =>
    value === undefined ? undefined : JSON.parse(JSON.stringify(value));

/**
 * The little of IndexedDB the store uses, kept across « page loads » (each
 * new data source): a write is staged and lands only when its transaction
 * completes, as in a browser; `failWrites` aborts every write (no room).
 */
function fakeIndexedDb(
    options: { readonly failWrites?: boolean } = {}
): FakeIndexedDb {
    const records = new Map<string, unknown>();
    const stores = new Set<string>();
    const database = {
        objectStoreNames: { contains: (name: string) => stores.has(name) },
        createObjectStore: (name: string) => stores.add(name),
        close: () => undefined,
        transaction: (name: string, mode: string): FakeTransaction => {
            if (!stores.has(name)) throw new Error('NotFoundError');
            const staged: (() => void)[] = [];
            const objectStore: FakeObjectStore = {
                get: (key) => {
                    const request: FakeRequest = {
                        result: undefined,
                        onsuccess: null,
                        onerror: null,
                    };
                    later(() => {
                        request.result = copy(records.get(key));
                        request.onsuccess?.();
                    });
                    return request;
                },
                put: (value, key) => {
                    const kept = copy(value);
                    staged.push(() => records.set(key, kept));
                },
                delete: (key) => {
                    staged.push(() => records.delete(key));
                },
            };
            const transaction: FakeTransaction = {
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore: () => objectStore,
            };
            if (mode === 'readwrite') {
                later(() => {
                    if (options.failWrites) {
                        transaction.onabort?.();
                        return;
                    }
                    for (const apply of staged) apply();
                    transaction.oncomplete?.();
                });
            }
            return transaction;
        },
    };
    const open = jest.fn((): FakeOpenRequest => {
        const request: FakeOpenRequest = {
            result: database,
            onsuccess: null,
            onerror: null,
            onupgradeneeded: null,
            onblocked: null,
        };
        later(() => {
            if (!stores.has('catalogs')) request.onupgradeneeded?.();
            request.onsuccess?.();
        });
        return request;
    });
    return { factory: { open } as unknown as IDBFactory, open, records };
}

/** An IndexedDB that refuses everything, as a locked-down browser does. */
const throwingIndexedDb = {
    open: () => {
        throw new Error('SecurityError');
    },
} as unknown as IDBFactory;

async function settle(): Promise<void> {
    for (let turn = 0; turn < 25; turn++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}

/** The one request to `url`, once the source made it. */
async function nextRequest(
    http: HttpTestingController,
    url: string
): Promise<TestRequest> {
    for (let turn = 0; turn < 50; turn++) {
        const found = http.match(url);
        if (found.length) {
            expect(found).toHaveLength(1);
            return found[0];
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
    throw new Error(`No request to ${url}`);
}

interface OpenCatalogMock extends XtreamOpenCatalog {
    readonly reloadCategories: jest.Mock;
    readonly reloadCachedContent: jest.Mock;
}

function openCatalog(playlistId: string): OpenCatalogMock {
    return {
        playlistId: jest.fn(() => playlistId),
        updatePlaylist: jest.fn(),
        reloadCategories: jest.fn(() => Promise.resolve()),
        reloadCachedContent: jest.fn(() => Promise.resolve()),
    };
}

describe('PwaXtreamDataSource with the PC catalog (3R-TEL-CATALOGUE)', () => {
    let apiService: { getStreams: jest.Mock; getCategories: jest.Mock };
    let dataSource: PwaXtreamDataSource;
    let http: HttpTestingController;
    let fake: FakeIndexedDb;

    function load(
        store: PwaCatalogStore,
        gate?: () => Promise<void>,
        frenchOnly?: WritableSignal<boolean>
    ): void {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                { provide: XtreamApiService, useValue: apiService },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylistById: jest.fn(() => of(undefined)),
                        transformPlaylistMeta: jest.fn(() => of(null)),
                    },
                },
                { provide: PWA_CATALOG_STORE, useValue: store },
                ...(gate
                    ? [{ provide: PWA_CATALOG_RELOAD_GATE, useValue: gate }]
                    : []),
                ...(frenchOnly
                    ? [
                          {
                              provide: SettingsStore,
                              useValue: { showFrenchContentOnly: frenchOnly },
                          },
                      ]
                    : []),
            ],
        });
        dataSource = TestBed.inject(PwaXtreamDataSource);
        http = TestBed.inject(HttpTestingController);
    }

    // Any catalogue row: a live channel has no title (it reads undefined).
    const titles = (items: readonly object[]) =>
        items.map((item) => ('title' in item ? item.title : undefined));

    beforeEach(async () => {
        localStorage.clear();
        localStorage.setItem(
            CONNECTION_KEY,
            JSON.stringify({
                apiUrl: API_URL,
                instanceId: 'synthetic-instance',
            })
        );
        await prepareSourceConnection();
        apiService = { getStreams: jest.fn(), getCategories: jest.fn() };
        fake = fakeIndexedDb();
        load(new IndexedDbPwaCatalogStore(() => fake.factory));
    });

    afterEach(async () => {
        await settle();
        http.verify();
        localStorage.clear();
        await prepareSourceConnection();
    });

    it('first opening with nothing kept: takes the list from the PC, keeps it, never asks the provider', async () => {
        const content = dataSource.getContent(ACCOUNT, credentials, 'movie');
        const request = await nextRequest(http, catalogUrl('movie'));

        expect(request.request.method).toBe('GET');
        expect(request.request.headers.has('If-None-Match')).toBe(false);
        request.flush(pcCatalog('v1'), { headers: { ETag: '"v1"' } });

        const items = await content;
        expect(titles(items)).toEqual(['Film A', 'Film B']);
        // The phone's own shape: the provider's ids, never the PC's.
        expect(items[0]).toMatchObject({
            id: 50,
            xtream_id: 50,
            stream_id: 50,
            category_id: '201',
            name: 'Film A',
            poster_url: 'https://img.example/0.jpg',
            stream_icon: 'https://img.example/0.jpg',
            type: 'movie',
        });
        const categories = await dataSource.getCategories(
            ACCOUNT,
            credentials,
            'vod'
        );
        expect(categories).toEqual([
            { category_id: '201', category_name: 'Films', parent_id: 0 },
        ]);
        // Filtered on the PC already, with its exceptions (C40 B): marked
        // as such up to what the store reads (3R-TEL-LANGUE-CONTENU-F5).
        expect(items.every(isPcCatalogRow)).toBe(true);
        expect(categories.every(isPcCatalogRow)).toBe(true);
        expect(apiService.getStreams).not.toHaveBeenCalled();
        expect(apiService.getCategories).not.toHaveBeenCalled();

        await settle();
        expect(fake.records.get(KEY)).toEqual(pcCatalog('v1'));
    });

    it('next opening (a new page, the same device): the kept list before any answer, then If-None-Match; 304 changes nothing', async () => {
        const first = dataSource.getContent(ACCOUNT, credentials, 'movie');
        (await nextRequest(http, catalogUrl('movie'))).flush(pcCatalog('v1'));
        await first;
        await settle();
        http.verify();

        const reloads = openCatalog(ACCOUNT);
        load(new IndexedDbPwaCatalogStore(() => fake.factory));
        TestBed.inject(XTREAM_OPEN_CATALOGS).add(reloads);

        // Resolves with nothing answered on the network yet.
        const items = await dataSource.getContent(
            ACCOUNT,
            credentials,
            'movie'
        );
        expect(titles(items)).toEqual(['Film A', 'Film B']);

        const check = await nextRequest(http, catalogUrl('movie'));
        expect(check.request.headers.get('If-None-Match')).toBe('"v1"');
        check.flush(null, { status: 304, statusText: 'Not Modified' });
        await settle();

        await expect(
            dataSource.getContent(ACCOUNT, credentials, 'movie')
        ).resolves.toBe(items);
        expect(fake.records.get(KEY)).toEqual(pcCatalog('v1'));
        expect(reloads.reloadCategories).not.toHaveBeenCalled();
        expect(apiService.getStreams).not.toHaveBeenCalled();
    });

    it('a new version from the PC replaces the list and the kept one, and the open lists of this account read it again', async () => {
        fake.records.set(KEY, pcCatalog('v1'));
        const mine = openCatalog(ACCOUNT);
        const other = openCatalog('another-account');
        TestBed.inject(XTREAM_OPEN_CATALOGS).add(mine).add(other);

        const items = await dataSource.getContent(
            ACCOUNT,
            credentials,
            'movie'
        );
        expect(titles(items)).toEqual(['Film A', 'Film B']);

        const check = await nextRequest(http, catalogUrl('movie'));
        expect(check.request.headers.get('If-None-Match')).toBe('"v1"');
        check.flush(pcCatalog('v2', ['Film C']), {
            headers: { ETag: '"v2"' },
        });
        await settle();

        expect(fake.records.get(KEY)).toEqual(pcCatalog('v2', ['Film C']));
        expect(
            titles(await dataSource.getContent(ACCOUNT, credentials, 'movie'))
        ).toEqual(['Film C']);
        expect(mine.reloadCategories).toHaveBeenCalledTimes(1);
        expect(mine.reloadCachedContent).toHaveBeenCalledTimes(1);
        expect(other.reloadCategories).not.toHaveBeenCalled();
    });

    it('the open lists wait for the gate (nothing playing) before they read a new version again', async () => {
        let openGate!: () => void;
        const gate = jest.fn(
            () =>
                new Promise<void>((resolve) => {
                    openGate = resolve;
                })
        );
        load(new IndexedDbPwaCatalogStore(() => fake.factory), gate);
        fake.records.set(KEY, pcCatalog('v1'));
        const mine = openCatalog(ACCOUNT);
        TestBed.inject(XTREAM_OPEN_CATALOGS).add(mine);

        await dataSource.getContent(ACCOUNT, credentials, 'movie');
        (await nextRequest(http, catalogUrl('movie'))).flush(
            pcCatalog('v2', ['Film C'])
        );
        await settle();

        expect(gate).toHaveBeenCalledTimes(1);
        expect(mine.reloadCategories).not.toHaveBeenCalled();
        openGate();
        await settle();
        expect(mine.reloadCategories).toHaveBeenCalledTimes(1);
        expect(mine.reloadCachedContent).toHaveBeenCalledTimes(1);
    });

    it('a new version after the session left the account is kept, without refilling the session', async () => {
        fake.records.set(KEY, pcCatalog('v1'));
        const mine = openCatalog(ACCOUNT);
        TestBed.inject(XTREAM_OPEN_CATALOGS).add(mine);

        await dataSource.getContent(ACCOUNT, credentials, 'movie');
        const check = await nextRequest(http, catalogUrl('movie'));
        dataSource.clearSessionCache(ACCOUNT);
        check.flush(pcCatalog('v2', ['Film C']));
        await settle();

        expect(fake.records.get(KEY)).toEqual(pcCatalog('v2', ['Film C']));
        // The session's own lists, read without opening the kept catalog
        // (`hasContent` opens it since 3R-DIRECT-VIDE-PORTAIL-INDISPO-F5).
        await expect(
            dataSource.getCachedContent(ACCOUNT, 'movie')
        ).resolves.toEqual([]);
        expect(mine.reloadCategories).not.toHaveBeenCalled();
    });

    it('the account left then opened again while its check is on the way: still one GET, shared', async () => {
        fake.records.set(KEY, pcCatalog('v1'));
        await dataSource.getContent(ACCOUNT, credentials, 'movie');
        const check = await nextRequest(http, catalogUrl('movie'));
        dataSource.clearSessionCache(ACCOUNT);

        // The kept list again, at once; the check already asked is shared.
        const again = await dataSource.getContent(
            ACCOUNT,
            credentials,
            'movie'
        );
        expect(titles(again)).toEqual(['Film A', 'Film B']);
        await settle();
        expect(http.match(catalogUrl('movie'))).toHaveLength(0);

        check.flush(pcCatalog('v2', ['Film C']));
        await settle();
        expect(fake.records.get(KEY)).toEqual(pcCatalog('v2', ['Film C']));
        expect(
            titles(await dataSource.getContent(ACCOUNT, credentials, 'movie'))
        ).toEqual(['Film C']);
        http.verify();
    });

    it('404 with nothing kept: the path of before, through the provider', async () => {
        apiService.getStreams.mockResolvedValue([
            { stream_id: 9, name: 'Provider Film', category_id: '3' },
        ]);
        const onPhaseChange = jest.fn();
        const content = dataSource.getContent(
            ACCOUNT,
            credentials,
            'movie',
            undefined,
            undefined,
            { onPhaseChange }
        );
        (await nextRequest(http, catalogUrl('movie'))).flush(
            { code: 'not_found' },
            { status: 404, statusText: 'Not Found' }
        );

        const items = await content;
        expect(items.map((item) => item.name)).toEqual(['Provider Film']);
        // The provider's rows: the phone's « French only » applies to them.
        expect(items.some(isPcCatalogRow)).toBe(false);
        expect(apiService.getStreams).toHaveBeenCalledTimes(1);
        // The remote phase once, not again for the provider.
        expect(onPhaseChange.mock.calls).toEqual([
            ['loading-cached'],
            ['loading-movies'],
        ]);
        await settle();
        expect(fake.records.size).toBe(0);
    });

    it('a network outage with a kept list: the kept list stays, nothing fails', async () => {
        fake.records.set(KEY, pcCatalog('v1'));

        const items = await dataSource.getContent(
            ACCOUNT,
            credentials,
            'movie'
        );
        (await nextRequest(http, catalogUrl('movie'))).error(
            new ProgressEvent('error')
        );
        await settle();

        await expect(
            dataSource.getContent(ACCOUNT, credentials, 'movie')
        ).resolves.toBe(items);
        expect(titles(items)).toEqual(['Film A', 'Film B']);
        expect(fake.records.get(KEY)).toEqual(pcCatalog('v1'));
        expect(apiService.getStreams).not.toHaveBeenCalled();
    });

    it('a body that is not a catalog of this type, with nothing kept: the provider, as before', async () => {
        apiService.getStreams.mockResolvedValue([
            { stream_id: 9, name: 'Provider Film', category_id: '3' },
        ]);
        const content = dataSource.getContent(ACCOUNT, credentials, 'movie');
        (await nextRequest(http, catalogUrl('movie'))).flush({
            ...pcCatalog('v1'),
            type: 'series',
        });

        expect((await content).map((item) => item.name)).toEqual([
            'Provider Film',
        ]);
        await settle();
        expect(fake.records.size).toBe(0);
    });

    it('a damaged kept catalog reads as nothing kept, then is replaced by the PC one', async () => {
        fake.records.set(KEY, { version: 'v1', type: 'movie', items: 'x' });
        const store = new IndexedDbPwaCatalogStore(() => fake.factory);
        await expect(store.read(ACCOUNT, 'movie')).resolves.toBeNull();
        // Kept under the live key, but a movie catalog.
        fake.records.set(`${ACCOUNT}:live`, pcCatalog('v1'));
        await expect(store.read(ACCOUNT, 'live')).resolves.toBeNull();

        const content = dataSource.getContent(ACCOUNT, credentials, 'movie');
        const request = await nextRequest(http, catalogUrl('movie'));
        expect(request.request.headers.has('If-None-Match')).toBe(false);
        request.flush(pcCatalog('v2'));

        expect(titles(await content)).toEqual(['Film A', 'Film B']);
        await settle();
        expect(fake.records.get(KEY)).toEqual(pcCatalog('v2'));
    });

    it('an IndexedDB that throws, or none at all: null, false, no throw — and the page still takes the PC list', async () => {
        const refused = new IndexedDbPwaCatalogStore(() => throwingIndexedDb);
        await expect(refused.read(ACCOUNT, 'movie')).resolves.toBeNull();
        await expect(refused.write(ACCOUNT, pcCatalog('v1'))).resolves.toBe(
            false
        );
        await expect(refused.remove(ACCOUNT)).resolves.toBeUndefined();
        const absent = new IndexedDbPwaCatalogStore(() => undefined);
        await expect(absent.read(ACCOUNT, 'movie')).resolves.toBeNull();

        load(refused);
        const content = dataSource.getContent(ACCOUNT, credentials, 'movie');
        const request = await nextRequest(http, catalogUrl('movie'));
        expect(request.request.headers.has('If-None-Match')).toBe(false);
        request.flush(pcCatalog('v1'));
        expect(titles(await content)).toEqual(['Film A', 'Film B']);
        expect(apiService.getStreams).not.toHaveBeenCalled();
    });

    it('a write that aborts (no room) keeps the catalog that was there, whole', async () => {
        const full = fakeIndexedDb({ failWrites: true });
        full.records.set(KEY, pcCatalog('v1'));
        const store = new IndexedDbPwaCatalogStore(() => full.factory);

        await expect(store.write(ACCOUNT, pcCatalog('v2'))).resolves.toBe(
            false
        );
        expect(full.records.get(KEY)).toEqual(pcCatalog('v1'));
        await expect(store.read(ACCOUNT, 'movie')).resolves.toEqual(
            pcCatalog('v1')
        );
    });

    it('two openings of the same type at once, and its categories: one GET', async () => {
        const first = dataSource.getContent(ACCOUNT, credentials, 'movie');
        const second = dataSource.getContent(ACCOUNT, credentials, 'movie');
        const categories = dataSource.getCategories(
            ACCOUNT,
            credentials,
            'vod'
        );
        const request = await nextRequest(http, catalogUrl('movie'));
        await settle();
        expect(http.match(catalogUrl('movie'))).toHaveLength(0);
        request.flush(pcCatalog('v1'));

        const [a, b, c] = await Promise.all([first, second, categories]);
        expect(a).toBe(b);
        expect(titles(a)).toEqual(['Film A', 'Film B']);
        expect(c).toEqual([
            { category_id: '201', category_name: 'Films', parent_id: 0 },
        ]);
        expect(fake.open).toHaveBeenCalledTimes(1);
    });

    it('search, catalog lookup and the database categories read the PC list as they read the provider one', async () => {
        fake.records.set(KEY, pcCatalog('v1'));
        await dataSource.getContent(ACCOUNT, credentials, 'movie');
        (await nextRequest(http, catalogUrl('movie'))).flush(null, {
            status: 304,
            statusText: 'Not Modified',
        });

        const found = await dataSource.searchContent(ACCOUNT, 'film b', [
            'movie',
        ]);
        expect(titles(found)).toEqual(['Film B']);
        await expect(
            dataSource.getContentByXtreamId(51, ACCOUNT, 'movie')
        ).resolves.toMatchObject({ title: 'Film B', xtream_id: 51 });
        await expect(
            dataSource.getAllCategories(ACCOUNT, 'movies')
        ).resolves.toEqual([
            {
                id: 201,
                name: 'Films',
                playlist_id: ACCOUNT,
                type: 'movies',
                xtream_id: 201,
                hidden: false,
            },
        ]);
    });

    it('without the PC server: neither IndexedDB nor the PC, the provider as before', async () => {
        localStorage.removeItem(CONNECTION_KEY);
        await prepareSourceConnection();
        apiService.getStreams.mockResolvedValue([
            { stream_id: 9, name: 'Provider Film', category_id: '3' },
        ]);
        const onPhaseChange = jest.fn();

        const content = dataSource.getContent(
            ACCOUNT,
            credentials,
            'movie',
            undefined,
            undefined,
            { onPhaseChange }
        );
        // Asked in the same turn, as before.
        expect(apiService.getStreams).toHaveBeenCalledTimes(1);
        expect((await content).map((item) => item.name)).toEqual([
            'Provider Film',
        ]);
        expect(onPhaseChange.mock.calls).toEqual([['loading-movies']]);
        expect(fake.open).not.toHaveBeenCalled();
    });

    it('a deleted account takes its kept catalogs with it, and only its own', async () => {
        fake.records.set(KEY, pcCatalog('v1'));
        fake.records.set(`${ACCOUNT}:live`, { version: 'l1' });
        fake.records.set(`${ACCOUNT}:series`, { version: 's1' });
        fake.records.set('another-account:movie', pcCatalog('v1'));

        await dataSource.deletePlaylist(ACCOUNT);

        expect([...fake.records.keys()]).toEqual(['another-account:movie']);
    });

    it('turns the PC rows of each type into the phone shape: provider ids, provider categories as they are', () => {
        const series = toPwaCatalogLists({
            version: 's1',
            type: 'series',
            categories: [
                { id: 3, name: 'Drama', type: 'series', xtream_id: 30 },
                'not a row',
            ],
            items: [
                {
                    id: 900,
                    category_id: 3,
                    title: 'Show',
                    poster_url: 'https://img.example/s.jpg',
                    xtream_id: 77,
                    type: 'series',
                },
                null,
            ],
        });
        expect(series.categories).toEqual([
            { category_id: '30', category_name: 'Drama', parent_id: 0 },
        ]);
        expect(series.items).toHaveLength(1);
        expect(series.categories.every(isPcCatalogRow)).toBe(true);
        expect(series.items.every(isPcCatalogRow)).toBe(true);
        expect(series.items[0]).toMatchObject({
            id: 77,
            series_id: 77,
            cover: 'https://img.example/s.jpg',
            category_id: '30',
            name: 'Show',
            type: 'series',
        });

        const live = toPwaCatalogLists({
            version: 'l1',
            type: 'live',
            categories: [
                { category_id: '5', category_name: 'News', parent_id: 0 },
            ],
            items: [
                {
                    stream_id: 12,
                    name: 'Channel',
                    category_id: '5',
                    stream_icon: 'https://img.example/c.png',
                },
            ],
        });
        expect(live.categories).toEqual([
            { category_id: '5', category_name: 'News', parent_id: 0 },
        ]);
        expect(live.items[0]).toMatchObject({
            id: 12,
            stream_id: 12,
            category_id: '5',
            poster_url: 'https://img.example/c.png',
            stream_type: 'live',
            type: 'live',
        });
    });

    it('a PC that marks its rows: listed under the phone’s own « French only », and again on the open screens when it changes (3R-DIRECT-FR-TOUJOURS-F5)', async () => {
        // Hugo, 8 Dec 2026 at 14:35 and 14:50: the phone's box changed
        // nothing — the PC's box of the last push decided.
        const frenchOnly = signal(true);
        load(
            new IndexedDbPwaCatalogStore(() => fake.factory),
            undefined,
            frenchOnly
        );
        const mine = openCatalog(ACCOUNT);
        TestBed.inject(XTREAM_OPEN_CATALOGS).add(mine);
        const base = pcCatalog('m1', [
            'Film FR',
            'DE - Film',
            'NL - Film entendu',
        ]);
        const marks = [1, 0, 2];
        const marked: AuroraCatalog = {
            ...base,
            categories: [
                {
                    id: 2_000_000_001,
                    name: 'Aussi en français',
                    type: 'movies',
                    xtream_id: 2_000_000_001,
                    fr: 2,
                },
                { ...(base.categories[0] as object), fr: 1 },
            ],
            items: base.items.map((item, index) => ({
                ...(item as object),
                fr: marks[index],
            })),
        };

        const first = dataSource.getContent(ACCOUNT, credentials, 'movie');
        (await nextRequest(http, catalogUrl('movie'))).flush(marked, {
            headers: { ETag: '"m1"' },
        });
        const ticked = await first;
        expect(titles(ticked)).toEqual(['Film FR', 'NL - Film entendu']);
        expect(ticked.map((item) => item.category_id)).toEqual([
            '201',
            '2000000001',
        ]);
        expect(
            (await dataSource.getCategories(ACCOUNT, credentials, 'vod')).map(
                (category) => category.category_name
            )
        ).toEqual(['Aussi en français', 'Films']);
        await settle();
        expect(mine.reloadCategories).not.toHaveBeenCalled();

        frenchOnly.set(false);
        TestBed.tick();
        await settle();
        // The open screens read their lists again…
        expect(mine.reloadCategories).toHaveBeenCalledTimes(1);
        expect(mine.reloadCachedContent).toHaveBeenCalledTimes(1);
        // …from the device's copy, under the new box, every row back in its
        // own category; then the PC is asked, in the background, as on any
        // next opening.
        const unticked = await dataSource.getContent(
            ACCOUNT,
            credentials,
            'movie'
        );
        expect(titles(unticked)).toEqual([
            'Film FR',
            'DE - Film',
            'NL - Film entendu',
        ]);
        expect(unticked.every((item) => item.category_id === '201')).toBe(true);
        expect(
            (await dataSource.getCategories(ACCOUNT, credentials, 'vod')).map(
                (category) => category.category_name
            )
        ).toEqual(['Films']);
        const check = await nextRequest(http, catalogUrl('movie'));
        expect(check.request.headers.get('If-None-Match')).toBe('"m1"');
        check.flush(null, { status: 304, statusText: 'Not Modified' });
        expect(apiService.getStreams).not.toHaveBeenCalled();
    });

    it('a title left out beside its French copy is neither listed nor searched, yet a favorite of it is never « gone from the catalog » (Hugo, 20 Dec 2026 at 01:25)', async () => {
        load(
            new IndexedDbPwaCatalogStore(() => fake.factory),
            undefined,
            signal(true)
        );
        const base = pcCatalog('l1', ['FR - Heat', 'NL - Heat']);
        const first = dataSource.getContent(ACCOUNT, credentials, 'movie');
        (await nextRequest(http, catalogUrl('movie'))).flush(
            {
                ...base,
                categories: [{ ...(base.categories[0] as object), fr: 1 }],
                items: base.items.map((item, index) => ({
                    ...(item as object),
                    fr: [1, 3][index],
                })),
            },
            { headers: { ETag: '"l1"' } }
        );
        expect(titles(await first)).toEqual(['FR - Heat']);
        expect(
            titles(await dataSource.searchContent(ACCOUNT, 'heat', ['movie']))
        ).toEqual(['FR - Heat']);
        expect(
            await dataSource.getContentByXtreamId(51, ACCOUNT, 'movie')
        ).toMatchObject({ title: 'NL - Heat', category_id: '2000000001' });
        // 3.38: a favorite kept by the PC's server reads its poster here.
        const everyLanguage = await dataSource.getContent(
            ACCOUNT,
            credentials,
            'movie',
            undefined,
            undefined,
            { everyLanguage: true }
        );
        expect(titles(everyLanguage)).toEqual(['FR - Heat', 'NL - Heat']);
        await dataSource.addFavorite({ id: 51, type: 'movie' }, ACCOUNT);
        expect(titles(await dataSource.getFavorites(ACCOUNT))).toEqual([
            'NL - Heat',
        ]);
        await settle();
    });

    // 3R-TEL-CATEGORIES-PC-VERS-TEL-F5 (Hugo, 8 Dec 2026 at 22:16, TESTS.md:
    // « x mais si je fais l'inverse cache sur pc rien n'est envoye au
    // portable naormal? »): before, the PC's catalog was asked once a session.
    describe('the catalogs opened, asked again (pwa-catalog-follow)', () => {
        let added: jest.SpyInstance;

        beforeEach(() => {
            added = jest.spyOn(window, 'addEventListener');
        });

        afterEach(() => added.mockRestore());

        const focusListeners = () =>
            added.mock.calls.filter(([type]) => type === 'focus').length;

        it('back on the app: each type opened asked with the version shown; a new one is read by the open lists', async () => {
            fake.records.set(KEY, pcCatalog('v1'));
            fake.records.set(`${ACCOUNT}:series`, {
                ...pcCatalog('s1', []),
                type: 'series',
                categories: [],
            });
            const mine = openCatalog(ACCOUNT);
            TestBed.inject(XTREAM_OPEN_CATALOGS).add(mine);

            await dataSource.getContent(ACCOUNT, credentials, 'movie');
            await dataSource.getCategories(ACCOUNT, credentials, 'series');
            for (const type of ['movie', 'series']) {
                (await nextRequest(http, catalogUrl(type))).flush(null, {
                    status: 304,
                    statusText: 'Not Modified',
                });
            }
            await settle();
            // Followed from the first catalog opened, once for the session.
            expect(focusListeners()).toBe(1);

            document.dispatchEvent(new Event('visibilitychange'));
            const movies = await nextRequest(http, catalogUrl('movie'));
            expect(movies.request.headers.get('If-None-Match')).toBe('"v1"');
            movies.flush(pcCatalog('v2', ['Film C']));
            const series = await nextRequest(http, catalogUrl('series'));
            expect(series.request.headers.get('If-None-Match')).toBe('"s1"');
            series.flush(null, { status: 304, statusText: 'Not Modified' });
            await settle();

            expect(mine.reloadCategories).toHaveBeenCalledTimes(1);
            expect(
                titles(
                    await dataSource.getContent(ACCOUNT, credentials, 'movie')
                )
            ).toEqual(['Film C']);
            expect(fake.records.get(KEY)).toEqual(pcCatalog('v2', ['Film C']));
            expect(focusListeners()).toBe(1);
        });

        it('an account the session forgot is no longer asked', async () => {
            fake.records.set(KEY, pcCatalog('v1'));
            await dataSource.getContent(ACCOUNT, credentials, 'movie');
            (await nextRequest(http, catalogUrl('movie'))).flush(null, {
                status: 304,
                statusText: 'Not Modified',
            });
            await settle();

            dataSource.clearSessionCache(ACCOUNT);
            window.dispatchEvent(new Event('focus'));
            await settle();
            expect(http.match(catalogUrl('movie'))).toHaveLength(0);
        });

        it('a follow that did not load (its chunk, offline): the next catalog opened tries again', async () => {
            let loads = 0;
            jest.doMock('./pwa-catalog-follow', () => {
                loads++;
                if (loads === 1) throw new Error('ChunkLoadError');
                return jest.requireActual('./pwa-catalog-follow');
            });
            try {
                fake.records.set(KEY, pcCatalog('v1'));
                fake.records.set(`${ACCOUNT}:series`, {
                    ...pcCatalog('s1', []),
                    type: 'series',
                    categories: [],
                });
                await dataSource.getContent(ACCOUNT, credentials, 'movie');
                (await nextRequest(http, catalogUrl('movie'))).flush(null, {
                    status: 304,
                    statusText: 'Not Modified',
                });
                await settle();
                expect(loads).toBe(1);
                expect(focusListeners()).toBe(0);

                await dataSource.getCategories(ACCOUNT, credentials, 'series');
                (await nextRequest(http, catalogUrl('series'))).flush(null, {
                    status: 304,
                    statusText: 'Not Modified',
                });
                await settle();
                expect(loads).toBe(2);
                expect(focusListeners()).toBe(1);
            } finally {
                jest.dontMock('./pwa-catalog-follow');
            }
        });

        it('without the PC’s server, nothing is followed', async () => {
            localStorage.clear();
            await prepareSourceConnection();
            apiService.getCategories.mockResolvedValue([]);
            await dataSource.getCategories(ACCOUNT, credentials, 'vod');
            await settle();
            expect(focusListeners()).toBe(0);
        });
    });
});
