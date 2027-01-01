import { provideHttpClient } from '@angular/common/http';
import {
    HttpTestingController,
    provideHttpClientTesting,
    type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
    PlaylistsService,
    XTREAM_OPEN_CATALOGS,
    type XtreamOpenCatalog,
} from '@iptvnator/services';
import {
    CONNECTION_KEY,
    prepareSourceConnection,
} from '@iptvnator/services/source-sync/connection';
import {
    PC_CATALOG_FRENCH,
    type AuroraCatalog,
} from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import {
    XtreamApiService,
    type XtreamCredentials,
} from '../services/xtream-api.service';
import { toPwaCatalogLists, type PwaCatalogStore } from './pwa-catalog-cache';
import { sendPcCategoryChange } from './pwa-pc-categories';
import {
    PWA_CATALOG_RELOAD_GATE,
    PWA_CATALOG_STORE,
    PwaXtreamDataSource,
} from './pwa-xtream-data-source';
import type { XtreamPcCategoryLists } from './xtream-data-source.interface';

jest.mock('./pwa-pc-categories', () => ({
    sendPcCategoryChange: jest.fn(),
}));
const send = sendPcCategoryChange as jest.MockedFunction<
    typeof sendPcCategoryChange
>;

/**
 * 3R-TEL-CATEGORIES-GERER-F5, the phone's data source (Hugo, 8 Dec 2026:
 * « je ne peux pas coche ce que je veux dans les categories comme sur le
 * pc » ; 19:17, « B »): the PC's catalog brings its hidden categories, for
 * the dialog only; a save goes to the PC, then its new catalog is read at
 * once. Synthetic data only.
 */

const API_URL = 'http://pc.test:4334/api';
const ACCOUNT = 'server-account-1';
const credentials: XtreamCredentials = {
    serverUrl: 'http://provider.test',
    username: 'synthetic-user',
    password: 'synthetic-password',
};
const catalogUrl = `${API_URL}/v1/aurora/catalog/${ACCOUNT}/movie`;

/**
 * The PC's movies: « Action » shown, « Krimi » hidden by Hugo, « Aussi en
 * français » the PC's own line; one title in each.
 */
function pcCatalog(
    version: string,
    krimiHidden = true,
    kind: 'movie' | 'live' = 'movie'
): AuroraCatalog {
    const category = (
        id: number,
        xtreamId: number,
        name: string,
        hidden: boolean,
        fr: number
    ) => ({
        id,
        name,
        playlist_id: 'pc-account-1',
        type: kind === 'movie' ? 'movies' : 'live',
        xtream_id: xtreamId,
        hidden,
        fr,
    });
    const title = (id: number, categoryId: number, name: string) => ({
        id,
        category_id: categoryId,
        title: kind === 'movie' ? name : name.replace('Film', 'Chaîne'),
        rating: '7',
        added: '1700000000',
        poster_url: null,
        epg_channel_id: null,
        tv_archive: null,
        tv_archive_duration: null,
        direct_source: null,
        xtream_id: id + 100,
        type: kind,
        backdrop_url: null,
        release_year: 2020,
        fr: 1,
    });
    return {
        version,
        type: kind,
        categories: [
            category(2000000001, 2000000001, 'Aussi en français', false, 2),
            category(7, 201, 'Action', false, 1),
            category(8, 202, 'Krimi', krimiHidden, 1),
        ],
        items: [title(1, 7, 'Film Action'), title(2, 8, 'Film Krimi')],
    };
}

function memoryStore(): PwaCatalogStore & { kept: Map<string, AuroraCatalog> } {
    const kept = new Map<string, AuroraCatalog>();
    return {
        kept,
        read: async (account, type) => kept.get(`${account}:${type}`) ?? null,
        write: async (account, catalog) => {
            kept.set(`${account}:${catalog.type}`, catalog);
            return true;
        },
        remove: async () => undefined,
    };
}

/** The names on screen: films and channels name them `title`. */
const titles = (items: readonly object[]) =>
    items.map((item) => (item as { title?: string }).title);

async function settle(): Promise<void> {
    for (let turn = 0; turn < 25; turn++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}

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

describe('PwaXtreamDataSource and the PC’s categories (3R-TEL-CATEGORIES-GERER-F5)', () => {
    let dataSource: PwaXtreamDataSource;
    let http: HttpTestingController;
    let store: ReturnType<typeof memoryStore>;
    let apiService: { getStreams: jest.Mock; getCategories: jest.Mock };
    let openCatalogs: Set<XtreamOpenCatalog>;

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
        send.mockReset();
        store = memoryStore();
        apiService = { getStreams: jest.fn(), getCategories: jest.fn() };
        openCatalogs = new Set();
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
                {
                    provide: PWA_CATALOG_RELOAD_GATE,
                    useValue: () => Promise.resolve(),
                },
                { provide: XTREAM_OPEN_CATALOGS, useValue: openCatalogs },
            ],
        });
        dataSource = TestBed.inject(PwaXtreamDataSource);
        http = TestBed.inject(HttpTestingController);
    });

    afterEach(async () => {
        await settle();
        http.verify();
        localStorage.clear();
        await prepareSourceConnection();
    });

    /** As the dialog does: the lists' code first, then a read or a save. */
    const readPc = async (...args: Parameters<XtreamPcCategoryLists['read']>) =>
        (await dataSource.pcCategoryLists()).read(...args);
    const savePc = async (...args: Parameters<XtreamPcCategoryLists['save']>) =>
        (await dataSource.pcCategoryLists()).save(...args);

    async function openWith(catalog: AuroraCatalog) {
        const lists = readPc(ACCOUNT, 'movies');
        (await nextRequest(http, catalogUrl)).flush(catalog);
        return lists;
    }

    it('the PC’s list with its hidden ones, for the dialog; the screens never list them, nor their titles', async () => {
        expect(await openWith(pcCatalog('v1'))).toEqual([
            { xtreamId: 201, name: 'Action', hidden: false, fr: 1 },
            { xtreamId: 202, name: 'Krimi', hidden: true, fr: 1 },
        ]);
        // Their code once there, no `import()` again: it answers a task
        // later, before the phone's dialog opens (the 177 ms of its box).
        expect(await dataSource.pcCategoryLists()).toBe(
            await dataSource.pcCategoryLists()
        );

        const categories = await dataSource.getCategories(
            ACCOUNT,
            credentials,
            'vod'
        );
        expect(categories.map((c) => c.category_name)).toEqual([
            'Aussi en français',
            'Action',
        ]);
        const content = await dataSource.getContent(
            ACCOUNT,
            credentials,
            'movie'
        );
        // Before, « Film Krimi » reached « Tout » under no category.
        expect(titles(content)).toEqual(['Film Action']);
        // The panel's « Catégories (N) » counts the listed ones, as before:
        // the PC's count would have cost the startup its bytes.
        const all = await dataSource.getAllCategories(ACCOUNT, 'movies');
        expect(all.map((c) => [c.xtream_id, c.hidden])).toContainEqual([
            201,
            false,
        ]);
        expect(all.map((c) => c.xtream_id)).not.toContain(202);
        expect(apiService.getCategories).not.toHaveBeenCalled();
    });

    it('a save goes to the PC, then its new catalog is read at once and every open list of the account reads it again', async () => {
        await openWith(pcCatalog('v1'));
        await settle();
        const open: XtreamOpenCatalog = {
            playlistId: jest.fn(() => ACCOUNT),
            updatePlaylist: jest.fn(),
            reloadCategories: jest.fn(() => Promise.resolve()),
            reloadCachedContent: jest.fn(() => Promise.resolve()),
        };
        const other: XtreamOpenCatalog = { ...open, playlistId: () => 'other' };
        const otherReload = jest.fn(() => Promise.resolve());
        openCatalogs.add(open);
        openCatalogs.add({ ...other, reloadCategories: otherReload });
        let answer!: (written: boolean) => void;
        send.mockReturnValue(
            new Promise<boolean>((resolve) => {
                answer = resolve;
            })
        );
        const change = { hide: [], show: [201, 202] };

        const saving = savePc(ACCOUNT, 'movies', change);
        await settle();
        expect(send).toHaveBeenCalledWith(ACCOUNT, 'movies', change);
        // Never read before the PC answered: its catalog is not the new one.
        expect(http.match(catalogUrl)).toEqual([]);
        answer(true);
        const check = await nextRequest(http, catalogUrl);
        expect(check.request.headers.get('If-None-Match')).toBe('"v1"');
        check.flush(pcCatalog('v2', false));

        await expect(saving).resolves.toBe(true);
        expect(
            (await dataSource.getCategories(ACCOUNT, credentials, 'vod')).map(
                (c) => c.category_name
            )
        ).toEqual(['Aussi en français', 'Action', 'Krimi']);
        expect(
            titles(await dataSource.getContent(ACCOUNT, credentials, 'movie'))
        ).toEqual(['Film Action', 'Film Krimi']);
        expect((await readPc(ACCOUNT, 'movies'))?.map((c) => c.hidden)).toEqual(
            [false, false]
        );
        expect(open.reloadCategories).toHaveBeenCalledTimes(1);
        expect(otherReload).not.toHaveBeenCalled();
        await settle();
        expect(store.kept.get(`${ACCOUNT}:movie`)?.version).toBe('v2');
    });

    it('the PC away, refusing or writing only part: false, its catalog not read again', async () => {
        await openWith(pcCatalog('v1'));
        send.mockResolvedValue(false);

        await expect(
            savePc(ACCOUNT, 'movies', {
                hide: [201],
                show: [],
            })
        ).resolves.toBe(false);
        await settle();
        expect(http.match(catalogUrl)).toEqual([]);
    });

    it('the PC wrote but its catalog did not change: true, the lists as they were', async () => {
        await openWith(pcCatalog('v1'));
        send.mockResolvedValue(true);

        const saving = savePc(ACCOUNT, 'movies', {
            hide: [202],
            show: [201],
        });
        (await nextRequest(http, catalogUrl)).flush(null, {
            status: 304,
            statusText: 'Not Modified',
        });

        await expect(saving).resolves.toBe(true);
        expect((await readPc(ACCOUNT, 'movies'))?.map((c) => c.name)).toEqual([
            'Action',
            'Krimi',
        ]);
    });

    it('without the PC’s server: no list, nothing sent', async () => {
        localStorage.clear();
        await prepareSourceConnection();

        await expect(readPc(ACCOUNT, 'movies')).resolves.toBeNull();
        await expect(
            savePc(ACCOUNT, 'movies', {
                hide: [201],
                show: [],
            })
        ).resolves.toBe(false);
        expect(send).not.toHaveBeenCalled();
    });

    it('a catalog the PC did not put (404): no list, the provider’s categories as before', async () => {
        const lists = readPc(ACCOUNT, 'movies');
        (await nextRequest(http, catalogUrl)).flush(null, {
            status: 404,
            statusText: 'Not Found',
        });
        await expect(lists).resolves.toBeNull();
    });

    it('the Direct the same way: its hidden channels out of the screens, its save to the PC, then its own catalog', async () => {
        // Hugo : « cache nimporte quelle cate dans direct pareil pour film et
        // serie ».
        const liveUrl = `${API_URL}/v1/aurora/catalog/${ACCOUNT}/live`;
        const lists = readPc(ACCOUNT, 'live');
        (await nextRequest(http, liveUrl)).flush(pcCatalog('l1', true, 'live'));
        expect((await lists)?.map((c) => [c.xtreamId, c.hidden])).toEqual([
            [201, false],
            [202, true],
        ]);
        expect(
            titles(await dataSource.getContent(ACCOUNT, credentials, 'live'))
        ).toEqual(['Chaîne Action']);

        send.mockResolvedValue(true);
        const saving = savePc(ACCOUNT, 'live', {
            hide: [],
            show: [201, 202],
        });
        const check = await nextRequest(http, liveUrl);
        expect(check.request.headers.get('If-None-Match')).toBe('"l1"');
        check.flush(null, { status: 304, statusText: 'Not Modified' });
        await expect(saving).resolves.toBe(true);
        expect(send).toHaveBeenCalledWith(ACCOUNT, 'live', {
            hide: [],
            show: [201, 202],
        });
        expect(http.match(catalogUrl)).toEqual([]);
    });

    it('a save before any list was read: sent, then the PC’s whole catalog read', async () => {
        send.mockResolvedValue(true);

        const saving = savePc(ACCOUNT, 'movies', { hide: [202], show: [] });
        const check = await nextRequest(http, catalogUrl);
        // No version to compare: the whole catalog, never a throw.
        expect(check.request.headers.has('If-None-Match')).toBe(false);
        check.flush(pcCatalog('v2'));

        await expect(saving).resolves.toBe(true);
        await settle();
        expect(store.kept.get(`${ACCOUNT}:movie`)?.version).toBe('v2');
    });

    it('an account the session forgets takes its PC list with it', async () => {
        await openWith(pcCatalog('v1'));
        dataSource.clearCacheForPlaylist(ACCOUNT);

        // Asked again: its kept catalog first, then the PC, in the background.
        const lists = readPc(ACCOUNT, 'movies');
        await expect(lists).resolves.toHaveLength(2);
        const check = await nextRequest(http, catalogUrl);
        expect(check.request.headers.get('If-None-Match')).toBe('"v1"');
        check.flush(null, { status: 304, statusText: 'Not Modified' });
    });
});

describe('the PC’s list as the phone’s dialog reads it (toPwaCatalogLists)', () => {
    const catalog = (
        categories: unknown[],
        items: unknown[] = []
    ): AuroraCatalog => ({ version: 'v1', type: 'movie', categories, items });
    const { kept, hidden, alsoInFrench } = PC_CATALOG_FRENCH;

    it('only the PC’s own rows, each exactly as sent; « Aussi en français » and the rest left out', () => {
        const lists = toPwaCatalogLists(
            catalog([
                null,
                'x',
                [1],
                {
                    id: 2000000001,
                    xtream_id: 2000000001,
                    name: 'Aussi en français',
                    hidden: false,
                    fr: alsoInFrench,
                },
                {
                    id: 1,
                    xtream_id: 101,
                    name: 'Action',
                    hidden: false,
                    fr: kept,
                },
                {
                    id: 2,
                    xtream_id: 102,
                    name: 'Krimi',
                    hidden: true,
                    fr: hidden,
                },
                // An older PC: no mark.
                { id: 3, xtream_id: 103, name: 'Sans marque', hidden: false },
                { id: 4, xtream_id: null, name: 'Sans id du fournisseur' },
                { id: 5, xtream_id: 'abc', name: 'Id illisible' },
                { id: 6, xtream_id: 106 },
                { category_id: '7', category_name: 'Du fournisseur' },
            ])
        );

        // Strict: a row without a mark has no `fr`, not an undefined one.
        expect(lists.pcCategories).toStrictEqual([
            { xtreamId: 101, name: 'Action', hidden: false, fr: kept },
            { xtreamId: 102, name: 'Krimi', hidden: true, fr: hidden },
            { xtreamId: 103, name: 'Sans marque', hidden: false },
        ]);
    });

    // Before, the PC's list came only with a listed row: all hidden, the
    // phone could show none again.
    it('every category hidden: nothing listed, the dialog still has them all', () => {
        const lists = toPwaCatalogLists(
            catalog(
                [
                    {
                        id: 1,
                        xtream_id: 101,
                        name: 'Action',
                        hidden: true,
                        fr: kept,
                    },
                ],
                [
                    {
                        id: 11,
                        category_id: 1,
                        title: 'Film Action',
                        xtream_id: 111,
                        fr: kept,
                    },
                ]
            )
        );

        expect(lists.categories).toEqual([]);
        expect(lists.items).toEqual([]);
        expect(lists.pcCategories).toStrictEqual([
            { xtreamId: 101, name: 'Action', hidden: true, fr: kept },
        ]);
    });

    it('every category left out by « French only »: the dialog still has them', () => {
        const lists = toPwaCatalogLists(
            catalog([
                {
                    id: 1,
                    xtream_id: 101,
                    name: 'NL | Doc',
                    hidden: false,
                    fr: hidden,
                },
            ])
        );

        expect(lists.categories).toEqual([]);
        expect(lists.pcCategories).toStrictEqual([
            { xtreamId: 101, name: 'NL | Doc', hidden: false, fr: hidden },
        ]);
    });

    it('a hidden row without its id hides no title', () => {
        const lists = toPwaCatalogLists(
            catalog(
                [
                    { xtream_id: 101, name: 'Sans id', hidden: true, fr: kept },
                    {
                        id: 2,
                        xtream_id: 102,
                        name: 'Action',
                        hidden: false,
                        fr: kept,
                    },
                ],
                [
                    {
                        id: 11,
                        title: 'Sans catégorie',
                        xtream_id: 111,
                        fr: kept,
                    },
                    {
                        id: 12,
                        category_id: 2,
                        title: 'Film Action',
                        xtream_id: 112,
                        fr: kept,
                    },
                ]
            )
        );

        // Before, every row without a category read as the hidden one's.
        expect(lists.items.map((item) => item.name)).toEqual([
            'Sans catégorie',
            'Film Action',
        ]);
    });
});
