import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    AccountTitleCountriesService,
    setKeptTitles,
} from '@iptvnator/portal/shared/util';
import { PlaylistsService, SettingsStore } from '@iptvnator/services';
import { keepPhoneCategories } from '@iptvnator/services/xtream-phone-categories';
import {
    HEARD_FRENCH_PREFIX,
    titlesToldApartByCountry,
    type AuroraCatalog,
} from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { XtreamApiService } from '../services/xtream-api.service';
import { XtreamHiddenTitlesService } from '../services/xtream-hidden-titles.service';
import { readProviderCategories } from './provider-catalog-head';
import {
    forgetProviderLists,
    keepProviderLists,
} from './provider-catalog-kept';
import {
    IndexedDbPwaCatalogStore,
    pwaCatalogGeneration,
    type PwaCatalogStore,
} from './pwa-catalog-cache';
import {
    credentials,
    fakeIndexedDb,
    loadCatalogPage,
} from './pwa-catalog.spec-helpers';
import { normalizePwaCatalogContent } from './pwa-content-metadata';
import {
    keptCategories,
    keptTitleCountries,
    matchKeptCatalogTitles,
} from './pwa-kept-title-match';
import { FILMS_COMPARED } from './pwa-one-per-film';
import {
    PWA_CATALOG_STORE,
    PwaXtreamDataSource,
} from './pwa-xtream-data-source';

/**
 * 3R-TEL-ACCUEIL-TMDB-F5: the phone finds TMDB titles in the catalogs it
 * keeps, as its screens list them. Synthetic data only.
 */

const ALSO_FILMS = 2_000_000_001;

/** A films catalog as the PC sends it: every row, each marked `fr`. */
function films(version = 'v1', title = 'Dune'): AuroraCatalog {
    return {
        version,
        type: 'movie',
        categories: [
            {
                id: ALSO_FILMS,
                name: 'Aussi en français',
                xtream_id: ALSO_FILMS,
                fr: 2,
            },
            { id: 1, name: 'VOD | Action', xtream_id: 101, fr: 1 },
            { id: 2, name: 'NL | Docu', xtream_id: 102, fr: 0 },
            { id: 3, name: 'Cachée', xtream_id: 103, fr: 1, hidden: true },
        ],
        items: [
            { id: 11, category_id: 1, title, xtream_id: 11, fr: 1 },
            {
                id: 12,
                category_id: 1,
                title: 'Arrival 2016',
                xtream_id: 12,
                fr: 1,
            },
            { id: 13, category_id: 2, title: 'Polder', xtream_id: 13, fr: 0 },
            { id: 14, category_id: 2, title: 'Heard', xtream_id: 14, fr: 2 },
            { id: 15, category_id: 3, title: 'Secret', xtream_id: 15, fr: 1 },
        ],
    };
}

function series(): AuroraCatalog {
    return {
        version: 's1',
        type: 'series',
        categories: [{ id: 5, name: 'Séries', xtream_id: 501, fr: 1 }],
        items: [
            { id: 51, category_id: 5, title: 'Dune', xtream_id: 51, fr: 1 },
        ],
    };
}

/** Films named with a country: two « Yaga », the American one not in French. */
function yagas(version = 'v1', american = 'Yaga (2026) (US)'): AuroraCatalog {
    const row = (id: number, title: string, fr: number) => ({
        id,
        category_id: fr ? 1 : 2,
        title,
        xtream_id: id,
        fr,
    });
    return {
        ...films(version),
        items: [
            row(21, 'Yaga (2026) (CA)', 1),
            row(22, american, 0),
            row(23, 'Solo (2020) (CA)', 1),
        ],
    };
}

/** A store of the given catalogs, counting its reads. */
function keptStore(
    kept: Record<string, AuroraCatalog | undefined>
): PwaCatalogStore & { read: jest.Mock } {
    return {
        read: jest.fn(
            async (account: string, type: string) =>
                kept[`${account}:${type}`] ?? null
        ),
        write: jest.fn(async () => true),
        remove: jest.fn(async () => undefined),
    };
}

const accounts = [
    { id: 'pl-1', name: 'Mon compte' },
    { id: 'pl-2', name: 'Autre' },
];

describe('matchKeptCatalogTitles', () => {
    it('finds a title in every account and type, with the ids its screens list', async () => {
        const store = keptStore({
            'pl-1:movie': films(),
            'pl-2:series': series(),
        });

        const matches = await matchKeptCatalogTitles(
            store,
            ['Dune', 'Nothing'],
            accounts,
            true
        );

        expect(matches).toEqual([
            expect.objectContaining({
                queryTitle: 'Dune',
                playlistId: 'pl-1',
                playlistName: 'Mon compte',
                type: 'movie',
                xtreamId: 11,
                categoryId: 101,
                trailingYear: null,
                catalogTitle: 'Dune',
            }),
            expect.objectContaining({
                queryTitle: 'Dune',
                playlistId: 'pl-2',
                playlistName: 'Autre',
                type: 'series',
                xtreamId: 51,
                categoryId: 501,
                catalogCategoryName: 'Séries',
            }),
        ]);
        expect(store.read.mock.calls).toEqual([
            ['pl-1', 'movie'],
            ['pl-1', 'series'],
            ['pl-2', 'movie'],
            ['pl-2', 'series'],
        ]);
    });

    it('keeps the year of a row whose title only differs by it', async () => {
        const store = keptStore({ 'pl-1:movie': films() });
        await expect(
            matchKeptCatalogTitles(store, ['Arrival'], accounts, true)
        ).resolves.toEqual([
            expect.objectContaining({ xtreamId: 12, trailingYear: 2016 }),
        ]);
    });

    it('lists under the box: ticked, no foreign title and the heard ones in « Aussi en français »', async () => {
        const store = keptStore({ 'pl-1:movie': films() });
        const asked = ['Polder', 'Heard', 'Secret'];

        await expect(
            matchKeptCatalogTitles(store, asked, accounts, true)
        ).resolves.toEqual([
            expect.objectContaining({ xtreamId: 14, categoryId: ALSO_FILMS }),
        ]);
        await expect(
            matchKeptCatalogTitles(store, asked, accounts, false)
        ).resolves.toEqual([
            expect.objectContaining({ xtreamId: 13, categoryId: 102 }),
            expect.objectContaining({ xtreamId: 14, categoryId: 102 }),
        ]);
    });

    it('reads a kept catalog once while nothing is written and the box stays', async () => {
        const store = keptStore({ 'pl-1:movie': films() });
        const one = [accounts[0]];

        await matchKeptCatalogTitles(store, ['Dune'], one, true);
        await matchKeptCatalogTitles(store, ['Arrival'], one, true);
        // movie once; series (nothing kept) asked each time.
        expect(store.read.mock.calls).toEqual([
            ['pl-1', 'movie'],
            ['pl-1', 'series'],
            ['pl-1', 'series'],
        ]);

        await matchKeptCatalogTitles(store, ['Dune'], one, false);
        expect(store.read).toHaveBeenCalledTimes(5);
    });

    it('shares one read between two calls at once', async () => {
        const store = keptStore({ 'pl-1:movie': films() });
        const one = [accounts[0]];
        await Promise.all([
            matchKeptCatalogTitles(store, ['Dune'], one, true),
            matchKeptCatalogTitles(store, ['Dune'], one, true),
        ]);
        expect(
            store.read.mock.calls.filter(([, type]) => type === 'movie')
        ).toHaveLength(1);
    });

    it('answers under the account name of the call', async () => {
        const store = keptStore({ 'pl-1:movie': films() });
        await matchKeptCatalogTitles(store, ['Dune'], [accounts[0]], true);
        const renamed = await matchKeptCatalogTitles(
            store,
            ['Dune'],
            [{ id: 'pl-1', name: 'Renommé' }],
            true
        );
        expect(renamed).toEqual([
            expect.objectContaining({ playlistName: 'Renommé', xtreamId: 11 }),
        ]);
        expect(store.read).toHaveBeenCalledTimes(3);
    });

    it('answers nothing for a store that fails, and asks it again next time', async () => {
        const store = keptStore({});
        store.read.mockRejectedValueOnce(new Error('gone'));
        await expect(
            matchKeptCatalogTitles(store, ['Dune'], [accounts[0]], true)
        ).resolves.toEqual([]);

        store.read.mockImplementation(async (_: string, type: string) =>
            type === 'movie' ? films() : null
        );
        await expect(
            matchKeptCatalogTitles(store, ['Dune'], [accounts[0]], true)
        ).resolves.toEqual([expect.objectContaining({ xtreamId: 11 })]);
    });

    it('answers nothing without an account', async () => {
        const store = keptStore({ 'pl-1:movie': films() });
        await expect(
            matchKeptCatalogTitles(store, ['Dune'], [], true)
        ).resolves.toEqual([]);
        expect(store.read).not.toHaveBeenCalled();
    });

    it('never lets a late « nothing kept » drop a newer index', async () => {
        const store = keptStore({});
        let release: (catalog: AuroraCatalog | null) => void = () => undefined;
        store.read
            .mockImplementationOnce(
                () => new Promise<AuroraCatalog | null>((r) => (release = r))
            )
            .mockImplementation(async (_: string, type: string) =>
                type === 'movie' ? films() : null
            );
        const one = [accounts[0]];

        // Ticked: its films read hangs. Unticked meanwhile: a new read.
        const late = matchKeptCatalogTitles(store, ['Dune'], one, true);
        await matchKeptCatalogTitles(store, ['Dune'], one, false);
        release(null);
        await late;

        const before = store.read.mock.calls.length;
        await expect(
            matchKeptCatalogTitles(store, ['Dune'], one, false)
        ).resolves.toEqual([expect.objectContaining({ xtreamId: 11 })]);
        // The unticked films index kept: only the series asked again.
        expect(store.read.mock.calls.slice(before)).toEqual([
            ['pl-1', 'series'],
        ]);
    });
});

// 4.35: what the PC's database answers there (`dbTitlesToldApartByCountry`).
describe('keptTitleCountries', () => {
    it('keeps a country that tells two listed titles apart, from the index the matcher read', async () => {
        const store = keptStore({ 'pl-1:movie': yagas() });
        await matchKeptCatalogTitles(store, ['Yaga'], [accounts[0]], false);
        const reads = () =>
            store.read.mock.calls.filter(([, type]) => type === 'movie').length;
        expect(reads()).toBe(1);

        const keys = await keptTitleCountries(store, accounts[0], false);
        expect(keys?.movie).toHaveLength(1);
        expect(keys).toEqual({
            movie: [
                ...titlesToldApartByCountry([
                    'Yaga (2026) (CA)',
                    'Yaga (2026) (US)',
                ]),
            ],
            series: [],
        });
        expect(reads()).toBe(1);

        // Ticked, the American one is not listed: nothing to tell apart.
        await expect(
            keptTitleCountries(store, accounts[0], true)
        ).resolves.toEqual({ movie: [], series: [] });
    });

    it('answers null while neither its films nor its series are kept', async () => {
        const store = keptStore({ 'pl-1:movie': yagas() });
        await expect(
            keptTitleCountries(store, accounts[1], true)
        ).resolves.toBeNull();
        await expect(
            keptCategories(store, accounts[1], 'movie', true)
        ).resolves.toBeNull();
    });

    it('names every category under the provider’s id, a hidden one too, never « Aussi en français »', async () => {
        const store = keptStore({ 'pl-1:movie': films() });
        await expect(
            keptCategories(store, accounts[0], 'movie', true)
        ).resolves.toEqual([
            { id: '101', name: 'VOD | Action' },
            { id: '102', name: 'NL | Docu' },
            { id: '103', name: 'Cachée' },
        ]);
    });
});

/**
 * The little of IndexedDB the store uses: a write lands when its transaction
 * completes — once its last request answered —, as in a browser.
 */
const copy = <T>(value: T): T =>
    value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);

function fakeFactory(): IDBFactory {
    const records = new Map<string, unknown>();
    const stores = new Set<string>();
    const later = (run: () => void) => setTimeout(run, 0);
    const database = {
        objectStoreNames: { contains: (name: string) => stores.has(name) },
        createObjectStore: (name: string) => stores.add(name),
        close: () => undefined,
        transaction: (_: string, mode: string) => {
            const staged: (() => void)[] = [];
            let waiting = 0;
            const answer = (result: () => unknown) => {
                const request = {
                    result: undefined as unknown,
                    onsuccess: null as null | (() => void),
                    onerror: null,
                };
                waiting++;
                later(() => {
                    request.result = result();
                    request.onsuccess?.();
                    if (--waiting > 0 || mode !== 'readwrite') return;
                    for (const apply of staged) apply();
                    transaction.oncomplete?.();
                });
                return request;
            };
            const transaction = {
                oncomplete: null as null | (() => void),
                onerror: null,
                onabort: null,
                objectStore: () => ({
                    get: (key: string) => answer(() => copy(records.get(key))),
                    put: (value: unknown, key: string) => {
                        const kept = copy(value);
                        staged.push(() => records.set(key, kept));
                        return answer(() => key);
                    },
                    delete: (key: string) => {
                        staged.push(() => records.delete(key));
                        return answer(() => undefined);
                    },
                }),
            };
            return transaction;
        },
    };
    return {
        open: () => {
            const request = {
                result: database,
                onsuccess: null as null | (() => void),
                onerror: null,
                onupgradeneeded: null as null | (() => void),
                onblocked: null,
            };
            later(() => {
                if (!stores.has('catalogs')) request.onupgradeneeded?.();
                request.onsuccess?.();
            });
            return request;
        },
    } as unknown as IDBFactory;
}

describe('the kept catalogs read again once the device wrote them', () => {
    const app = globalThis as { AuroraPhone?: unknown };
    afterEach(() => {
        delete app.AuroraPhone;
    });

    it('counts the writes and removals that land', async () => {
        const store = new IndexedDbPwaCatalogStore(fakeFactory);
        const before = pwaCatalogGeneration();
        await expect(store.write('pl-1', films())).resolves.toBe(true);
        expect(pwaCatalogGeneration()).toBe(before + 1);
        await store.remove('pl-1');
        expect(pwaCatalogGeneration()).toBe(before + 2);
        await store.read('pl-1', 'movie');
        expect(pwaCatalogGeneration()).toBe(before + 2);
    });

    it('matches the new catalog after a write, and nothing after a removal', async () => {
        const store = new IndexedDbPwaCatalogStore(fakeFactory);
        const one = [accounts[0]];
        await store.write('pl-1', films('v1', 'Dune'));
        await expect(
            matchKeptCatalogTitles(store, ['Dune'], one, true)
        ).resolves.toHaveLength(1);

        await store.write('pl-1', films('v2', 'Dune Part Two'));
        await expect(
            matchKeptCatalogTitles(store, ['Dune'], one, true)
        ).resolves.toEqual([]);
        await expect(
            matchKeptCatalogTitles(store, ['Dune Part Two'], one, true)
        ).resolves.toEqual([expect.objectContaining({ xtreamId: 11 })]);

        await store.remove('pl-1');
        await expect(
            matchKeptCatalogTitles(store, ['Dune Part Two'], one, true)
        ).resolves.toEqual([]);
    });

    // 4.35: a phone its PC feeds hears of a new catalog by its write alone.
    it('tells the countries apart again after a write and a removal of films, never for channels', async () => {
        const store = new IndexedDbPwaCatalogStore(fakeFactory);
        const bridge = Object.getOwnPropertyDescriptor(window, 'electron');
        Reflect.deleteProperty(window, 'electron');
        const read = jest.fn((account: string) =>
            keptTitleCountries(store, { id: account, name: '' }, false)
        );
        setKeptTitles({
            available: () => true,
            shownUnder: () => 'false',
            countries: read,
            categories: async () => null,
        });
        try {
            const countries = new AccountTitleCountriesService();
            const settle = async () => {
                countries.apart('pl-1', 'a', 'movie');
                // Its own readings, not a delay: a loaded machine took longer
                // than 50 ms. The service took each answer before this does.
                await Promise.all(read.mock.results.map(({ value }) => value));
                return countries.apart('pl-1', 'a', 'movie')?.size;
            };
            await store.write('pl-1', yagas('v1', 'Polder'));
            await expect(settle()).resolves.toBe(0);
            await store.write('pl-1', yagas('v2'));
            await expect(settle()).resolves.toBe(1);
            await store.write('pl-1', yagas('v3', 'Polder'));
            await expect(settle()).resolves.toBe(0);
            expect(read).toHaveBeenCalledTimes(3);

            await store.write('pl-1', { ...yagas('v4'), type: 'live' });
            await settle();
            expect(read).toHaveBeenCalledTimes(3);
            await store.remove('pl-1');
            await settle();
            expect(read.mock.calls.length).toBeGreaterThan(3);
        } finally {
            setKeptTitles(null);
            if (bridge) Object.defineProperty(window, 'electron', bridge);
        }
    });

    // 3.51 — Hugo, 23 Dec 2026 at 03:13, on his phone's Home: « je n'ai pas […]
    // recommandation pour toi, tendance de la semaine ». The app has no PC.
    it('in the phone app, matches the provider’s own lists: every part, under the box, new ones once kept', async () => {
        app.AuroraPhone = { tell: jest.fn() };
        const store = new IndexedDbPwaCatalogStore(fakeFactory);
        const account = {
            _id: 'pl-1',
            title: 'Mon compte',
            serverUrl: 'http://provider.test',
            username: 'user',
            password: 'synthetic-password',
        };
        const frenchOnly = signal(true);
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                { provide: XtreamApiService, useValue: {} },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylistById: () => of(account),
                        transformPlaylistMeta: () => of(null),
                    },
                },
                { provide: PWA_CATALOG_STORE, useValue: store },
                {
                    provide: SettingsStore,
                    useValue: { showFrenchContentOnly: frenchOnly },
                },
            ],
        });
        const source = TestBed.inject(PwaXtreamDataSource);
        const category = (category_id: string, category_name: string) => ({
            category_id,
            category_name,
            parent_id: 0,
        });
        for (const type of ['vod', 'live'])
            source.categoryCache.set(`pl-1-${type}-categories`, [
                category('201', 'FR - Films'),
                category('202', '|AS| ENGLISH'),
            ]);
        const film = (id: number, name: string, category_id = '201') => ({
            stream_id: id,
            name,
            category_id,
        });
        const come = (type: 'movie' | 'live', rows: object[]) =>
            keepProviderLists(source, store, 'pl-1', account, type, rows);
        const match = (titles: string[]) =>
            source.matchKeptTitles(titles, [accounts[0]]);

        await expect(match(['Dune'])).resolves.toEqual([]);
        await come('movie', [
            film(1, 'FR - Arrival (2016)'),
            ...Array.from({ length: 1_200 }, (_, index) =>
                film(index + 10, `FR - Film ${index}`)
            ),
            film(5_001, 'FR - Dune (2021)'),
            film(5_002, 'Polder', '202'),
        ]);
        await expect(match(['Arrival', 'Dune', 'Polder'])).resolves.toEqual([
            expect.objectContaining({ queryTitle: 'Arrival', xtreamId: 1 }),
            expect.objectContaining({
                queryTitle: 'Dune',
                playlistName: 'Mon compte',
                type: 'movie',
                xtreamId: 5_001,
                categoryId: 201,
                catalogCategoryName: 'FR - Films',
            }),
        ]);
        // 4.35: its categories come from the head of these lists alone.
        await expect(source.keptCategories('pl-1', 'movie')).resolves.toEqual([
            { id: '201', name: 'FR - Films' },
            { id: '202', name: '|AS| ENGLISH' },
        ]);
        await expect(
            source.keptCategories('pl-1', 'series')
        ).resolves.toBeNull();
        // The account edited to another provider: these are not its lists.
        const { serverUrl } = account;
        const head = () =>
            readProviderCategories(source, store, 'pl-1', 'movie');
        await expect(head()).resolves.toHaveLength(2);
        account.serverUrl = 'http://other.test';
        await expect(head()).resolves.toBeNull();
        account.serverUrl = serverUrl;
        frenchOnly.set(false);
        await expect(match(['Polder'])).resolves.toEqual([
            expect.objectContaining({ xtreamId: 5_002, categoryId: 202 }),
        ]);

        // His categories on this phone (4.5): none hidden is proposed; one of
        // another language shown by hand is, whatever the box says.
        const choose = (hidden: number[], shownByHand: number[]) =>
            keepPhoneCategories(localStorage, 'pl-1', 'movies', {
                hidden,
                shownByHand,
            });
        choose([202], []);
        await expect(match(['Polder', 'Dune'])).resolves.toEqual([
            expect.objectContaining({ xtreamId: 5_001 }),
        ]);
        frenchOnly.set(true);
        choose([], [202]);
        await expect(match(['Polder'])).resolves.toEqual([
            expect.objectContaining({ xtreamId: 5_002 }),
        ]);
        frenchOnly.set(false);

        const read = pwaCatalogGeneration();
        await come('live', [film(1, 'FR - Une chaîne')]);
        expect(pwaCatalogGeneration()).toBe(read);
        await come('movie', [
            film(5_003, 'FR - Tenet (2020)'),
            film(5_004, 'FR - Yaga (2026) (CA)'),
            film(5_005, 'FR - Yaga (2026) (US)'),
        ]);
        // A page that is not the app never meets these lists.
        delete app.AuroraPhone;
        await expect(match(['Tenet'])).resolves.toEqual([]);
        await expect(source.keptTitleCountries('pl-1')).resolves.toBeNull();
        app.AuroraPhone = { tell: jest.fn() };
        await expect(source.keptTitleCountries('pl-1')).resolves.toEqual({
            movie: [expect.any(String)],
            series: [],
        });
        await expect(match(['Dune', 'Tenet'])).resolves.toEqual([
            expect.objectContaining({ xtreamId: 5_003 }),
        ]);
        await forgetProviderLists(source, store, 'pl-1');
        await expect(match(['Tenet'])).resolves.toEqual([]);
    });
});

// « Sources » in the phone app (4.34): the other copies of the film open,
// found in the same indexes, by the PC's rule.
describe('findFilmSources, in the phone app', () => {
    const page = globalThis as { AuroraPhone?: object };
    const frenchOnly = signal(false);
    let source: PwaXtreamDataSource;
    let store: IndexedDbPwaCatalogStore;

    const film = (stream_id: number, name: string, category_id = '201') => ({
        stream_id,
        name,
        category_id,
    });
    const hide = (playlistId: string, ...hidden: number[]) =>
        keepPhoneCategories(localStorage, playlistId, 'movies', {
            hidden,
            shownByHand: [],
        });
    /** Of « Dune (2021) », open in the first account. */
    const find = (
        more: {
            title?: string;
            kind?: 'movie' | 'series';
            currentContentId?: number;
            keepContentId?: number;
        } = {}
    ) =>
        source.findFilmSources({
            title: 'Dune (2021)',
            currentPlaylistId: 'pl-1',
            currentContentId: 1,
            ...more,
        });
    const ids = async (...request: Parameters<typeof find>) =>
        (await find(...request)).map((row) => row.xtreamId);

    beforeEach(async () => {
        localStorage.clear();
        page.AuroraPhone = { tell: jest.fn() };
        frenchOnly.set(false);
        const { factory } = fakeIndexedDb();
        store = new IndexedDbPwaCatalogStore(() => factory);
        const account = { ...credentials, _id: 'pl-1', title: 'Mon compte' };
        ({ dataSource: source } = loadCatalogPage({
            apiService: { getStreams: jest.fn(), getCategories: jest.fn() },
            account: () => account,
            store,
            frenchOnly,
            playlists: [
                { ...account, _id: 'pl-1' },
                { ...account, _id: 'pl-2', title: 'Autre' },
                // No list of its own is kept here.
                { _id: 'm3u', title: 'Une liste M3U' },
            ],
        }));
        const keep = (playlistId: string, rows: object[]) => {
            source.categoryCache.set(
                `${playlistId}-vod-categories`,
                ['FR | Films', '|AS| ENGLISH', 'FR | Netflix'].map(
                    (category_name, index) => ({
                        category_id: String(201 + index),
                        category_name,
                        parent_id: 0,
                    })
                )
            );
            return keepProviderLists(
                source,
                store,
                playlistId,
                credentials,
                'movie',
                rows
            );
        };
        await keep('pl-1', [
            film(1, 'FR - Dune (2021)'),
            film(2, 'FR - Dune (2021) 4K', '203'),
            film(3, 'FR - Dune (1984) 4K'),
            film(4, 'EN - Dune (2021)'),
            film(5, 'Arrival (2016)'),
            film(6, 'Arrival (2016) 4K', '203'),
            film(7, 'Arrival (2016) HD', '202'),
        ]);
        await keep('pl-2', [
            film(11, 'FR - Dune (2021)'),
            film(11, 'FR - Dune (2021)', '203'),
            film(12, 'DUNE'),
            film(13, 'Dune (1984)'),
            film(14, 'Arrival (2016)'),
            film(15, 'Dune 2021', '202'),
        ]);
    });

    afterEach(() => {
        delete page.AuroraPhone;
        localStorage.clear();
    });

    it('offers those of his other accounts, then its own of another quality; never the film of another year', async () => {
        const found = await find();
        expect(
            found.map((row) => [
                row.playlistName,
                row.xtreamId,
                row.matchConfidence,
                row.year,
            ])
        ).toEqual([
            ['Autre', 11, 'exact', 2021],
            ['Autre', 12, 'exact', null],
            ['Autre', 15, 'fuzzy', 2021],
            ['Mon compte', 2, 'exact', 2021],
        ]);
        // One stream in two categories is one copy, and says both.
        expect(found[0]).toMatchObject({
            playlistId: 'pl-2',
            categoryId: 201,
            title: 'FR - Dune (2021)',
            categoryNames: ['FR | Films', 'FR | Netflix'],
        });
        // The one he pinned in the account open, whatever its language.
        await expect(ids({ keepContentId: 4 })).resolves.toEqual([
            11, 12, 15, 4, 2,
        ]);
        // Titles that say no language have their category's.
        await expect(
            ids({ title: 'Arrival (2016)', currentContentId: 5 })
        ).resolves.toEqual([14, 6]);
        await expect(ids({ title: ' ' })).resolves.toEqual([]);
    });

    it('offers nothing of a category he hid, nor of another language under « Show French content only »', async () => {
        frenchOnly.set(true);
        await expect(ids()).resolves.toEqual([11, 12, 2]);
        frenchOnly.set(false);
        hide('pl-2', 201);
        await expect(ids()).resolves.toEqual([11, 15, 2]);
        // The open film's own is hidden: its sheet's name finds its copy.
        hide('pl-1', 201);
        await expect(ids({ title: 'FR - Dune (2021)' })).resolves.toEqual([
            11, 15, 2,
        ]);
    });

    // « Changer de source tout seul » for the series (Hugo, 31 Dec 2026).
    it('offers the copies of a series among the series alone, each with its poster', async () => {
        const keep = (playlistId: string, rows: [number, string][]) => {
            source.categoryCache.set(`${playlistId}-series-categories`, [
                {
                    category_id: '301',
                    category_name: 'FR | Séries',
                    parent_id: 0,
                },
            ]);
            return keepProviderLists(
                source,
                store,
                playlistId,
                credentials,
                'series',
                rows.map(([series_id, name]) => ({
                    series_id,
                    name,
                    category_id: '301',
                }))
            );
        };
        // Named as the film, one under the same number.
        await keep('pl-1', [
            [1, 'FR - Dune (2021)'],
            [8, 'FR - Dune (2021) 4K'],
        ]);
        await keep('pl-2', [[21, 'FR - Dune (2021)']]);
        source.contentCache.set('pl-1-series-content', [
            { xtream_id: 8, poster_url: 'http://p.example/s8.jpg' },
        ]);

        const found = await find({ kind: 'series' });
        expect(
            found.map(({ xtreamId, posterUrl }) => [xtreamId, posterUrl])
        ).toEqual([
            [21, null],
            [8, 'http://p.example/s8.jpg'],
        ]);
        await expect(ids()).resolves.toEqual([11, 12, 15, 2]);
    });

    it('gives each its poster, as the session holds it, else the open film’s', async () => {
        const poster = (id: number) => `http://p.example/${id}.jpg`;
        source.contentCache.set(
            'pl-1-movie-content',
            [1, 2].map((id) => ({ xtream_id: id, poster_url: poster(id) }))
        );
        expect((await find()).map((row) => row.posterUrl)).toEqual([
            poster(1),
            poster(1),
            poster(1),
            poster(2),
        ]);
    });

    it('reads nothing in a browser', async () => {
        delete page.AuroraPhone;
        const read = jest.spyOn(store, 'read');
        await expect(find()).resolves.toEqual([]);
        expect(read).not.toHaveBeenCalled();
    });

    // 4.45: the search's answers, by the PC's rule (idea 118). `list` is what
    // the session holds: the rows beforeEach kept on the phone, or others.
    describe('the search shows a film once', () => {
        const DUNES = [
            film(1, 'FR - Dune (2021)'),
            film(2, 'FR - Dune (2021) 4K', '203'),
            film(3, 'FR - Dune (1984) 4K'),
            film(4, 'EN - Dune (2021)'),
        ];
        const list = (
            rows: readonly object[],
            type: 'movie' | 'series' | 'live' = 'movie'
        ) =>
            source.contentCache.set(
                `pl-1-${type}-content`,
                normalizePwaCatalogContent(rows, type)
            );
        const search = async (term: string, withoutHidden?: boolean) =>
            (
                await source.searchContent(
                    'pl-1',
                    term,
                    ['movie', 'series', 'live'],
                    withoutHidden,
                    true
                )
            ).map((row) => row.xtream_id);

        const EVERY = [
            ...DUNES,
            film(5, 'Arrival (2016)'),
            film(6, 'Arrival (2016) 4K', '203'),
            film(7, 'Arrival (2016) HD', '202'),
        ];

        it('and each copy it leaves out is on the sheet of the one that stays', async () => {
            list(EVERY);
            const terms: [string, number[], number[]][] = [
                ['dune', [1, 3, 4], [2]],
                ['arrival', [5, 7], [6]],
                // Found by its nearest name (idea 115).
                ['arival', [5, 7], [6]],
            ];
            for (const [term, shown, left] of terms) {
                expect([term, await search(term)]).toEqual([term, shown]);
                const offered = await Promise.all(
                    shown.map((currentContentId) =>
                        ids({
                            title: EVERY[currentContentId - 1].name,
                            currentContentId,
                        })
                    )
                );
                expect([term, ...left]).toEqual([
                    term,
                    ...left.filter((id) =>
                        offered.some((sheet) => sheet.includes(id))
                    ),
                ]);
            }
            // Only the app has these sheets.
            delete page.AuroraPhone;
            await expect(search('dune')).resolves.toEqual([1, 2, 3, 4]);
        });

        it('one stream in two categories is one; two streams of a series, or a channel, stay', async () => {
            source.categoryCache.set('pl-1-series-categories', [
                { category_id: '1', category_name: 'FR | A', parent_id: 0 },
                { category_id: '2', category_name: 'FR | B', parent_id: 0 },
            ]);
            const serie = (
                series_id: number,
                name: string,
                category_id: string
            ) => ({ series_id, name, category_id });
            list([
                film(1, 'FR - Dune (2021)'),
                film(1, 'FR - Dune (2021)', '203'),
            ]);
            list(
                [
                    serie(1, 'FR - Dune Prophecy', '1'),
                    serie(1, 'FR - Dune Prophecy', '2'),
                    serie(2, 'FR - Dune Prophecy 4K', '1'),
                ],
                'series'
            );
            list(
                [film(1, 'FR - Dune TV'), film(1, 'FR - Dune TV', '203')],
                'live'
            );
            await expect(search('dune')).resolves.toEqual([1, 1, 2, 1, 1]);
        });

        it('by the copy he played last, else his favorite', async () => {
            const later = () => new Promise((done) => setTimeout(done, 5));
            list([...DUNES, film(8, 'FR - Dune (2021) HD')]);
            await source.addFavorite({ type: 'movie', id: 2 }, 'pl-1');
            await expect(search('dune')).resolves.toEqual([2, 3, 4]);
            await source.savePlaybackPosition('pl-1', {
                contentXtreamId: 8,
                contentType: 'vod',
                positionSeconds: 60,
            });
            await expect(search('dune')).resolves.toEqual([8, 3, 4]);
            await later();
            await source.addRecentItem({ type: 'movie', id: 1 }, 'pl-1');
            await expect(search('dune')).resolves.toEqual([1, 3, 4]);
        });

        it('but never a copy no sheet offers, nor one that would take the film away', async () => {
            const every = [1, 2, 3, 4];
            list(DUNES);
            // A category he hid.
            hide('pl-1', 203);
            await expect(search('dune')).resolves.toEqual(every);
            await expect(search('dune', true)).resolves.toEqual([1, 3, 4]);
            hide('pl-1');
            // A title he hid by hand: the page leaves it out by itself.
            TestBed.inject(XtreamHiddenTitlesService).hide(
                'vod',
                'fr - dune (2021)'
            );
            await expect(search('dune', true)).resolves.toEqual(every);
            await expect(search('dune')).resolves.toEqual([1, 3, 4]);
            // Categories not read yet: none says its language.
            const names = source.categoryCache.get('pl-1-vod-categories') ?? [];
            source.categoryCache.delete('pl-1-vod-categories');
            await expect(search('dune')).resolves.toEqual(every);
            // Lists this phone no longer keeps: the sheets find nothing.
            await forgetProviderLists(source, store, 'pl-1');
            source.categoryCache.set('pl-1-vod-categories', names);
            list(DUNES);
            await expect(search('dune')).resolves.toEqual(every);
        });

        it('reads each title once, those of the best results, and nothing more when none is a copy', async () => {
            let read = 0;
            const rows = Array.from(
                { length: FILMS_COMPARED + 3 },
                (_, at) => ({
                    type: 'movie',
                    xtream_id: at + 1,
                    category_id: '201',
                    name: `Film ${at}`,
                    get title() {
                        read += 1;
                        return `FR - Film ${at} (2020)`;
                    },
                })
            );
            const opened = jest.spyOn(store, 'open');
            source.contentCache.set('pl-1-movie-content', rows);
            await expect(search('film')).resolves.toHaveLength(rows.length);
            await search('film');
            expect(read).toBe(FILMS_COMPARED);
            expect(opened).not.toHaveBeenCalled();

            // The next letter stops it at its next turn, while it reads the
            // titles, then the whole answer: never taken for a rule that
            // failed, every copy left in.
            let clock = 0;
            const now = jest
                .spyOn(performance, 'now')
                .mockImplementation(() => (clock += 5));
            for (const key of ['title', 'xtream_id']) {
                const letter = new AbortController();
                const further = jest.fn(() => 'Film 100');
                const typed = rows.map(({ name }, at) => ({
                    type: 'movie',
                    xtream_id: at + 1,
                    category_id: '201',
                    name,
                    title: name,
                }));
                Object.defineProperty(typed[100], 'title', { get: further });
                Object.defineProperty(typed[30], key, {
                    get: () => {
                        letter.abort();
                        return 'Film 30';
                    },
                });
                source.contentCache.set('pl-1-movie-content', typed);
                await expect(
                    source.searchContent(
                        'pl-1',
                        'film',
                        ['movie'],
                        false,
                        false,
                        letter.signal
                    )
                ).rejects.toMatchObject({ name: 'AbortError' });
                expect(further).toHaveBeenCalledTimes(key === 'title' ? 0 : 1);
            }

            // Nor « Show French content only », which reads each title found,
            // and a French copy of those his PCs heard in French.
            frenchOnly.set(true);
            localStorage.setItem(
                `${HEARD_FRENCH_PREFIX}pl-1`,
                JSON.stringify({
                    'movie:10': {
                        f: true,
                        v: 'french',
                        n: 'EN - Film 9',
                        t: 1,
                    },
                })
            );
            const foreign = rows.map(({ name }, at) => ({
                type: 'movie',
                xtream_id: at + 1,
                category_id: '201',
                name,
                title: at === 9 || at === 11 ? `EN - ${name}` : name,
            }));
            source.contentCache.set('pl-1-movie-content', foreign);
            const shown = await search('film');
            expect(shown).toContain(10);
            expect(shown).not.toContain(12);
            // A phone too slow to follow the letters reads them all in one
            // go, then stops too.
            for (const atOnce of [false, true]) {
                const letter = new AbortController();
                const further = jest.fn(() => 'Film 500');
                const typed = foreign.map((row) => ({ ...row }));
                Object.defineProperty(typed[500], 'title', { get: further });
                Object.defineProperty(typed[30], 'title', {
                    get: () => {
                        letter.abort();
                        return 'Film 30';
                    },
                });
                source.contentCache.set('pl-1-movie-content', typed);
                await expect(
                    source.searchContent(
                        'pl-1',
                        'film',
                        ['movie'],
                        false,
                        false,
                        letter.signal,
                        atOnce
                    )
                ).rejects.toMatchObject({ name: 'AbortError' });
                expect(further.mock.calls.length > 0).toBe(atOnce);
            }
            now.mockRestore();
        });
    });
});
