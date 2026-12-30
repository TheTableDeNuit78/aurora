import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PlaylistsService, SettingsStore } from '@iptvnator/services';
import {
    isSourceBackendRequest,
    sourceConnection,
} from '@iptvnator/services/source-sync/connection';
import { XTREAM_CATALOG_CHANGED_EVENT } from '@iptvnator/services/xtream-daily-refresh';
import { keepPhoneCategories } from '@iptvnator/services/xtream-phone-categories';
import {
    AURORA_RECENT_LIMIT,
    type AuroraRecentRow,
    type HeardFrenchEntry,
    type XtreamUpdatePeriod,
} from '@iptvnator/shared/interfaces';
import { NEVER, of, throwError } from 'rxjs';
import { credentialsOf } from './provider-catalog-head';
import {
    PROVIDER_LISTS_DAY_MS,
    forgetProviderLists,
    keepProviderLists,
} from './provider-catalog-kept';
import { UNTOUCHED_MS } from './provider-catalog-quiet';
import {
    LISTEN_AFTER_FAILURE_MS,
    LISTEN_MAX_FAILURES,
    LISTEN_PAUSE_MS,
    LISTEN_PER_DAY,
    titlesToListen,
    type HeardTitles,
} from './provider-listening';
import { newestProviderRows } from './provider-recent';
import type { PwaCatalogStore } from './pwa-catalog-cache';
import {
    PC_RECENT_TIMEOUT_MS,
    fetchPcRecentlyAdded,
    pcRecentUrl,
    phoneRecentlyAdded,
    type PhoneRecentOwner,
} from './pwa-pc-recent';
import type { XtreamPlaylistData } from './xtream-data-source.interface';

jest.mock('@iptvnator/services/source-sync/connection', () => ({
    sourceConnection: jest.fn(),
    isSourceBackendRequest: jest.fn(),
}));

const URL = 'http://192.168.1.20:4334/api/v1/aurora/recent';
const title = (id: number, type: 'movie' | 'series') => ({
    playlist_id: 'remote-1',
    xtream_id: id,
    title: `FR - Titre ${id}`,
    type,
});
const DOCUMENT = {
    version: 'v1',
    french: { movies: [title(1, 'movie')], series: [title(2, 'series')] },
    all: {
        movies: [title(1, 'movie'), title(3, 'movie')],
        series: [title(2, 'series'), title(4, 'series')],
    },
};
const httpAnswering = (answer: ReturnType<HttpClient['get']>) => {
    const get = jest.fn(() => answer);
    return { http: { get } as unknown as Pick<HttpClient, 'get'>, get };
};

afterEach(() => {
    jest.useRealTimers();
    jest.resetAllMocks();
});

describe('pcRecentUrl (3R-TEL-ACCUEIL-NOUVEAUTES-F5)', () => {
    it("is the PC's server's, when this page speaks to one", () => {
        (sourceConnection as jest.Mock).mockReturnValue({
            apiUrl: 'http://192.168.1.20:4334/api',
        });
        (isSourceBackendRequest as jest.Mock).mockReturnValue(true);
        expect(pcRecentUrl()).toBe(URL);
        expect(isSourceBackendRequest).toHaveBeenCalledWith(URL);
    });

    it('is none for a plain web page, Electron, or a connection that throws', () => {
        (sourceConnection as jest.Mock).mockReturnValue(null);
        expect(pcRecentUrl()).toBeNull();
        (sourceConnection as jest.Mock).mockReturnValue({
            apiUrl: 'http://192.168.1.20:4334/api',
        });
        (isSourceBackendRequest as jest.Mock).mockReturnValue(false);
        expect(pcRecentUrl()).toBeNull();
        (sourceConnection as jest.Mock).mockImplementation(() => {
            throw new Error('storage refused');
        });
        expect(pcRecentUrl()).toBeNull();
    });
});

describe('fetchPcRecentlyAdded (3R-TEL-ACCUEIL-NOUVEAUTES-F5)', () => {
    it("gives the pair the phone's box says: French ticked, or all", async () => {
        const { http, get } = httpAnswering(of(DOCUMENT));
        expect(await fetchPcRecentlyAdded(http, true, URL)).toEqual(
            DOCUMENT.french
        );
        expect(await fetchPcRecentlyAdded(http, false, URL)).toEqual(
            DOCUMENT.all
        );
        expect(get).toHaveBeenCalledWith(URL);
    });

    it('asks nothing without a PC to ask', async () => {
        const { http, get } = httpAnswering(of(DOCUMENT));
        (sourceConnection as jest.Mock).mockReturnValue(null);
        expect(await fetchPcRecentlyAdded(http, true)).toBeNull();
        expect(await fetchPcRecentlyAdded(http, true, null)).toBeNull();
        expect(get).not.toHaveBeenCalled();
    });

    it.each([
        [
            'nothing put yet',
            throwError(() => new HttpErrorResponse({ status: 404 })),
        ],
        ['the PC away', throwError(() => new HttpErrorResponse({ status: 0 }))],
        ['a body that is not the document', of({ version: 'v1' })],
        ['an empty body', of(null)],
    ])('answers null for %s, never a throw', async (_label, answer) => {
        const { http } = httpAnswering(answer as ReturnType<HttpClient['get']>);
        await expect(fetchPcRecentlyAdded(http, true, URL)).resolves.toBeNull();
    });

    it(`gives up after ${PC_RECENT_TIMEOUT_MS / 1000} s without an answer`, async () => {
        jest.useFakeTimers();
        const { http } = httpAnswering(NEVER);
        const answer = fetchPcRecentlyAdded(http, true, URL);
        await jest.advanceTimersByTimeAsync(PC_RECENT_TIMEOUT_MS - 1);
        let settled = false;
        void answer.then(() => (settled = true));
        await Promise.resolve();
        expect(settled).toBe(false);
        await jest.advanceTimersByTimeAsync(1);
        await expect(answer).resolves.toBeNull();
    });
});

// 3.42 — Hugo, 23 Dec 2026 at 02:54, on his phone: « Dans accueil, j'ai que 3
// films ou séries, alors que c'est 5 » ; 03:13: « je n'ai pas nouveau film,
// nouvelle série ». The phone app has no PC to ask.
describe('the provider’s newest titles, for the phone app without a PC (3.42)', () => {
    const NOW = Date.parse('2026-12-23T03:00:00.000Z');
    const daysAgo = (days: number) => String(NOW / 1000 - days * 86_400);
    const FRENCH = { category_id: '201', category_name: 'Films', parent_id: 0 };
    const ENGLISH = {
        category_id: '2',
        category_name: '|AS| ENGLISH',
        parent_id: 0,
    };
    /** The one he hides. */
    const HORROR = {
        category_id: '9',
        category_name: 'Horreur',
        parent_id: 0,
    };
    const film = (id: number, days: number, more: object = {}) => ({
        stream_id: id,
        name: `Film ${id}`,
        category_id: '201',
        stream_icon: `https://img.example/${id}.jpg`,
        added: daysAgo(days),
        ...more,
    });
    const ids = (rows: readonly AuroraRecentRow[] = []) =>
        rows.map((row) => row.xtream_id);

    describe('the rule, the PC’s', () => {
        it('newest first, the undated, the future ones and those of no listed category out, a series by its last change with its wide image', () => {
            const films = newestProviderRows(
                'account',
                'movie',
                [FRENCH],
                [
                    film(1, 3),
                    film(2, 1),
                    film(3, 0, { added: '' }),
                    film(4, -30),
                    film(5, 1),
                    film(6, 0, { category_id: '999' }),
                ],
                NOW
            );
            // Of one same date, the last listed first: the PC's own order
            // (`phone-recently-added.sqlite.spec`).
            expect(ids(films.all)).toEqual([5, 2, 1]);
            expect(ids(films.french)).toEqual([5, 2, 1]);
            expect(films.all[0]).toMatchObject({
                playlist_id: 'account',
                type: 'movie',
                title: 'Film 5',
                poster_url: 'https://img.example/5.jpg',
                backdrop_url: null,
                added_at: daysAgo(1),
            });
            const series = newestProviderRows(
                'account',
                'series',
                [FRENCH],
                [
                    {
                        series_id: 8,
                        name: 'Old',
                        category_id: '201',
                        last_modified: daysAgo(4),
                    },
                    {
                        series_id: 7,
                        name: 'New episode',
                        category_id: '201',
                        added: daysAgo(90),
                        last_modified: daysAgo(0),
                        ...{ backdrop_path: ['', 'https://img.example/w.jpg'] },
                    },
                ],
                NOW
            );
            expect(ids(series.all)).toEqual([7, 8]);
            expect(series.all[0]).toMatchObject({
                type: 'series',
                backdrop_url: 'https://img.example/w.jpg',
                added_at: daysAgo(0),
            });
        });

        it('« Show French content only » ticked has its own, 24 at most in each', () => {
            const { french, all } = newestProviderRows(
                'account',
                'movie',
                [FRENCH, ENGLISH],
                [
                    film(1, 0, { category_id: '2' }),
                    film(2, 0, { name: 'EN - Film 2' }),
                    ...Array.from({ length: 30 }, (_, i) =>
                        film(10 + i, 1 + i)
                    ),
                ],
                NOW
            );
            expect(ids(all).slice(0, 3)).toEqual([2, 1, 10]);
            expect(all).toHaveLength(AURORA_RECENT_LIMIT);
            expect(ids(french)).toEqual(
                Array.from({ length: AURORA_RECENT_LIMIT }, (_, i) => 10 + i)
            );
        });

        it('none of a category he hides; one of another language he shows by hand is with the French ones (4.5)', () => {
            const { french, all } = newestProviderRows(
                'account',
                'movie',
                [FRENCH, ENGLISH, HORROR],
                [
                    film(1, 0, { category_id: '9' }),
                    film(2, 1, { category_id: '2' }),
                    film(3, 2),
                ],
                NOW,
                { key: '', hidden: new Set([9]), shownByHand: new Set([2]) }
            );
            expect(ids(all)).toEqual([2, 3]);
            expect(ids(french)).toEqual([2, 3]);
        });

        it('one his PCs heard in French is with the French ones, under « Aussi en français » (4.7)', () => {
            const n = 'EN - Film 1';
            const { french, all } = newestProviderRows(
                'account',
                'movie',
                [FRENCH, ENGLISH],
                [
                    film(1, 0, { name: n, category_id: '2' }),
                    film(2, 1, { category_id: '2' }),
                    film(3, 2),
                ],
                NOW,
                {
                    key: '1',
                    hidden: new Set(),
                    shownByHand: new Set(),
                    heard: {
                        type: 'movie',
                        key: '1',
                        titles: new Map([
                            [1, { f: true, v: 'french', n, t: 1 }],
                        ]),
                    },
                }
            );
            expect(ids(all)).toEqual([1, 2, 3]);
            expect(ids(french)).toEqual([1, 3]);
            expect(
                [french[0], all[0]].map((row) => row['category_id'])
            ).toEqual([2_000_000_001, '2']);
        });
    });

    describe('on the phone', () => {
        const app = globalThis as { AuroraPhone?: unknown };
        const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
        let records: Map<string, unknown>;
        let provider: Record<'movie' | 'series', object[]>;
        let account: XtreamPlaylistData;
        let heard: jest.Mock;
        /** What plays, until it is closed. */
        let playing: Promise<void> | undefined;
        /** His choice in « Nouveautés » (4.43). */
        const period = signal<XtreamUpdatePeriod>('24h');

        /** The little of IndexedDB these lists use, kept from page to page. */
        const database = {
            transaction: () => {
                let waiting = 0;
                const done: { oncomplete?: () => void } = {};
                const answer = (result: () => unknown) => {
                    const request: {
                        result?: unknown;
                        onsuccess?: () => void;
                    } = {};
                    waiting++;
                    setTimeout(() => {
                        request.result = result();
                        request.onsuccess?.();
                        if (--waiting === 0) done.oncomplete?.();
                    });
                    return request;
                };
                return Object.assign(done, {
                    objectStore: () => ({
                        get: (key: string) => answer(() => records.get(key)),
                        put: (value: unknown, key: string) =>
                            answer(() => records.set(key, value)),
                        delete: (key: string) =>
                            answer(() => records.delete(key)),
                    }),
                });
            },
        };
        const store = {
            open: async () => database,
        } as unknown as PwaCatalogStore;

        /** A new page of the app. */
        function page() {
            const categoryCache = new Map<string, unknown>();
            const contentCache = new Map<string, unknown>();
            const getContent = jest.fn(
                async (id: string, _: unknown, type: 'movie' | 'series') => {
                    contentCache.set(`${id}-${type}-content`, provider[type]);
                }
            );
            // What asks again the lists this phone keeps.
            const getStreams = jest.fn(
                async (_: unknown, type: 'movie' | 'series') => provider[type]
            );
            const injector = Injector.create({
                parent: TestBed.inject(Injector),
                providers: [
                    {
                        provide: PlaylistsService,
                        useValue: {
                            getAllPlaylists: () =>
                                of([
                                    { _id: 'm3u' },
                                    {
                                        _id: account.id,
                                        serverUrl: account.serverUrl,
                                    },
                                ]),
                        },
                    },
                    {
                        provide: SettingsStore,
                        useValue: { phoneUpdatePeriod: period },
                    },
                ],
            });
            const owner = {
                apiService: { getCategories: async () => [FRENCH], getStreams },
                reloadOpenCatalogs: () => undefined,
                categoryCache,
                contentCache,
                getContent,
                getCategories: async (id: string, _: unknown, type: string) =>
                    categoryCache.set(`${id}-${type}-categories`, [
                        FRENCH,
                        HORROR,
                    ]),
                getPlaylist: async () => account,
                catalogReloadGate: async () => playing,
                auroraCatalogKit: async () => ({ store }),
                injector,
            } as unknown as PhoneRecentOwner;
            const home = async (french = true) => {
                const read = phoneRecentlyAdded(owner, french);
                await pass(100);
                return read;
            };
            const close = () => injector.destroy();
            return { owner, getContent, getStreams, home, close };
        }

        /**
         * The provider's films just came to a screen, as `getContent` does, on
         * a page closed since: left open, it would ask them again as well, and
         * write what the page under test must be seen to leave alone.
         */
        async function filmsCome(rows: object[]): Promise<void> {
            const { owner, close } = page();
            void keepProviderLists(
                owner,
                store,
                account.id,
                credentialsOf(account),
                'movie',
                rows
            );
            await pass(100);
            close();
        }

        beforeEach(() => {
            jest.useFakeTimers({ now: NOW });
            app.AuroraPhone = { tell: jest.fn() };
            records = new Map();
            playing = undefined;
            period.set('24h');
            provider = { movie: [], series: [] };
            account = {
                id: 'account',
                name: 'Synthetic',
                serverUrl: 'http://provider.test',
                username: 'user',
                password: 'synthetic-password',
                type: 'xtream',
            };
            heard = jest.fn();
            window.addEventListener(XTREAM_CATALOG_CHANGED_EVENT, heard);
        });

        afterEach(() => {
            window.removeEventListener(XTREAM_CATALOG_CHANGED_EVENT, heard);
            localStorage.clear();
            delete app.AuroraPhone;
            delete (navigator as { connection?: unknown }).connection;
        });

        it('a new page’s Home reads them at once, without the provider; the open Home hears of new ones only', async () => {
            const films = [
                film(1, 2),
                film(2, 1),
                film(3, 0, { name: 'EN - Film 3' }),
            ];
            await filmsCome(films);
            expect(heard).toHaveBeenCalledTimes(1);
            const { home, getContent } = page();
            const lists = await home();
            expect(ids(lists?.movies)).toEqual([2, 1]);
            // The box unticked: the same lists, every language.
            expect(ids((await home(false))?.movies)).toEqual([3, 2, 1]);
            expect(lists?.movies[0]).toMatchObject({
                playlist_name: 'Synthetic',
            });
            expect(getContent).not.toHaveBeenCalled();

            await filmsCome(films);
            expect(heard).toHaveBeenCalledTimes(1);
            await filmsCome([...films, film(4, 0)]);
            expect(heard).toHaveBeenCalledTimes(2);
        });

        it('none kept yet: asked behind, once a page, when no finger touches and nothing plays; the Home then reads them', async () => {
            provider = {
                movie: [film(1, 2)],
                series: [
                    {
                        series_id: 7,
                        name: 'S',
                        category_id: '201',
                        last_modified: daysAgo(1),
                    },
                ],
            };
            const { home, getContent } = page();
            await expect(home()).resolves.toEqual({ movies: [], series: [] });
            await pass(UNTOUCHED_MS - 200);
            document.dispatchEvent(new Event('pointerdown'));
            await pass(UNTOUCHED_MS - 200);
            // This finger launched a film, watched without another.
            let closeFilm: () => void = () => undefined;
            playing = new Promise((resolve) => (closeFilm = resolve));
            await pass(UNTOUCHED_MS * 3);
            expect(getContent).not.toHaveBeenCalled();
            playing = undefined;
            closeFilm();
            await pass(UNTOUCHED_MS * 3);
            expect(heard).toHaveBeenCalledTimes(2);
            const lists = await home();
            expect(ids(lists?.movies)).toEqual([1]);
            expect(ids(lists?.series)).toEqual([7]);
            await pass(UNTOUCHED_MS * 3);
            expect(getContent.mock.calls.map(([, , type]) => type)).toEqual([
                'movie',
                'series',
            ]);
        });

        it('a day old: shown, and asked again behind; never on his mobile data', async () => {
            await filmsCome([film(1, 2)]);
            jest.setSystemTime(NOW + PROVIDER_LISTS_DAY_MS);
            const network = { type: 'cellular' };
            Object.defineProperty(navigator, 'connection', {
                configurable: true,
                value: network,
            });
            // The films he has, asked again by what keeps them, without being
            // read (`getStreams`); the series, none yet, as a screen would.
            const askedOf = (one: ReturnType<typeof page>) => ({
                again: one.getStreams.mock.calls.map(([, type]) => type),
                first: one.getContent.mock.calls.map(([, , type]) => type),
            });
            const nothing = { again: [], first: [] };
            const each = { again: ['movie'], first: ['series'] };
            const first = page();
            expect(ids((await first.home())?.movies)).toEqual([1]);
            await pass(UNTOUCHED_MS * 4);
            expect(askedOf(first)).toEqual(nothing);

            // Out of the house before anything was asked, then back.
            network.type = 'wifi';
            const left = page();
            await left.home();
            network.type = 'cellular';
            await pass(UNTOUCHED_MS * 4);
            expect(askedOf(left)).toEqual(nothing);
            network.type = 'wifi';
            await left.home();
            await pass(UNTOUCHED_MS * 4);
            expect(askedOf(left)).toEqual(each);

            expect(ids((await first.home())?.movies)).toEqual([1]);
            await pass(UNTOUCHED_MS * 4);
            expect(askedOf(first)).toEqual(each);
            // Still a day old, the provider gave nothing: not asked again here.
            await first.home();
            await pass(UNTOUCHED_MS * 4);
            expect(askedOf(first)).toEqual(each);
        });

        // 4.43 — Hugo, 23 Dec 2026 at 23:30: « je valide ».
        it('the Home alone left open: its films asked again as often as he chose, and read by nobody', async () => {
            await filmsCome([film(1, 2)]);
            period.set('1h');
            provider.movie = [film(1, 2), film(2, 0)];
            const { home, getContent, getStreams } = page();
            await home();
            const films = () =>
                getStreams.mock.calls.filter(([, type]) => type === 'movie');
            await pass(50 * 60 * 1000);
            expect(films()).toHaveLength(0);
            heard.mockClear();
            await pass(11 * 60 * 1000);
            expect(films()).toHaveLength(1);
            expect(heard).toHaveBeenCalledTimes(1);
            expect(ids((await home())?.movies)).toEqual([2, 1]);

            // The same ones an hour later: only their hour is counted, and
            // coming back to the Home then reads no list (83 MB) for nothing.
            await pass(60 * 60 * 1000);
            expect(films()).toHaveLength(2);
            expect(heard).toHaveBeenCalledTimes(1);
            await home();
            await pass(UNTOUCHED_MS * 4);
            expect(films()).toHaveLength(2);
            expect(
                getContent.mock.calls.filter(([, , type]) => type === 'movie')
            ).toEqual([]);
        });

        it('a category he hides leaves at once, others take its place behind; shown again, it is back (4.5)', async () => {
            const hide = (hidden: number[]) => {
                heard.mockClear();
                keepPhoneCategories(localStorage, account.id, 'movies', {
                    hidden,
                    shownByHand: [],
                });
                // The open Home reads again.
                expect(heard).toHaveBeenCalledTimes(1);
            };
            const horror = Array.from({ length: AURORA_RECENT_LIMIT }, (_, i) =>
                film(1 + i, 1 + i, { category_id: '9' })
            );
            provider.movie = [...horror, film(100, 60)];
            await filmsCome(provider.movie);
            const { home, getContent } = page();
            const firstOf = async () => ids((await home())?.movies)[0];
            await expect(firstOf()).resolves.toBe(1);

            // As often as he changes his mind.
            for (let time = 0; time < 2; time++) {
                hide([9]);
                await expect(firstOf()).resolves.toBeUndefined();
                await pass(UNTOUCHED_MS * 4);
                expect(ids((await home())?.movies)).toEqual([100]);
                hide([]);
                await home();
                await pass(UNTOUCHED_MS * 4);
                await expect(firstOf()).resolves.toBe(1);
            }
            const asked = getContent.mock.calls.length;
            await pass(UNTOUCHED_MS * 4);
            expect(getContent).toHaveBeenCalledTimes(asked);
        });

        it('another provider under the same account shows none of the first’s; a deleted account takes them away', async () => {
            await filmsCome([film(1, 2)]);
            const first = account.serverUrl;
            account = { ...account, serverUrl: 'http://other.test' };
            expect((await page().home())?.movies).toEqual([]);
            account = { ...account, serverUrl: first };
            expect((await page().home())?.movies).toHaveLength(1);

            void forgetProviderLists(page().owner, store, account.id);
            await pass(100);
            expect([...records.keys()]).toEqual([]);
        });

        // 4.8 — Hugo, 23 Dec 2026 at 03:22: « Je ne veux plus du tout que
        // l'application mobile passe par le PC. »
        describe('listens itself to what arrived since his PCs did (4.8)', () => {
            const said = (language: string) => ({
                info: { audio: { index: 1, tags: { language } } },
            });
            const sheets = new Map<number, object>();
            const asked: number[] = [];
            const getVodInfo = jest.fn();
            const getSeriesInfo = jest.fn();
            let noted: Record<string, HeardFrenchEntry>;
            let hidden: jest.SpyInstance<boolean, []>;
            const english = (id: number, days: number, more: object = {}) =>
                film(id, days, { name: `EN - Film ${id}`, ...more });

            /** The listening, ready; `null`: nothing to listen to. */
            async function ready(
                known: HeardTitles = {},
                settings: object = { onDestroy: () => undefined }
            ) {
                const { owner } = page();
                const phone = Object.assign(owner, {
                    apiService: { getVodInfo, getSeriesInfo },
                    injector: { get: () => settings },
                }) as unknown as Parameters<typeof titlesToListen>[0];
                const listening = titlesToListen(
                    phone,
                    store,
                    account.id,
                    known,
                    (entries) => {
                        for (const [key, entry] of entries) noted[key] = entry;
                    }
                );
                await pass(100);
                return listening;
            }

            beforeEach(() => {
                sheets.clear();
                asked.length = 0;
                noted = {};
                const answer = async (_: unknown, id: number) => {
                    asked.push(id);
                    return sheets.get(id) ?? { info: [] };
                };
                getVodInfo.mockImplementation(answer);
                getSeriesInfo.mockImplementation(answer);
                hidden = jest
                    .spyOn(document, 'hidden', 'get')
                    .mockReturnValue(false);
            });

            afterEach(() => hidden.mockRestore());

            it('a name that says French at once, then the sheets no PC read, the newest first, two at a time', async () => {
                keepPhoneCategories(localStorage, account.id, 'movies', {
                    hidden: [203],
                    shownByHand: [],
                });
                await filmsCome([
                    film(1, 1),
                    english(2, 2),
                    english(3, 1),
                    english(4, 5, { name: 'EN - Film 4 (MULTI) (FR)' }),
                    // Its French copy is listed; arrived long ago; a category
                    // he hides; read by a PC.
                    english(5, 1, { name: 'EN - Film 1' }),
                    english(6, 40),
                    english(7, 1, { category_id: '203' }),
                    english(8, 1),
                    // Read by a PC under another name.
                    english(9, 3),
                ]);
                const read = (n: string): HeardFrenchEntry => ({
                    f: false,
                    v: 'other',
                    n,
                    t: 1,
                });
                const listen = await ready({
                    'movie:8': read('EN - Film 8'),
                    'movie:9': read('EN - Film neuf'),
                });
                expect(noted).toEqual({
                    'movie:4': {
                        f: true,
                        v: 'unknown',
                        n: 'EN - Film 4 (MULTI) (FR)',
                        t: 0,
                    },
                });
                expect(asked).toEqual([]);

                sheets
                    .set(4, said('eng'))
                    .set(3, said('fre'))
                    .set(2, said('eng'));
                const listened = listen?.();
                await pass(LISTEN_PAUSE_MS - 1);
                expect(asked).toEqual([4, 3]);
                await pass(1);
                expect(asked).toEqual([4, 3, 2, 9]);
                await pass(LISTEN_PAUSE_MS);
                await listened;
                expect(asked).toHaveLength(4);
                expect(getVodInfo.mock.calls[0]).toEqual([
                    expect.objectContaining({ username: 'user' }),
                    4,
                    { suppressErrorLog: true },
                ]);
                // The sheet of one track in English takes the name's word back.
                expect(noted).toMatchObject({
                    'movie:2': { f: false, v: 'other', n: 'EN - Film 2' },
                    'movie:3': { f: true, v: 'french', n: 'EN - Film 3' },
                    'movie:4': { f: false, v: 'other' },
                    'movie:9': { f: false, v: 'unknown', n: 'EN - Film 9' },
                });
                expect(noted['movie:3'].t).toBeGreaterThanOrEqual(NOW);
            });

            it(`the series too, by their episodes; ${LISTEN_PER_DAY} titles a day at most; none with the box unticked`, async () => {
                const { owner } = page();
                void keepProviderLists(
                    owner,
                    store,
                    account.id,
                    credentialsOf(account),
                    'series',
                    [
                        {
                            series_id: 5,
                            name: 'EN - Série 5',
                            category_id: '201',
                            last_modified: daysAgo(0),
                        },
                    ]
                );
                await pass(100);
                await filmsCome(
                    Array.from({ length: LISTEN_PER_DAY }, (_, i) =>
                        english(i + 10, 1)
                    )
                );
                sheets.set(5, {
                    episodes: { 1: [{ info: said('fre').info }] },
                });
                await expect(
                    ready({}, { showFrenchContentOnly: () => false })
                ).resolves.toBeNull();

                const listened = (await ready())?.();
                await pass(LISTEN_PER_DAY * LISTEN_PAUSE_MS);
                await listened;
                expect(getSeriesInfo).toHaveBeenCalledTimes(1);
                expect(asked).toHaveLength(LISTEN_PER_DAY);
                expect(noted['series:5']).toMatchObject({ v: 'french' });
            });

            it('on Wi-Fi, the app on the screen, nothing playing: asked before each sheet', async () => {
                await filmsCome([1, 2, 3, 4, 5, 6].map((id) => english(id, 1)));
                const connection = { type: 'wifi' };
                Object.assign(navigator, { connection });
                const shown = (now: boolean) => {
                    hidden.mockReturnValue(!now);
                    document.dispatchEvent(new Event('visibilitychange'));
                };
                shown(false);
                const listened = (await ready())?.();
                await pass(60_000);
                expect(asked).toEqual([]);
                let film = () => undefined as void;
                playing = new Promise((resolve) => (film = resolve));
                shown(true);
                await pass(60_000);
                expect(asked).toEqual([]);
                // Behind again when the film ends.
                shown(false);
                film();
                await pass(60_000);
                expect(asked).toEqual([]);
                shown(true);
                await pass(100);
                expect(asked).toHaveLength(2);
                // The Wi-Fi left: the rest is for another day.
                connection.type = 'cellular';
                await pass(60_000);
                await listened;
                expect(asked).toHaveLength(2);
                expect(Object.keys(noted)).toHaveLength(2);
            });

            it(`a failure: one at a time, two minutes later; none after ${LISTEN_MAX_FAILURES} in a row`, async () => {
                await filmsCome(
                    Array.from({ length: 12 }, (_, i) => english(i + 1, 1))
                );
                getVodInfo.mockImplementation(
                    async (_: unknown, id: number) => {
                        asked.push(id);
                        throw new Error('EHOSTUNREACH');
                    }
                );
                const listened = (await ready())?.();
                await pass(LISTEN_AFTER_FAILURE_MS - 1);
                // The app's own server closes the provider after two silences
                // within two minutes.
                expect(LISTEN_AFTER_FAILURE_MS).toBeGreaterThan(120_000);
                expect(asked).toHaveLength(2);
                await pass(1);
                expect(asked).toHaveLength(3);
                await pass(10 * LISTEN_AFTER_FAILURE_MS);
                await listened;
                expect(asked).toHaveLength(LISTEN_MAX_FAILURES);
                expect(noted).toEqual({});
            });

            it('an account gone, or of another address, meanwhile: nothing is kept', async () => {
                await filmsCome(
                    Array.from({ length: 40 }, (_, i) => english(i + 1, 1))
                );
                const listened = (await ready())?.();
                await pass(0);
                account = { ...account, serverUrl: 'http://other.test' };
                await pass(40 * LISTEN_PAUSE_MS);
                await listened;
                expect(asked.length).toBeLessThan(15);
                expect(noted).toEqual({});
            });
        });

        it('a plain web page has none; a page with a PC asks its PC alone', async () => {
            await filmsCome([film(1, 2)]);
            delete app.AuroraPhone;
            await expect(page().home()).resolves.toBeNull();

            app.AuroraPhone = { tell: jest.fn() };
            (sourceConnection as jest.Mock).mockReturnValue({
                apiUrl: 'http://192.168.1.20:4334/api',
            });
            (isSourceBackendRequest as jest.Mock).mockReturnValue(true);
            const { http, get } = httpAnswering(of(DOCUMENT));
            const { owner } = page();
            Object.assign(owner.injector, {
                get: (token: unknown) => (token === HttpClient ? http : null),
            });
            await expect(phoneRecentlyAdded(owner, true)).resolves.toEqual(
                DOCUMENT.french
            );
            expect(get).toHaveBeenCalledWith(URL);
        });
    });
});
