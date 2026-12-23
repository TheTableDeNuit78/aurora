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
import {
    keepPhoneCategories,
    readPhoneCategories,
} from '@iptvnator/services/xtream-phone-categories';
import {
    PC_CATALOG_FRENCH,
    type AuroraCatalog,
    type Playlist,
} from '@iptvnator/shared/interfaces';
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
import { isShownByHand } from './french-only-rows';
import { isPcCatalogRow } from './pc-catalog-rows';
import { PROVIDER_LISTS_DAY_MS, UNTOUCHED_MS } from './provider-catalog-kept';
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
    put(value: unknown, key: string): FakeRequest;
    delete(key: string): FakeRequest;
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
 * completes — once its last request answered —, as in a browser;
 * `failWrites` aborts every write (no room).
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
            let waiting = 0;
            const answer = (result: () => unknown): FakeRequest => {
                const request: FakeRequest = {
                    result: undefined,
                    onsuccess: null,
                    onerror: null,
                };
                waiting++;
                later(() => {
                    request.result = result();
                    request.onsuccess?.();
                    if (--waiting > 0 || mode !== 'readwrite') return;
                    if (options.failWrites) {
                        transaction.onabort?.();
                        return;
                    }
                    for (const apply of staged) apply();
                    transaction.oncomplete?.();
                });
                return request;
            };
            const objectStore: FakeObjectStore = {
                get: (key) => answer(() => copy(records.get(key))),
                put: (value, key) => {
                    const kept = copy(value);
                    staged.push(() => records.set(key, kept));
                    return answer(() => key);
                },
                delete: (key) => {
                    staged.push(() => records.delete(key));
                    return answer(() => undefined);
                },
            };
            const transaction: FakeTransaction = {
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore: () => objectStore,
            };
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
    let account: Partial<Playlist> | undefined;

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
                        getPlaylistById: jest.fn(() => of(account)),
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
        account = undefined;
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

    // 3.39 — Hugo, 23 Dec 2026 at 02:26, on his phone: « quand je reviens
    // j'ai direct l'écran de chargement » ; 02:54: « C'est vraiment tout le
    // temps ». The phone app has no PC: each new page downloaded it all again.
    describe('the provider’s own lists, kept by the phone app (provider-catalog-kept)', () => {
        const HEAD = `provider:${ACCOUNT}:movie`;
        const phone = globalThis as { AuroraPhone?: unknown };
        const FILMS = {
            category_id: '201',
            category_name: 'Films',
            parent_id: 0,
        };
        const film = (index: number, more: object = {}) => ({
            stream_id: 50 + index,
            name: `Film ${index}`,
            category_id: '201',
            stream_icon: `https://img.example/${index}.jpg`,
            rating: 7,
            ...more,
        });
        const films = (count: number) =>
            Array.from({ length: count }, (_, index) => film(index));

        function providerGives(
            rows: readonly object[],
            categories: readonly object[] = [FILMS]
        ): void {
            apiService.getStreams.mockReset().mockResolvedValue(rows);
            apiService.getCategories.mockReset().mockResolvedValue(categories);
        }

        /** The app opened again on the same phone, the provider silent. */
        function newPage(
            gate?: () => Promise<void>,
            frenchOnly?: WritableSignal<boolean>,
            factory: IDBFactory = fake.factory
        ): void {
            apiService.getStreams
                .mockReset()
                .mockRejectedValue(new Error('No provider'));
            apiService.getCategories
                .mockReset()
                .mockRejectedValue(new Error('No provider'));
            load(new IndexedDbPwaCatalogStore(() => factory), gate, frenchOnly);
        }

        /** Asked as the screens do, with what the account says now. */
        const movies = (options?: { onPhaseChange: (phase: string) => void }) =>
            dataSource.getContent(
                ACCOUNT,
                {
                    ...credentials,
                    serverUrl: account?.serverUrl ?? credentials.serverUrl,
                },
                'movie',
                undefined,
                undefined,
                options
            );
        const parts = () =>
            [...fake.records.keys()].flatMap((key) => key.split(HEAD).slice(1));

        beforeEach(async () => {
            localStorage.removeItem(CONNECTION_KEY);
            await prepareSourceConnection();
            phone.AuroraPhone = { tell: jest.fn() };
            account = {
                _id: ACCOUNT,
                title: 'Synthetic',
                serverUrl: credentials.serverUrl,
                username: credentials.username,
                password: credentials.password,
            };
        });

        afterEach(() => {
            jest.useRealTimers();
            delete phone.AuroraPhone;
            delete (navigator as { connection?: unknown }).connection;
        });

        it('a new page shows them at once, whole, without asking the provider, nor its loading screen', async () => {
            providerGives(films(2_500));
            const first = await movies();
            await settle();
            expect(first).toHaveLength(2_500);
            expect(apiService.getStreams).toHaveBeenCalledTimes(1);
            // In parts, which the page reads without holding still.
            expect(parts().sort()).toEqual(['', ':0', ':1', ':2']);
            expect(JSON.stringify([...fake.records])).not.toContain(
                credentials.password
            );

            newPage();
            const onPhaseChange = jest.fn();
            await expect(movies({ onPhaseChange })).resolves.toEqual(first);
            // The one phase that never raises the loading screen.
            expect(onPhaseChange.mock.calls).toEqual([['loading-cached']]);
            newPage();
            await expect(
                dataSource.getCategories(ACCOUNT, credentials, 'vod')
            ).resolves.toEqual([FILMS]);

            // What the store asks first, before any list.
            newPage();
            await expect(
                dataSource.hasCategories(ACCOUNT, 'movies')
            ).resolves.toBe(true);
            await expect(dataSource.hasContent(ACCOUNT, 'movie')).resolves.toBe(
                true
            );
            await expect(
                dataSource.hasContent(ACCOUNT, 'series')
            ).resolves.toBe(false);
            await settle();
            expect(apiService.getStreams).not.toHaveBeenCalled();
            expect(apiService.getCategories).not.toHaveBeenCalled();
        });

        it('kept in every language: the box decides when they are read (3.38)', async () => {
            const english = { category_id: '2', category_name: '|AS| ENGLISH' };
            providerGives(
                [film(0), film(1, { category_id: '2' })],
                [FILMS, english]
            );
            const frenchOnly = signal(true);
            newPageKeeping(frenchOnly);
            await dataSource.getCategories(ACCOUNT, credentials, 'vod');
            expect(titles(await movies())).toEqual(['Film 0']);
            await settle();

            newPage(undefined, frenchOnly);
            await expect(
                dataSource.getCategories(ACCOUNT, credentials, 'vod')
            ).resolves.toEqual([FILMS]);
            newPage(undefined, frenchOnly);
            expect(titles(await movies())).toEqual(['Film 0']);
            frenchOnly.set(false);
            expect(titles(await movies())).toEqual(['Film 0', 'Film 1']);
            await expect(
                dataSource.getCategories(ACCOUNT, credentials, 'vod')
            ).resolves.toEqual([FILMS, english]);
            expect(apiService.getStreams).not.toHaveBeenCalled();
        });

        // 4.5 — Hugo, 23 Dec 2026 at 03:22: « Tout doit se gérer directement
        // dans l'application ». His categories, without a PC.
        describe('his categories (4.5)', () => {
            const HORROR = {
                category_id: '203',
                category_name: 'Horreur',
                parent_id: 0,
            };
            const ENGLISH = {
                category_id: '2',
                category_name: '|AS| ENGLISH',
                parent_id: 0,
            };
            const GERMAN = {
                category_id: '3',
                category_name: '|DE| KRIMI',
                parent_id: 0,
            };
            const categories = () =>
                dataSource.getCategories(ACCOUNT, credentials, 'vod');

            /** Every list on the phone, then a new page, the provider silent. */
            async function onThePhone(
                rows: readonly object[],
                named: readonly object[],
                frenchOnly?: WritableSignal<boolean>
            ): Promise<void> {
                providerGives(rows, named);
                await categories();
                await movies();
                await settle();
                newPage(undefined, frenchOnly);
            }

            it('a hidden one leaves the lists with its films, never his favorites; shown again, it is there at once, without the provider', async () => {
                keepPhoneCategories(localStorage, ACCOUNT, 'movies', {
                    hidden: [203],
                    shownByHand: [],
                });
                await onThePhone(
                    [film(0), film(1, { category_id: '203' })],
                    [FILMS, HORROR]
                );
                const mine = openCatalog(ACCOUNT);
                const other = openCatalog('another-account');
                TestBed.inject(XTREAM_OPEN_CATALOGS).add(mine).add(other);
                await expect(categories()).resolves.toEqual([FILMS]);
                expect(titles(await movies())).toEqual(['Film 0']);
                await dataSource.addFavorite(
                    { id: 51, type: 'movie' },
                    ACCOUNT
                );
                expect(titles(await dataSource.getFavorites(ACCOUNT))).toEqual([
                    'Film 1',
                ]);

                // As on the PC: found, unless « Sans ce que tu as caché ».
                const found = async (withoutHidden: boolean) =>
                    titles(
                        await dataSource.searchContent(
                            ACCOUNT,
                            'film',
                            ['movie'],
                            withoutHidden
                        )
                    ).sort();
                await expect(found(false)).resolves.toEqual([
                    'Film 0',
                    'Film 1',
                ]);
                await expect(found(true)).resolves.toEqual(['Film 0']);

                const dialog = await dataSource.pcCategoryLists();
                await expect(dialog.read(ACCOUNT, 'movies')).resolves.toEqual([
                    {
                        xtreamId: 201,
                        name: 'Films',
                        hidden: false,
                        fr: PC_CATALOG_FRENCH.kept,
                    },
                    {
                        xtreamId: 203,
                        name: 'Horreur',
                        hidden: true,
                        fr: PC_CATALOG_FRENCH.kept,
                    },
                ]);
                await expect(
                    dialog.save(ACCOUNT, 'movies', { hide: [], show: [203] })
                ).resolves.toBe(true);
                await settle();
                expect(mine.reloadCategories).toHaveBeenCalledTimes(1);
                expect(mine.reloadCachedContent).toHaveBeenCalledTimes(1);
                expect(other.reloadCategories).not.toHaveBeenCalled();
                await expect(categories()).resolves.toEqual([FILMS, HORROR]);
                expect(titles(await movies())).toEqual(['Film 0', 'Film 1']);
                expect(apiService.getStreams).not.toHaveBeenCalled();
                expect(apiService.getCategories).not.toHaveBeenCalled();
            });

            it('one of another language shown by hand stays under « Show French content only », it alone, marked for the screens', async () => {
                await onThePhone(
                    [
                        film(0),
                        film(1, { category_id: '2' }),
                        film(2, { category_id: '3' }),
                    ],
                    [FILMS, ENGLISH, GERMAN],
                    signal(true)
                );
                // Read before any list is open: the names alone, off the phone.
                const dialog = await dataSource.pcCategoryLists();
                const foreign = async () =>
                    (await dialog.read(ACCOUNT, 'movies'))
                        ?.filter(({ fr }) => fr === PC_CATALOG_FRENCH.hidden)
                        .map(({ xtreamId }) => xtreamId);
                await expect(foreign()).resolves.toEqual([2, 3]);
                expect(titles(await movies())).toEqual(['Film 0']);

                await dialog.save(ACCOUNT, 'movies', {
                    hide: [],
                    show: [],
                    shownByHand: [2],
                });
                await expect(foreign()).resolves.toEqual([3]);
                const listed = await categories();
                expect(listed).toEqual([FILMS, ENGLISH]);
                const rows = await movies();
                expect(titles(rows)).toEqual(['Film 0', 'Film 1']);
                expect(
                    [listed, rows].map((all) => all.map(isShownByHand))
                ).toEqual([
                    [false, true],
                    [false, true],
                ]);

                // The box off, the dialog says nothing of them: they stay.
                await dialog.save(ACCOUNT, 'movies', { hide: [201], show: [] });
                expect(titles(await movies())).toEqual(['Film 1']);
            });

            it('the dialog has nothing to list for lists never opened here, those of another address, or a plain web page', async () => {
                await onThePhone([film(0)], [FILMS]);
                const dialog = await dataSource.pcCategoryLists();
                await expect(
                    dialog.read(ACCOUNT, 'series')
                ).resolves.toBeNull();
                account = { ...account, serverUrl: 'http://other.example' };
                await expect(
                    dialog.read(ACCOUNT, 'movies')
                ).resolves.toBeNull();

                delete phone.AuroraPhone;
                await expect(
                    dialog.read(ACCOUNT, 'movies')
                ).resolves.toBeNull();
                await expect(
                    dialog.save(ACCOUNT, 'movies', { hide: [201], show: [] })
                ).resolves.toBe(false);
                expect(
                    readPhoneCategories(localStorage, ACCOUNT, 'movies').hidden
                ).toEqual([]);
            });
        });

        it('a day later: shown at once, asked again behind once nothing plays and no finger touches, then read by the open screens', async () => {
            jest.useFakeTimers();
            const day = await keptADayAgo(2_500);
            const openings: (() => void)[] = [];
            const gate = jest.fn(
                () => new Promise<void>((resolve) => openings.push(resolve))
            );
            newPage(gate);
            const mine = openCatalog(ACCOUNT);
            TestBed.inject(XTREAM_OPEN_CATALOGS).add(mine);
            providerGives(films(1));

            expect(await timed(movies())).toHaveLength(2_500);
            await pass(UNTOUCHED_MS * 2);
            expect(gate).toHaveBeenCalledTimes(1);
            expect(apiService.getStreams).not.toHaveBeenCalled();

            openings[0]();
            await pass(UNTOUCHED_MS - 100);
            document.dispatchEvent(new Event('pointerdown'));
            await pass(UNTOUCHED_MS - 100);
            expect(apiService.getStreams).not.toHaveBeenCalled();
            await pass(300);
            expect(apiService.getStreams).toHaveBeenCalledTimes(1);

            // The screens wait again: a film may have started meanwhile.
            expect(gate).toHaveBeenCalledTimes(2);
            expect(mine.reloadCategories).not.toHaveBeenCalled();
            openings[1]();
            await pass(100);
            expect(mine.reloadCategories).toHaveBeenCalledTimes(1);
            expect(mine.reloadCachedContent).toHaveBeenCalledTimes(1);
            expect(titles(await timed(movies()))).toEqual(['Film 0']);
            // The parts no list uses any more left the phone.
            expect(parts().sort()).toEqual(['', ':0']);
            expect(fake.records.get(HEAD)).toMatchObject({ parts: 1 });
            expect(
                (fake.records.get(HEAD) as { savedAt: number }).savedAt
            ).toBeGreaterThan(day);

            // Of today now: the app back on the screen asks nothing.
            document.dispatchEvent(new Event('visibilitychange'));
            await pass(UNTOUCHED_MS * 2);
            expect(apiService.getStreams).toHaveBeenCalledTimes(1);
        });

        it('a provider that fails, or answers nothing, never takes them away; asked again when the app comes back', async () => {
            jest.useFakeTimers();
            await keptADayAgo(2);
            const before = copy([...fake.records]);
            newPage();
            expect(await timed(movies())).toHaveLength(2);
            await pass(UNTOUCHED_MS * 3);
            // Tried once, not again and again.
            expect(apiService.getCategories).toHaveBeenCalledTimes(1);

            providerGives([]);
            document.dispatchEvent(new Event('visibilitychange'));
            await pass(UNTOUCHED_MS * 3);
            expect(apiService.getStreams).toHaveBeenCalledTimes(1);
            expect(await timed(movies())).toHaveLength(2);
            expect([...fake.records]).toEqual(before);

            providerGives(films(3));
            document.dispatchEvent(new Event('visibilitychange'));
            await pass(UNTOUCHED_MS * 3);
            expect(await timed(movies())).toHaveLength(3);
        });

        it('an app left open for a day asks again when it comes back', async () => {
            jest.useFakeTimers();
            providerGives(films(2));
            await timed(movies());
            providerGives(films(3));
            document.dispatchEvent(new Event('visibilitychange'));
            await pass(UNTOUCHED_MS * 2);
            expect(apiService.getStreams).not.toHaveBeenCalled();

            jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS);
            document.dispatchEvent(new Event('visibilitychange'));
            await pass(UNTOUCHED_MS * 2);
            expect(await timed(movies())).toHaveLength(3);
        });

        it('on mobile data they wait for the Wi-Fi, a week at most', async () => {
            jest.useFakeTimers();
            await keptADayAgo(2);
            const network = { type: 'wifi' };
            Object.defineProperty(navigator, 'connection', {
                configurable: true,
                value: network,
            });
            const back = async () => {
                document.dispatchEvent(new Event('visibilitychange'));
                await pass(UNTOUCHED_MS * 2);
            };
            newPage();
            providerGives(films(3));
            expect(await timed(movies())).toHaveLength(2);
            // Out of the house before anything was asked.
            network.type = 'cellular';
            await pass(UNTOUCHED_MS * 2);
            await back();
            expect(apiService.getCategories).not.toHaveBeenCalled();

            network.type = 'wifi';
            await back();
            expect(apiService.getStreams).toHaveBeenCalledTimes(1);
            expect(await timed(movies())).toHaveLength(3);

            network.type = 'cellular';
            jest.setSystemTime(Date.now() + 6 * PROVIDER_LISTS_DAY_MS);
            await back();
            expect(apiService.getStreams).toHaveBeenCalledTimes(1);
            jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS);
            await back();
            expect(apiService.getStreams).toHaveBeenCalledTimes(2);
        });

        it('another address under the same account never shows the lists of the first', async () => {
            await kept(2);
            account = { ...account, serverUrl: 'http://other.test' };
            newPage();
            providerGives([film(7)]);
            expect(titles(await movies())).toEqual(['Film 7']);
            await settle();

            newPage();
            expect(titles(await movies())).toEqual(['Film 7']);

            // Edited while the provider answers: whose lists these are is
            // what was asked, not what the account says once they come.
            fake.records.clear();
            account = { ...account, serverUrl: credentials.serverUrl };
            newPage();
            providerGives([film(8)]);
            const asked = movies();
            account = { ...account, serverUrl: 'http://other.test' };
            await asked;
            await settle();
            expect(fake.records.size).toBe(0);
        });

        it('a part missing, no room, an IndexedDB that refuses: the provider, as before', async () => {
            await kept(1_500);
            fake.records.delete(`${HEAD}:1`);
            newPage();
            providerGives(films(2));
            expect(await movies()).toHaveLength(2);

            fake = fakeIndexedDb({ failWrites: true });
            for (let opening = 1; opening <= 2; opening++) {
                newPage();
                providerGives(films(2));
                expect(await movies()).toHaveLength(2);
                await settle();
                expect(apiService.getStreams).toHaveBeenCalledTimes(1);
            }
            expect(fake.records.size).toBe(0);

            newPage(undefined, undefined, throwingIndexedDb);
            providerGives(films(2));
            expect(await movies()).toHaveLength(2);
            await settle();
        });

        it('a deleted account takes its lists and his categories with it, and only its own', async () => {
            await kept(1_500);
            fake.records.set('provider:another-account:movie', { parts: 1 });
            const choices = { hidden: [203], shownByHand: [2] };
            for (const id of [ACCOUNT, 'another-account'])
                keepPhoneCategories(localStorage, id, 'movies', choices);
            await dataSource.deletePlaylist(ACCOUNT);
            expect([...fake.records.keys()]).toEqual([
                'provider:another-account:movie',
            ]);
            const left = (id: string) =>
                readPhoneCategories(localStorage, id, 'movies');
            expect(left(ACCOUNT)).toEqual({ hidden: [], shownByHand: [] });
            expect(left('another-account')).toEqual(choices);
        });

        it('counts the account for « Comptes »: the three lists whole, once each is kept (3.54)', async () => {
            const rows = { movie: 2_500, live: 1_000, series: 3 };
            for (const type of ['movie', 'live', 'series'] as const) {
                // None, one or two out of three: no figure yet.
                expect(await dataSource.countKeptLists(ACCOUNT)).toBeNull();
                providerGives(films(rows[type]));
                await dataSource.getContent(ACCOUNT, credentials, type);
                await settle();
            }

            newPage();
            expect(await dataSource.countKeptLists(ACCOUNT)).toEqual(rows);
            expect(apiService.getStreams).not.toHaveBeenCalled();

            // The same account at another address: not its figures.
            account = { ...account, serverUrl: 'http://other.example' };
            expect(await dataSource.countKeptLists(ACCOUNT)).toBeNull();
        });

        it('a plain web page keeps nothing, and hides nothing', async () => {
            delete phone.AuroraPhone;
            keepPhoneCategories(localStorage, ACCOUNT, 'movies', {
                hidden: [201],
                shownByHand: [],
            });
            await kept(2);
            expect(fake.open).not.toHaveBeenCalled();
            expect(await movies()).toHaveLength(2);
        });

        function newPageKeeping(frenchOnly: WritableSignal<boolean>): void {
            load(
                new IndexedDbPwaCatalogStore(() => fake.factory),
                undefined,
                frenchOnly
            );
        }

        /** A first opening, its lists on the phone. */
        async function kept(count: number): Promise<void> {
            providerGives(films(count));
            await movies();
            await settle();
        }

        const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

        /** Under fake timers, the little IndexedDB answers as they advance. */
        async function timed<T>(asked: Promise<T>): Promise<T> {
            await pass(100);
            return asked;
        }

        /** Kept, then a day goes by; when they were. */
        async function keptADayAgo(count: number): Promise<number> {
            providerGives(films(count));
            await timed(movies());
            const { savedAt } = fake.records.get(HEAD) as { savedAt: number };
            jest.setSystemTime(savedAt + PROVIDER_LISTS_DAY_MS);
            return savedAt;
        }
    });
});
