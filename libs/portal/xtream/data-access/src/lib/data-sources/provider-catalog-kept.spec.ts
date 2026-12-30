import { HttpTestingController } from '@angular/common/http/testing';
import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XTREAM_OPEN_CATALOGS } from '@iptvnator/services';
import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import {
    keepPhoneSourcePin,
    phoneSourcePinsOf,
} from '@iptvnator/services/phone-source-pins';
import { prepareSourceConnection } from '@iptvnator/services/source-sync/connection';
import {
    keepPhoneCategories,
    readPhoneCategories,
} from '@iptvnator/services/xtream-phone-categories';
import {
    HEARD_FRENCH_PREFIX,
    parseHeardFrench,
    PHONE_LISTENED_PREFIX,
    PC_CATALOG_FRENCH,
    phoneListsHeldKey,
    writtenAt,
    type KeptHead,
    type Playlist,
    type XtreamUpdatePeriod,
} from '@iptvnator/shared/interfaces';
import {
    keepPhoneMovedPictures,
    PHONE_MOVED_PICTURES,
    phoneMovedPictures,
} from '@iptvnator/shared/interfaces/moved-picture-sites';
import { BehaviorSubject, first, firstValueFrom } from 'rxjs';
import {
    IndexedDbPwaCatalogStore,
    type PwaCatalogStore,
} from './pwa-catalog-cache';
import {
    ACCOUNT,
    copy,
    credentials,
    fakeIndexedDb,
    loadCatalogPage,
    openCatalog,
    settle,
    throwingIndexedDb,
    titles,
    type CatalogApiMock,
    type FakeIndexedDb,
} from './pwa-catalog.spec-helpers';
import { isShownByHand } from './french-only-rows';
import { markArrivalsDue, PHONE_ARRIVALS_DUE_KEY } from './provider-arrivals';
import { HELD_BACK_MS } from './provider-catalog-due';
import { PROVIDER_LISTS_DAY_MS, UNTOUCHED_MS } from './provider-catalog-kept';
import { type PwaXtreamDataSource } from './pwa-xtream-data-source';

/** The app's database (4.12), for a page whose app says it has one. */
const mockBase = {
    keepLists: jest.fn(),
    stopLists: jest.fn(),
    dbSetAppState: jest.fn(),
    dbDeletePlaylist: jest.fn(),
};
jest.mock('@iptvnator/services/phone-database', () => ({
    phoneDatabase: () => mockBase,
}));

// 3.39 — Hugo, 23 Dec 2026 at 02:26, on his phone: « quand je reviens
// j'ai direct l'écran de chargement » ; 02:54: « C'est vraiment tout le
// temps ». The phone app has no PC: each new page downloaded it all again.
describe('the provider’s own lists, kept by the phone app (provider-catalog-kept)', () => {
    let apiService: CatalogApiMock;
    let dataSource: PwaXtreamDataSource;
    let http: HttpTestingController;
    let fake: FakeIndexedDb;
    let account: Partial<Playlist> | undefined;

    function load(
        store: PwaCatalogStore,
        gate?: () => Promise<void>,
        frenchOnly?: WritableSignal<boolean>
    ): void {
        ({ dataSource, http } = loadCatalogPage({
            apiService,
            account: () => account,
            store,
            gate,
            frenchOnly,
        }));
    }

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
        localStorage.clear();
        // Searched today: only the test of 4.66 looks for these sites.
        keepPhoneMovedPictures(localStorage, ACCOUNT, {
            at: Date.now(),
            sites: {},
        });
        await prepareSourceConnection();
        apiService = { getStreams: jest.fn(), getCategories: jest.fn() };
        fake = fakeIndexedDb();
        load(new IndexedDbPwaCatalogStore(() => fake.factory));
        phone.AuroraPhone = { tell: jest.fn() };
        account = {
            _id: ACCOUNT,
            title: 'Synthetic',
            serverUrl: credentials.serverUrl,
            username: credentials.username,
            password: credentials.password,
        };
    });

    afterEach(async () => {
        jest.useRealTimers();
        delete phone.AuroraPhone;
        delete (navigator as { connection?: unknown }).connection;
        delete (globalThis as { fetch?: unknown }).fetch;
        await settle();
        http.verify();
        localStorage.clear();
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
        await expect(dataSource.hasCategories(ACCOUNT, 'movies')).resolves.toBe(
            true
        );
        await expect(dataSource.hasContent(ACCOUNT, 'movie')).resolves.toBe(
            true
        );
        await expect(dataSource.hasContent(ACCOUNT, 'series')).resolves.toBe(
            false
        );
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
            await dataSource.addFavorite({ id: 51, type: 'movie' }, ACCOUNT);
            expect(titles(await dataSource.getFavorites(ACCOUNT))).toEqual([
                'Film 1',
            ]);

            // As on the PC: found, unless « Sans ce que tu as caché ».
            const found = async (term: string, withoutHidden: boolean) =>
                titles(
                    await dataSource.searchContent(
                        ACCOUNT,
                        term,
                        ['movie'],
                        withoutHidden,
                        true
                    )
                ).sort();
            // Mistyped, by the nearest titles (idea 115): the same rule.
            for (const term of ['film', 'flim']) {
                await expect(found(term, false)).resolves.toEqual([
                    'Film 0',
                    'Film 1',
                ]);
                await expect(found(term, true)).resolves.toEqual(['Film 0']);
            }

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
            expect([listed, rows].map((all) => all.map(isShownByHand))).toEqual(
                [
                    [false, true],
                    [false, true],
                ]
            );

            // The box off, the dialog says nothing of them: they stay.
            await dialog.save(ACCOUNT, 'movies', { hide: [201], show: [] });
            expect(titles(await movies())).toEqual(['Film 1']);
        });

        it('a title his PCs heard in French is listed, under « Aussi en français » or in its own category, never beside its French copy (4.7); one no PC heard, the phone listens to (4.8)', async () => {
            const frenchOnly = signal(true);
            await onThePhone(
                [
                    film(0, { name: 'FR - Heat (1995)' }),
                    film(1, { name: 'NL - Heat (1995)', category_id: '3' }),
                    film(2, { name: 'EN - Dune (2021)', category_id: '2' }),
                    film(3, { name: 'EN - Alien (1979)' }),
                    film(4, {
                        name: 'EN - Shrek (2001)',
                        category_id: '2',
                        added: String(Math.floor(Date.now() / 1000)),
                    }),
                    film(5, { name: 'EN - New name', category_id: '2' }),
                    film(6, { name: 'DE - Das Boot', category_id: '203' }),
                ],
                [FILMS, ENGLISH, GERMAN, HORROR],
                frenchOnly
            );
            keepPhoneCategories(localStorage, ACCOUNT, 'movies', {
                hidden: [203],
                shownByHand: [],
            });
            expect(titles(await movies())).toEqual(['FR - Heat (1995)']);
            await expect(categories()).resolves.toEqual([FILMS]);

            // One of a category of another language he hid, alone: no empty
            // « Aussi en français ».
            keepPhoneCategories(localStorage, ACCOUNT, 'movies', {
                hidden: [2, 203],
                shownByHand: [],
            });
            localStorage.setItem(
                `${HEARD_FRENCH_PREFIX}${ACCOUNT}`,
                JSON.stringify({
                    'movie:52': {
                        f: true,
                        v: 'french',
                        n: 'EN - Dune (2021)',
                        t: 1,
                    },
                })
            );
            expect(titles(await movies())).toEqual(['FR - Heat (1995)']);
            await expect(categories()).resolves.toEqual([FILMS]);
            keepPhoneCategories(localStorage, ACCOUNT, 'movies', {
                hidden: [203],
                shownByHand: [],
            });

            // As the day's reading of his backup keeps them (`phone-heard`).
            const heard: Record<string, object> = {};
            for (const [id, n] of [
                [51, 'NL - Heat (1995)'],
                [52, 'EN - Dune (2021)'],
                [53, 'EN - Alien (1979)'],
                [55, 'EN - Old name'],
                [56, 'DE - Das Boot'],
            ])
                heard[`movie:${id}`] = { f: true, v: 'french', n, t: 1 };
            localStorage.setItem(
                `${HEARD_FRENCH_PREFIX}${ACCOUNT}`,
                JSON.stringify(heard)
            );
            const rows = await movies();
            expect(
                rows.map((row) => [
                    titles([row])[0],
                    (row as { category_id?: unknown }).category_id,
                ])
            ).toEqual([
                ['FR - Heat (1995)', '201'],
                ['EN - Dune (2021)', 2_000_000_001],
                ['EN - Alien (1979)', '201'],
            ]);
            // The screens' own pass leaves them.
            expect(rows.map(isShownByHand)).toEqual([false, true, true]);
            const [first, ...others] = await categories();
            expect(first).toEqual({
                category_id: '2000000001',
                category_name: 'Aussi en français',
                parent_id: 0,
            });
            expect(others).toEqual([FILMS]);

            // 4.8: the one just arrived, that no PC heard.
            const getVodInfo = jest.fn().mockResolvedValue({
                info: { audio: { index: 1, tags: { language: 'fre' } } },
            });
            Object.assign(apiService, { getVodInfo });
            const noted = jest.fn();
            const listen = await dataSource.listenToNewTitles(
                ACCOUNT,
                parseHeardFrench(JSON.stringify(heard)),
                noted
            );
            await listen?.();
            expect(getVodInfo.mock.calls.map((call) => call[1])).toEqual([54]);
            expect(noted.mock.calls).toEqual([
                [
                    [
                        [
                            'movie:54',
                            expect.objectContaining({
                                v: 'french',
                                n: 'EN - Shrek (2001)',
                            }),
                        ],
                    ],
                ],
            ]);

            // Its French copy hidden with its category: back at once.
            keepPhoneCategories(localStorage, ACCOUNT, 'movies', {
                hidden: [201, 203],
                shownByHand: [],
            });
            expect(titles(await movies())).toEqual([
                'NL - Heat (1995)',
                'EN - Dune (2021)',
            ]);

            // Unticked: every title in its own category, as on the PC.
            frenchOnly.set(false);
            const all = await movies();
            expect(titles(all)).toHaveLength(4);
            expect(JSON.stringify(all)).not.toContain('2000000001');
            await expect(categories()).resolves.toEqual([ENGLISH, GERMAN]);
            expect(apiService.getStreams).not.toHaveBeenCalled();
        });

        it('the dialog has nothing to list for lists never opened here, those of another address, or a plain web page', async () => {
            await onThePhone([film(0)], [FILMS]);
            const dialog = await dataSource.pcCategoryLists();
            await expect(dialog.read(ACCOUNT, 'series')).resolves.toBeNull();
            account = { ...account, serverUrl: 'http://other.example' };
            await expect(dialog.read(ACCOUNT, 'movies')).resolves.toBeNull();

            // The account's own lists, which only the phone app lists.
            account = { ...account, serverUrl: credentials.serverUrl };
            await expect(dialog.read(ACCOUNT, 'movies')).resolves.toHaveLength(
                1
            );
            delete phone.AuroraPhone;
            await expect(dialog.read(ACCOUNT, 'movies')).resolves.toBeNull();
            await expect(
                dialog.save(ACCOUNT, 'movies', { hide: [201], show: [] })
            ).resolves.toBe(false);
            expect(
                readPhoneCategories(localStorage, ACCOUNT, 'movies').hidden
            ).toEqual([]);
        });
    });

    it('a day later: shown at once, asked again behind once no finger touches and nothing plays, then read by the open screens', async () => {
        jest.useFakeTimers();
        const day = await keptADayAgo(2_500);
        // As the app's: it answers at once when nothing plays.
        const film = new BehaviorSubject(false);
        const closed = () => firstValueFrom(film.pipe(first((on) => !on)));
        newPage(async () => void (await closed()));
        const mine = openCatalog(ACCOUNT);
        TestBed.inject(XTREAM_OPEN_CATALOGS).add(mine);
        // Fewer, yet not « much shorter » (`refuseShorter`).
        providerGives(films(2_000));

        expect(await timed(movies())).toHaveLength(2_500);
        // A film launched at once, then watched without a finger.
        film.next(true);
        await pass(UNTOUCHED_MS * 3);
        expect(apiService.getCategories).not.toHaveBeenCalled();

        // Closed: his finger is back on the page.
        film.next(false);
        await pass(UNTOUCHED_MS - 100);
        document.dispatchEvent(new Event('pointerdown'));
        await pass(UNTOUCHED_MS - 100);
        expect(apiService.getCategories).not.toHaveBeenCalled();

        // Another film while they come: the screens wait again.
        apiService.getStreams.mockImplementation(async () => {
            film.next(true);
            return films(2_000);
        });
        await pass(300);
        expect(apiService.getStreams).toHaveBeenCalledTimes(1);
        expect(mine.reloadCategories).not.toHaveBeenCalled();
        film.next(false);
        await pass(100);
        expect(mine.reloadCategories).toHaveBeenCalledTimes(1);
        expect(mine.reloadCachedContent).toHaveBeenCalledTimes(1);
        expect(await timed(movies())).toHaveLength(2_000);
        // The parts no list uses any more left the phone.
        expect(parts().sort()).toEqual(['', ':0', ':1']);
        expect(fake.records.get(HEAD)).toMatchObject({ parts: 2 });
        expect(
            (fake.records.get(HEAD) as { savedAt: number }).savedAt
        ).toBeGreaterThan(day);

        // Of today now: the app back on the screen asks nothing.
        document.dispatchEvent(new Event('visibilitychange'));
        await pass(UNTOUCHED_MS * 2);
        expect(apiService.getStreams).toHaveBeenCalledTimes(1);

        // C729 (Hugo, 28 Dec 2026 at 15:11: « si pas de changement pas de
        // maj »): the same lists the day after, only their day is written.
        const aDayAfter = async (
            ...given: Parameters<typeof providerGives>
        ) => {
            const { savedAt } = fake.records.get(HEAD) as { savedAt: number };
            const rowsOf = writtenAt(fake.records.get(HEAD) as KeptHead);
            // The page counts its day once written, some ms after `savedAt`.
            jest.setSystemTime(savedAt + PROVIDER_LISTS_DAY_MS + 1_000);
            const first = fake.records.get(`${HEAD}:0`);
            providerGives(...given);
            mine.reloadCategories.mockClear();
            document.dispatchEvent(new Event('visibilitychange'));
            await pass(UNTOUCHED_MS * 2);
            expect(apiService.getStreams).toHaveBeenCalledTimes(1);
            expect(
                (fake.records.get(HEAD) as { savedAt: number }).savedAt
            ).toBeGreaterThan(savedAt);
            const written = fake.records.get(`${HEAD}:0`) !== first;
            // What the app's database goes by (4.12): their rows, not the day.
            expect(
                writtenAt(fake.records.get(HEAD) as KeptHead) !== rowsOf
            ).toBe(written);
            return {
                written,
                shown: mine.reloadCategories.mock.calls.length,
            };
        };
        const nothing = { written: false, shown: 0 };
        const taken = { written: true, shown: 1 };
        expect(await aDayAfter(films(2_000))).toEqual(nothing);
        // One value of the last film, one film gone, a category renamed.
        const rated = [...films(1_999), { ...films(2_000).pop(), rating: 8 }];
        expect(await aDayAfter(rated)).toEqual(taken);
        expect(await aDayAfter(rated)).toEqual(nothing);
        expect(await aDayAfter(films(1_999))).toEqual(taken);
        const renamed = [{ ...FILMS, category_name: 'Cinéma' }];
        expect(await aDayAfter(films(1_999), renamed)).toEqual(taken);
        expect(await aDayAfter(films(1_999), renamed)).toEqual(nothing);

        // The next day's are new, but a film started while they came keeps
        // them from his screen: « Rafraîchir », pressed under it, finds the
        // same ones and shows them at once; the film's end, not once more.
        jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS);
        providerGives(films(2_000), renamed);
        apiService.getStreams.mockImplementation(async () => {
            film.next(true);
            return films(2_000);
        });
        mine.reloadCategories.mockClear();
        document.dispatchEvent(new Event('visibilitychange'));
        await pass(UNTOUCHED_MS * 2);
        expect(apiService.getStreams).toHaveBeenCalledTimes(1);
        expect(mine.reloadCategories).not.toHaveBeenCalled();
        const pressed = dataSource.prepareKeptLists(ACCOUNT, ['movie']);
        await pass(300);
        expect(await pressed).toEqual({ whole: true, movies: 0, series: 0 });
        expect(mine.reloadCategories).toHaveBeenCalledTimes(1);
        film.next(false);
        await pass(100);
        expect(mine.reloadCategories).toHaveBeenCalledTimes(1);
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

    it('on mobile data they wait for the Wi-Fi, however long', async () => {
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
        jest.setSystemTime(Date.now() + 30 * PROVIDER_LISTS_DAY_MS);
        await back();
        expect(apiService.getStreams).toHaveBeenCalledTimes(1);
        network.type = 'wifi';
        await back();
        expect(apiService.getStreams).toHaveBeenCalledTimes(2);
    });

    // 4.43 — « Recherche des nouveautés », the PC's setting, in the phone app
    // (Hugo, 23 Dec 2026 at 23:30: « je valide »).
    describe('as often as he chose, the app left open (4.43)', () => {
        const HOUR_MS = 60 * 60 * 1000;
        /** No finger, then the lists come. */
        const COME_MS = UNTOUCHED_MS * 2;
        const asked = () => apiService.getCategories.mock.calls.length;
        const back = () =>
            document.dispatchEvent(new Event('visibilitychange'));
        const calm = (on: boolean) => {
            phone.AuroraPhone = { tell: jest.fn(), calm: on };
            window.dispatchEvent(
                new CustomEvent('aurora:app', { detail: { order: 'calm' } })
            );
        };

        /** Its films just come, and nothing asked since. */
        async function leftOpen(chosen: XtreamUpdatePeriod) {
            jest.useFakeTimers();
            const period = signal(chosen);
            ({ dataSource, http } = loadCatalogPage({
                apiService,
                account: () => account,
                store: new IndexedDbPwaCatalogStore(() => fake.factory),
                period,
            }));
            providerGives(films(2));
            await timed(movies());
            providerGives(films(3));
            return period;
        }

        it.each([
            ['1h', 1],
            ['6h', 6],
            ['12h', 12],
            ['24h', 24],
        ] as const)(
            '%s: asked again by itself then, and not before; and so on',
            async (chosen, hours) => {
                await leftOpen(chosen);
                await pass(hours * HOUR_MS - 1_000);
                expect(asked()).toBe(0);
                await pass(1_000 + COME_MS);
                expect(asked()).toBe(1);
                expect(await timed(movies())).toHaveLength(3);
                await pass(hours * HOUR_MS + COME_MS);
                expect(asked()).toBe(2);
            }
        );

        it('a shorter choice counts at once; anything unknown is the day', async () => {
            const period = await leftOpen('24h');
            await pass(2 * HOUR_MS);
            period.set('6h');
            await pass(COME_MS);
            expect(asked()).toBe(0);
            period.set('1h');
            await pass(COME_MS);
            expect(asked()).toBe(1);

            period.set('5min' as XtreamUpdatePeriod);
            await pass(23 * HOUR_MS);
            expect(asked()).toBe(1);
        });

        it('a provider that fails is asked once each time, never in a loop; at once when the app comes back', async () => {
            await leftOpen('1h');
            apiService.getCategories.mockRejectedValue(new Error('Down'));
            await pass(HOUR_MS + COME_MS);
            expect(asked()).toBe(1);
            await pass(HOUR_MS - COME_MS);
            expect(asked()).toBe(1);
            await pass(2 * COME_MS);
            expect(asked()).toBe(2);
            back();
            await pass(COME_MS);
            expect(asked()).toBe(3);
        });

        it('never on a phone hot or short of battery (C641), even grown so at the last moment; asked once it is over', async () => {
            await leftOpen('1h');
            calm(true);
            await pass(3 * HOUR_MS);
            back();
            await pass(COME_MS);
            expect(asked()).toBe(0);
            expect(await timed(movies())).toHaveLength(2);

            // Behind another app, it waits for the way back.
            const hidden = jest
                .spyOn(document, 'hidden', 'get')
                .mockReturnValue(true);
            calm(false);
            await pass(COME_MS);
            expect(asked()).toBe(0);
            calm(true);
            await pass(100);
            hidden.mockRestore();
            calm(false);
            // Hot again before his finger had left the page.
            await pass(UNTOUCHED_MS - 1_000);
            calm(true);
            await pass(COME_MS);
            expect(asked()).toBe(0);
            calm(false);
            await pass(COME_MS);
            expect(asked()).toBe(1);
        });

        it('hidden when their time comes: on the way back', async () => {
            await leftOpen('1h');
            const hidden = jest
                .spyOn(document, 'hidden', 'get')
                .mockReturnValue(true);
            await pass(5 * HOUR_MS);
            expect(asked()).toBe(0);
            hidden.mockRestore();
            back();
            await pass(COME_MS);
            expect(asked()).toBe(1);
        });

        it('without the Wi-Fi when their time comes: within the half hour of its return', async () => {
            await leftOpen('1h');
            const network = { type: 'cellular' };
            Object.defineProperty(navigator, 'connection', {
                configurable: true,
                value: network,
            });
            await pass(3 * HOUR_MS);
            expect(asked()).toBe(0);
            network.type = 'wifi';
            await pass(HELD_BACK_MS + COME_MS);
            expect(asked()).toBe(1);
        });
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

    it('a deleted account takes its lists, his categories, the copies he pinned and what was heard in it, and only its own', async () => {
        await kept(1_500);
        fake.records.set('provider:another-account:movie', { parts: 1 });
        // Its lists not looked at yet, for what he waits for (4.47).
        markArrivalsDue('another-account', 'movie');
        const due = () =>
            Object.keys(
                JSON.parse(localStorage.getItem(PHONE_ARRIVALS_DUE_KEY) ?? '{}')
            );
        expect(due()).toEqual([ACCOUNT, 'another-account']);
        const choices = { hidden: [203], shownByHand: [2] };
        const heardIn = (id: string) => [
            `${HEARD_FRENCH_PREFIX}${id}`,
            `${PHONE_LISTENED_PREFIX}${id}`,
        ];
        const heardLeft = (id: string) =>
            heardIn(id).map((name) => localStorage.getItem(name));
        for (const id of [ACCOUNT, 'another-account']) {
            for (const name of heardIn(id)) localStorage.setItem(name, '{}');
            keepPhoneMovedPictures(localStorage, id, { at: 1, sites: {} });
            keepPhoneCategories(localStorage, id, 'movies', choices);
            const matchKey = `title:${id}`;
            keepPhoneSourcePin(
                localStorage,
                {
                    matchKey,
                    playlistId: id,
                    contentId: 7,
                    portalType: 'xtream',
                },
                [matchKey],
                []
            );
        }
        await dataSource.deletePlaylist(ACCOUNT);
        expect([...fake.records.keys()]).toEqual([
            'provider:another-account:movie',
        ]);
        const left = (id: string) =>
            readPhoneCategories(localStorage, id, 'movies');
        expect(left(ACCOUNT)).toEqual({ hidden: [], shownByHand: [] });
        expect(left('another-account')).toEqual(choices);
        expect(phoneSourcePinsOf(localStorage, ACCOUNT)).toBeNull();
        expect(phoneSourcePinsOf(localStorage, 'another-account')).toHaveLength(
            1
        );
        expect(heardLeft(ACCOUNT)).toEqual([null, null]);
        expect(heardLeft('another-account')).toEqual(['{}', '{}']);
        expect(due()).toEqual(['another-account']);
        expect(Object.keys(phoneMovedPictures(localStorage))).toEqual([
            'another-account',
        ]);
    });

    // 4.66 — at Hugo's, 7 332 channels keep their letters on the phone: the
    // site of their logos moved (idea 55, `moved-pictures.spec` on the PC).
    it('the picture sites that moved are looked for behind them, once a day, never under a film nor on mobile data (4.66)', async () => {
        const OLD = 'http://old.invalid';
        const NEW = 'http://new.invalid:8080';
        const answering = new Set([NEW]);
        const asked = jest.fn(async (address: string) => {
            if (!answering.has(new URL(address).origin))
                throw new TypeError('Failed to fetch');
        });
        (globalThis as { fetch?: unknown }).fetch = asked;
        // jsdom loads no picture. Only the new site holds these; and a
        // question never goes by `src`, which the page sends elsewhere.
        const picture = jest
            .spyOn(HTMLImageElement.prototype, 'setAttributeNode')
            .mockImplementation(function (this: HTMLImageElement, { value }) {
                const held =
                    value.startsWith(NEW) && !value.includes('no-such');
                setTimeout(() =>
                    this.dispatchEvent(new Event(held ? 'load' : 'error'))
                );
                return null;
            });
        const from = (site: string) =>
            films(60).map((row, index) => {
                const address = `${site}/l/${index}.png`;
                return { ...row, stream_icon: address, cover: address };
            });
        localStorage.removeItem(PHONE_MOVED_PICTURES);
        const other = { at: 1, sites: {} };
        keepPhoneMovedPictures(localStorage, 'another-account', other);
        const found = () => phoneMovedPictures(localStorage)[ACCOUNT];

        jest.useFakeTimers();
        const film = new BehaviorSubject(true);
        newPage(
            async () =>
                void (await firstValueFrom(film.pipe(first((on) => !on))))
        );
        const comes = async (
            type: 'live' | 'movie' | 'series',
            site: string
        ) => {
            providerGives(from(site));
            await timed(dataSource.getContent(ACCOUNT, credentials, type));
        };
        await comes('live', NEW);
        await comes('movie', OLD);
        await pass(UNTOUCHED_MS * 3);
        expect(asked).not.toHaveBeenCalled();
        film.next(false);
        await pass(UNTOUCHED_MS * 3);
        // The series are not here: searched again as soon as they come.
        expect(found()).toEqual({ at: 0, sites: { [OLD]: NEW } });
        await comes('series', OLD);
        await pass(UNTOUCHED_MS * 3);
        expect(found()).toEqual({
            at: expect.any(Number),
            sites: { [OLD]: NEW },
        });
        expect(found().at).toBeGreaterThan(0);

        const askedWhenOpened = async () => {
            asked.mockClear();
            newPage();
            await timed(movies());
            await pass(UNTOUCHED_MS * 3);
            return asked.mock.calls.length > 0;
        };
        expect(await askedWhenOpened()).toBe(false);
        jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS);
        const network = { type: 'cellular' };
        Object.defineProperty(navigator, 'connection', {
            configurable: true,
            value: network,
        });
        expect(await askedWhenOpened()).toBe(false);

        // Nothing answers: that proves nothing, and is no search.
        network.type = 'wifi';
        answering.clear();
        const { at } = found();
        expect(await askedWhenOpened()).toBe(true);
        expect(found()).toEqual({ at, sites: { [OLD]: NEW } });

        // The old site is back: its pictures are its own again.
        answering.add(NEW).add(OLD);
        expect(await askedWhenOpened()).toBe(true);
        expect(found().sites).toEqual({});
        expect(found().at).toBeGreaterThan(at);
        expect(phoneMovedPictures(localStorage)['another-account']).toEqual(
            other
        );
        picture.mockRestore();
    });

    it('the app’s database takes them behind: nothing plays nor touches, a film stops it, new ones follow, an account that leaves goes with them (4.12)', async () => {
        const told: string[] = [];
        for (const [name, said] of Object.entries(mockBase))
            said.mockReset().mockImplementation(async (...of: unknown[]) => {
                told.push(
                    [name, ...of.map((one) => JSON.stringify(one))].join(' ')
                );
            });
        const { keepLists, stopLists } = mockBase;
        let end: (kept: string) => void = () => undefined;
        const writing = () => new Promise((resolve) => (end = resolve));
        keepLists.mockReset().mockImplementation(writing);
        stopLists.mockImplementation(async () => end('stopped'));
        jest.useFakeTimers();
        const film = new BehaviorSubject(false);
        const gate = async () =>
            void (await firstValueFrom(film.pipe(first((on) => !on))));

        // An app without one, as all are today.
        await keptADayAgo(2);
        await pass(UNTOUCHED_MS * 2);
        expect(keepLists).not.toHaveBeenCalled();

        fake = fakeIndexedDb();
        newPage(gate);
        phone.AuroraPhone = { tell: jest.fn(), base: true };
        providerGives(films(2));
        await timed(movies());
        await pass(UNTOUCHED_MS - 200);
        expect(keepLists).not.toHaveBeenCalled();
        await pass(200);
        expect(keepLists.mock.calls).toEqual([
            [
                {
                    playlistId: ACCOUNT,
                    type: 'movie',
                    source: `${credentials.serverUrl} ${credentials.username}`,
                },
            ],
        ]);
        await pass(20_000);
        expect(stopLists).not.toHaveBeenCalled();

        // A film: it stops, and waits for its end.
        film.next(true);
        await pass(3_000);
        expect(stopLists).toHaveBeenCalledTimes(1);
        await pass(UNTOUCHED_MS * 3);
        expect(keepLists).toHaveBeenCalledTimes(1);
        film.next(false);
        await pass(UNTOUCHED_MS * 2 + 100);
        expect(keepLists).toHaveBeenCalledTimes(2);

        // Others the day after, while those are still being written.
        providerGives(films(3));
        jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS);
        document.dispatchEvent(new Event('visibilitychange'));
        await pass(UNTOUCHED_MS * 2);
        expect(fake.records.get(HEAD)).toMatchObject({ rows: 3 });
        expect(keepLists).toHaveBeenCalledTimes(2);
        end('gone');
        await pass(UNTOUCHED_MS * 2);
        expect(keepLists).toHaveBeenCalledTimes(3);
        end('written');
        await pass(UNTOUCHED_MS * 2);
        expect(keepLists).toHaveBeenCalledTimes(3);

        // What is written stops first; then no list of his is believed whole.
        told.length = 0;
        stopLists.mockImplementation(async () => void told.push('stopLists'));
        await timed(dataSource.deletePlaylist(ACCOUNT));
        const forgotten = (['live', 'movie', 'series'] as const).map(
            (type) => `dbSetAppState "${phoneListsHeldKey(ACCOUNT, type)}" ""`
        );
        expect(told).toEqual([
            'stopLists',
            ...forgotten,
            `dbDeletePlaylist "${ACCOUNT}"`,
        ]);
    });

    // 4.25 — idea 126 (Hugo, 22 Dec 2026) without a PC. The rule's own cases:
    // `xtream-catalog-sync-replaced-scenario`, played by the PC.
    it('a title under another number keeps his favourite, his history and where he stopped, once the new lists are written; never a guess (4.25)', async () => {
        const named = (id: number, name: string) => ({
            stream_id: id,
            series_id: id,
            name,
            category_id: '201',
        });
        const before = {
            movie: [
                named(50, 'Heat (1995)'),
                named(51, 'Ran (1985)'),
                named(52, 'Dune (2021)'),
                named(53, 'Fargo'),
                named(54, 'Jaws (1975)'),
                named(55, 'Jaws (1975)'),
                named(56, 'Alien (1979)'),
                named(57, 'Solaris (1972)'),
                named(58, 'Solaris (1972)'),
                named(59, 'Tenet (2020)'),
            ],
            live: [named(7, 'Arte HD'), named(8, 'Mezzo')],
            series: [named(9, 'Dark')],
        };
        const after: typeof before = {
            movie: [
                // Each has the other's number.
                named(51, 'Heat (1995)'),
                named(50, 'Ran (1985)'),
                // Two bear its name; it names no year.
                named(60, 'Dune (2021)'),
                named(61, 'Dune (2021)'),
                named(63, 'Fargo'),
                // The one he chose is only labelled anew.
                named(54, 'Jaws (1975) 4K'),
                named(55, 'Jaws (1975)'),
                named(66, 'Alien (1979)'),
                named(58, 'Solaris (1972)'),
                named(69, 'Tenet (2020)'),
            ],
            live: [named(17, 'Arte HD'), named(7, 'Mezzo')],
            series: [named(19, 'Dark')],
        };
        const gives = (lists: typeof before) => {
            providerGives([]);
            apiService.getStreams.mockImplementation(
                async (_: unknown, type: keyof typeof before) => lists[type]
            );
        };
        const everyList = async () => {
            for (const type of ['movie', 'live', 'series'] as const)
                await timed(dataSource.getContent(ACCOUNT, credentials, type));
        };
        const stored = (key: string) =>
            JSON.parse(localStorage.getItem(key) ?? '{}');
        const favorites = (): string[] => stored('xtream-favorites')[ACCOUNT];
        const stopped = (
            contentXtreamId: number,
            positionSeconds: number,
            seriesXtreamId?: number
        ) =>
            timed(
                dataSource.savePlaybackPosition(ACCOUNT, {
                    contentXtreamId,
                    contentType: seriesXtreamId ? 'episode' : 'vod',
                    seriesXtreamId,
                    positionSeconds,
                })
            );

        jest.useFakeTimers();
        const phoneIs = { failWrites: false };
        fake = fakeIndexedDb(phoneIs);
        gives(before);
        await everyList();
        for (const id of [50, 51, 52, 53, 54, 56, 59])
            await timed(dataSource.addFavorite({ id, type: 'movie' }, ACCOUNT));
        await timed(dataSource.addFavorite({ id: 7, type: 'live' }, ACCOUNT));
        await timed(dataSource.addFavorite({ id: 9, type: 'series' }, ACCOUNT));
        await timed(
            dataSource.addRecentItem({ id: 50, type: 'movie' }, ACCOUNT)
        );
        await timed(dataSource.addRecentItem({ id: 7, type: 'live' }, ACCOUNT));
        await stopped(50, 100);
        // Both copies begun; no photo names them.
        await stopped(57, 10);
        await stopped(58, 20);
        await stopped(900, 30, 9);
        // A photo older than the list.
        const photos = stored('xtream-collection-items');
        photos[ACCOUNT]['movie:56'].title = 'Alien (1979) SD';
        // His was another film already: it never follows what took its number.
        Object.assign(photos[ACCOUNT]['movie:59'], {
            title: 'Old (2020)',
            catalog_status: 'missing',
            catalog_missing_reason: 'identity_conflict',
        });
        localStorage.setItem('xtream-collection-items', JSON.stringify(photos));
        localStorage.setItem(
            'xtream-favorites',
            JSON.stringify({
                ...stored('xtream-favorites'),
                'another-account': ['movie:50'],
            })
        );
        const his = favorites();
        expect(his).toHaveLength(9);

        // No room for the new lists: the old ones stay, and so do his numbers.
        jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS);
        phoneIs.failWrites = true;
        newPage();
        const told: unknown[] = [];
        const tell = () =>
            told.push(
                dataSource.contentCache
                    .get(`${ACCOUNT}-movie-content`)
                    ?.find((row) => row.xtream_id === 51)?.title
            );
        window.addEventListener('iptvnator-favorites-changed', tell);
        const seen = jest.fn();
        const unheard = observeActivityChanges(seen);
        gives(after);
        await everyList();
        await pass(UNTOUCHED_MS * 6);
        expect(apiService.getStreams).toHaveBeenCalledTimes(3);
        expect(favorites()).toEqual(his);

        // A film begun while they come: its place is still told to its old
        // number, so nothing moves before its end.
        phoneIs.failWrites = false;
        const film = new BehaviorSubject(false);
        newPage(
            async () =>
                void (await firstValueFrom(film.pipe(first((on) => !on))))
        );
        gives(after);
        apiService.getStreams.mockImplementationOnce(async () => {
            film.next(true);
            return after.movie;
        });
        await everyList();
        await pass(UNTOUCHED_MS * 6);
        expect(apiService.getStreams).toHaveBeenCalledTimes(1);
        expect(favorites()).toEqual(his);
        await stopped(50, 140);
        expect(told).toEqual([]);

        film.next(false);
        await pass(UNTOUCHED_MS * 6);
        const now: Record<string, string> = {
            'movie:50': 'movie:51',
            'movie:51': 'movie:50',
            'movie:56': 'movie:66',
            'live:7': 'live:17',
            'series:9': 'series:19',
        };
        // Each keeps its place in his list.
        expect(favorites()).toEqual(his.map((key) => now[key] ?? key));
        expect(stored('xtream-favorites')['another-account']).toEqual([
            'movie:50',
        ]);
        // Once a list, when the session already holds the new one.
        expect(told).toEqual(Array(3).fill('Heat (1995)'));
        expect(seen).toHaveBeenCalledTimes(3);
        window.removeEventListener('iptvnator-favorites-changed', tell);
        unheard();

        const starred = await timed(dataSource.getFavorites(ACCOUNT));
        expect(
            starred
                .map((row) =>
                    [row.xtream_id, row.title, row.catalog_status].join(' ')
                )
                .sort()
        ).toEqual([
            '17 Arte HD present',
            '19 Dark present',
            '50 Ran (1985) present',
            '51 Heat (1995) present',
            '52 Dune (2021) missing',
            '53 Fargo missing',
            '54 Jaws (1975) 4K present',
            '59 Old (2020) missing',
            '66 Alien (1979) present',
        ]);
        const watched = await timed(dataSource.getRecentItems(ACCOUNT));
        expect(
            watched.map((row) => `${row.xtream_id} ${row.title}`).sort()
        ).toEqual(['17 Arte HD', '51 Heat (1995)']);
        const places = await timed(dataSource.getAllPlaybackPositions(ACCOUNT));
        expect(
            places
                .map((place) =>
                    [
                        place.contentType,
                        place.contentXtreamId,
                        place.seriesXtreamId ?? 'film',
                        place.positionSeconds,
                    ].join(' ')
                )
                .sort()
        ).toEqual(['episode 900 19 30', 'vod 51 film 140', 'vod 58 film 20']);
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
