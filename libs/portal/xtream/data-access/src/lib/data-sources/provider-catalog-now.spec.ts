import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    readXtreamNewTitlesList,
    XTREAM_NEW_TITLES_LIST_KEY,
    XTREAM_OPEN_CATALOGS,
    XTREAM_USER_DATA_KEYS,
} from '@iptvnator/services';
import { prepareSourceConnection } from '@iptvnator/services/source-sync/connection';
import { keepPhoneCategories } from '@iptvnator/services/xtream-phone-categories';
import {
    keptListsKey,
    writtenAt,
    type KeptHead,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import { keepPhoneMovedPictures } from '@iptvnator/shared/interfaces/moved-picture-sites';
import { xtreamDetailsAnswerKey } from '../stores/xtream-details-request-guard';
import { XtreamKeptSheets } from '../stores/xtream-kept-sheets';
import type { PhoneArrivalsCheck } from './phone-arrivals.token';
import { PHONE_ARRIVALS_DUE_KEY } from './provider-arrivals';
import { PROVIDER_LISTS_DAY_MS, UNTOUCHED_MS } from './provider-catalog-kept';
import { updateListsByNight } from './provider-night';
import { IndexedDbPwaCatalogStore } from './pwa-catalog-cache';
import {
    ACCOUNT,
    credentials,
    fakeIndexedDb,
    loadCatalogPage,
    openCatalog,
    settle,
    titles,
    type FakeIndexedDb,
} from './pwa-catalog.spec-helpers';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';

/**
 * « Préparer » in the phone app, without the PC (4.15), through the data source
 * the screens read; and, from the same lists, « Reprendre depuis un autre
 * compte » (4.69). Synthetic data only.
 */

const TYPES = ['live', 'movie', 'series'] as const;
type Type = (typeof TYPES)[number];

const FILMS = { category_id: '201', category_name: 'Films', parent_id: 0 };
const ENGLISH = {
    category_id: '2',
    category_name: '|AS| ENGLISH',
    parent_id: 0,
};

const row = (type: Type, id: number, more: object = {}) => ({
    [type === 'series' ? 'series_id' : 'stream_id']: id,
    name: `${type} ${id}`,
    category_id: '201',
    ...more,
});
const rows = (type: Type, ...ids: number[]) => ids.map((id) => row(type, id));

describe('« Préparer » in the phone app (provider-catalog-now)', () => {
    const phone = globalThis as { AuroraPhone?: unknown };
    /** What the provider answers; an error: it fails. */
    let given: Record<Type, readonly object[] | Error>;
    let apiService: { getStreams: jest.Mock; getCategories: jest.Mock };
    let fake: FakeIndexedDb;
    let frenchOnly: WritableSignal<boolean>;
    let account: Partial<Playlist>;
    let dataSource: PwaXtreamDataSource;

    /** The app opened again on the same phone. */
    function newPage(
        gate?: () => Promise<void>,
        arrivals?: PhoneArrivalsCheck
    ): void {
        apiService.getStreams.mockClear();
        ({ dataSource } = loadCatalogPage({
            apiService,
            account: () => account,
            store: new IndexedDbPwaCatalogStore(() => fake.factory),
            gate,
            frenchOnly,
            arrivals,
        }));
    }

    const list = (type: Type) =>
        dataSource.getContent(ACCOUNT, credentials, type);
    const prepare = (types: readonly Type[] = TYPES) =>
        dataSource.prepareKeptLists(ACCOUNT, types);
    /** The lists asked of the provider since the page opened. */
    const asked = () =>
        apiService.getStreams.mock.calls.map(([, type]) => type as Type);

    beforeEach(async () => {
        localStorage.clear();
        // Searched today: `provider-catalog-kept.spec` looks for these (4.66).
        keepPhoneMovedPictures(localStorage, ACCOUNT, {
            at: Date.now(),
            sites: {},
        });
        await prepareSourceConnection();
        phone.AuroraPhone = { tell: jest.fn() };
        account = {
            _id: ACCOUNT,
            title: 'Synthetic',
            serverUrl: credentials.serverUrl,
            username: credentials.username,
            password: credentials.password,
        };
        given = {
            live: rows('live', 1),
            movie: rows('movie', 1, 2),
            series: rows('series', 1),
        };
        apiService = {
            getStreams: jest.fn(async (_, type: Type) => {
                const answer = given[type];
                if (answer instanceof Error) throw answer;
                return answer;
            }),
            getCategories: jest.fn(async () => [FILMS, ENGLISH]),
        };
        frenchOnly = signal(true);
        fake = fakeIndexedDb();
        newPage();
    });

    afterEach(() => {
        jest.useRealTimers();
        delete phone.AuroraPhone;
        delete (navigator as { connection?: unknown }).connection;
    });

    /** His three lists, on the phone since a first opening. */
    async function keepAll(): Promise<void> {
        for (const type of TYPES) await list(type);
        await settle();
    }

    it('asks the three at once, on any network; says what is new as his screens list it, each title once, never a channel', async () => {
        await keepAll();
        given = {
            live: rows('live', 1, 2, 3),
            movie: [
                ...rows('movie', 1, 2, 3),
                // The same film, filed twice; and one the box leaves out.
                row('movie', 3, { category_id: '202' }),
                row('movie', 4, { category_id: '2' }),
            ],
            series: rows('series', 1, 2, 3),
        };
        Object.defineProperty(navigator, 'connection', {
            configurable: true,
            value: { type: 'cellular' },
        });

        // From « Comptes », before any list was read; then with them read.
        newPage();
        expect(await prepare()).toEqual({ whole: true, movies: 1, series: 2 });
        expect(asked()).toEqual(TYPES);
        frenchOnly.set(false);
        given.movie = [
            ...(given.movie as readonly object[]),
            ...rows('movie', 5),
        ];
        expect(await list('movie')).toHaveLength(5);
        expect(await prepare()).toEqual({ whole: true, movies: 1, series: 0 });
        expect(await list('movie')).toHaveLength(6);

        // Kept: the next page shows them, the provider asked nothing.
        newPage();
        expect(await list('series')).toHaveLength(3);
        expect(await list('movie')).toHaveLength(6);
        expect(asked()).toEqual([]);
    });

    it('what is new is kept for « Nouveautés »: the newest first, as his box is now, until the next one that brings some; a title gone since leaves (4.68)', async () => {
        const newTitles = async () => {
            const held = async (type: 'movie' | 'series') =>
                (await dataSource.getNewTitles(ACCOUNT, type))?.rows.map(
                    ({ xtream_id }) => xtream_id
                );
            return {
                listed: readXtreamNewTitlesList(localStorage)?.accounts,
                films: await held('movie'),
                series: await held('series'),
            };
        };
        await keepAll();
        // A first catalog is not « new films ».
        expect(await newTitles()).toEqual({
            listed: undefined,
            films: [],
            series: [],
        });

        const older = row('movie', 3, { added: '1700000000' });
        const others = [
            ...rows('movie', 1, 2),
            row('movie', 4, { added: '1710000000' }),
            row('movie', 5, { added: '1720000000', category_id: '2' }),
        ];
        given.movie = [older, ...others];
        given.series = rows('series', 1, 2);
        await prepare();
        const both = {
            listed: [{ playlistId: ACCOUNT, movies: [4, 3], series: [2] }],
            films: [4, 3],
            series: [2],
        };
        expect(await newTitles()).toEqual(both);
        // From the phone too, for the next page.
        newPage();
        expect(await newTitles()).toEqual(both);
        frenchOnly.set(false);
        expect((await newTitles()).films).toEqual([5, 4, 3]);
        frenchOnly.set(true);

        given.movie = others;
        await prepare();
        expect(await newTitles()).toEqual({ ...both, films: [4] });

        given.movie = [...others, row('movie', 6)];
        await prepare();
        expect(await newTitles()).toMatchObject({
            listed: [{ playlistId: ACCOUNT, movies: [6], series: [] }],
            films: [6],
        });

        // Asked again a moment later, it is another update: nothing joins.
        await new Promise((done) => setTimeout(done, 5));
        given.series = rows('series', 1, 2, 3);
        await prepare();
        expect((await newTitles()).listed).toEqual([
            { playlistId: ACCOUNT, movies: [], series: [3] },
        ]);
    });

    it('the open screens read them again once, at once: a film in the small player does not keep his old list under « à jour »', async () => {
        await keepAll();
        // What the day's update waits for never comes: the film still plays.
        newPage(() => new Promise<void>(() => undefined));
        const mine = openCatalog(ACCOUNT);
        TestBed.inject(XTREAM_OPEN_CATALOGS).add(mine);
        for (const type of TYPES) await list(type);

        given.movie = rows('movie', 1, 2, 3);
        expect(await prepare()).toMatchObject({ whole: true });
        await settle();
        expect(mine.reloadCategories).toHaveBeenCalledTimes(1);
        expect(mine.reloadCachedContent).toHaveBeenCalledTimes(1);

        // The same three again (C729): « à jour », and nothing to read again.
        expect(await prepare()).toEqual({ whole: true, movies: 0, series: 0 });
        await settle();
        expect(mine.reloadCategories).toHaveBeenCalledTimes(1);
    });

    it('a list that fails, or comes empty, leaves the one he had, and is said', async () => {
        await keepAll();
        const mine = openCatalog(ACCOUNT);
        TestBed.inject(XTREAM_OPEN_CATALOGS).add(mine);
        given = {
            live: new Error('No provider'),
            movie: [],
            series: rows('series', 1, 2),
        };
        expect(await prepare()).toEqual({
            whole: false,
            partly: true,
            movies: 0,
            series: 1,
        });
        // One that fails does not stop the next.
        expect(asked().slice(-3)).toEqual(TYPES);
        expect(titles(await list('movie'))).toEqual(['movie 1', 'movie 2']);
        newPage();
        expect(await list('live')).toHaveLength(1);
        expect(await list('movie')).toHaveLength(2);
        expect(await list('series')).toHaveLength(2);

        // Nothing came at all: nothing to read again.
        await settle();
        mine.reloadCategories.mockClear();
        TestBed.inject(XTREAM_OPEN_CATALOGS).add(mine);
        given.series = new Error('No provider');
        expect(await prepare()).toEqual({ whole: false, movies: 0, series: 0 });
        await settle();
        expect(mine.reloadCategories).not.toHaveBeenCalled();
    });

    /** How many rows, from the first: a catalog long enough to be judged. */
    const many = (type: Type, count: number) =>
        rows(type, ...Array.from({ length: count }, (_, at) => at + 1));

    it('a list much shorter than his leaves it, as on the PC, and is said; the day counts as done', async () => {
        jest.useFakeTimers();
        const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
        const after = async <T>(asking: Promise<T>): Promise<T> => {
            await pass(200);
            return asking;
        };
        given.movie = many('movie', 100);
        await after(list('movie'));
        const refused = { whole: false, shorter: true, movies: 0, series: 0 };
        const head = () =>
            fake.records.get(keptListsKey(ACCOUNT, 'movie')) as KeptHead;
        const his = head().savedAt;

        // Under 80 of 100, the next day: his stay, on the screen and on the phone.
        jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS);
        given.movie = many('movie', 79);
        expect(await after(prepare(['movie']))).toEqual(refused);
        // Their day moved, not their rows: the app's database keeps them (4.12).
        expect(head().savedAt).toBeGreaterThan(his);
        expect(writtenAt(head())).toBe(his);
        expect(await after(list('movie'))).toHaveLength(100);
        // Not 83 MB at each return, nor at each opening: the next day's update.
        apiService.getStreams.mockClear();
        document.dispatchEvent(new Event('visibilitychange'));
        await pass(UNTOUCHED_MS * 2);
        expect(asked()).toEqual([]);
        newPage();
        expect(await after(list('movie'))).toHaveLength(100);
        await pass(UNTOUCHED_MS * 2);
        expect(asked()).toEqual([]);

        // Pressed again the same day, it says the same.
        jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS / 2);
        expect(await after(prepare(['movie']))).toEqual(refused);

        // Back a day after the first: that is what this provider has now.
        jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS / 2);
        expect(await after(prepare(['movie']))).toMatchObject({ whole: true });
        expect(await after(list('movie'))).toHaveLength(79);
    });

    it('80 of 100 are taken; so is any list of an account of a few titles, or a shorter one not seen the day before', async () => {
        jest.useFakeTimers();
        const after = async <T>(asking: Promise<T>): Promise<T> => {
            await jest.advanceTimersByTimeAsync(200);
            return asking;
        };
        const came = async (count: number) => {
            given.movie = many('movie', count);
            return (await after(prepare(['movie'])))?.whole;
        };
        given.movie = many('movie', 100);
        await after(list('movie'));
        expect(await came(80)).toBe(true);
        expect(await came(60)).toBe(false);
        // Much shorter still, a day later: another cut, not the same list.
        jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS);
        expect(await came(20)).toBe(false);
        // His whole list back: the cut is forgotten.
        expect(await came(100)).toBe(true);
        jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS);
        expect(await came(20)).toBe(false);
        // Forgotten too when it is, to the letter, the one he has (C729).
        expect(await came(100)).toBe(true);
        jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS);
        expect(await came(20)).toBe(false);
        expect(await after(list('movie'))).toHaveLength(100);

        given.series = many('series', 49);
        await after(list('series'));
        given.series = many('series', 1);
        expect((await after(prepare(['series'])))?.whole).toBe(true);
    });

    it('a first catalog is not « new films »; the next opening reads it, though nothing was kept a moment before', async () => {
        await expect(dataSource.hasContent(ACCOUNT, 'movie')).resolves.toBe(
            false
        );
        // The provider's first answer for the series: empty.
        given.series = [];
        expect(await list('series')).toEqual([]);
        given.series = rows('series', 1);
        await settle();
        apiService.getStreams.mockClear();

        expect(await prepare()).toEqual({ whole: true, movies: 0, series: 0 });
        await expect(dataSource.hasContent(ACCOUNT, 'movie')).resolves.toBe(
            true
        );
        expect(await list('movie')).toHaveLength(2);
        expect(asked()).toEqual(TYPES);
    });

    it('with the day’s update: one download for the two, and nothing asked again that day', async () => {
        jest.useFakeTimers();
        const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
        const films = async () => {
            const read = list('movie');
            await pass(100);
            return read;
        };
        const touched = () => document.dispatchEvent(new Event('pointerdown'));
        await films();
        jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS);
        newPage();
        await films();

        // Pressed first: the update that waited for his finger has no more to do.
        given.movie = rows('movie', 1, 2, 3);
        touched();
        const first = prepare(['movie']);
        await pass(100);
        expect(await first).toEqual({ whole: true, movies: 1, series: 0 });
        await pass(UNTOUCHED_MS * 2);
        expect(asked()).toEqual(['movie']);

        // Pressed while the update of the next day is on its way.
        jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS);
        let answer: (films: object[]) => void = () => undefined;
        apiService.getStreams.mockClear();
        apiService.getStreams.mockImplementationOnce(
            () => new Promise((resolve) => (answer = resolve))
        );
        document.dispatchEvent(new Event('visibilitychange'));
        await pass(UNTOUCHED_MS + 100);
        expect(asked()).toEqual(['movie']);
        const second = prepare(['movie']);
        await pass(100);
        answer(rows('movie', 1, 2, 3, 4, 5));
        await pass(100);
        expect(await second).toEqual({ whole: true, movies: 2, series: 0 });
        expect(asked()).toEqual(['movie']);
        expect(await films()).toHaveLength(5);

        // Once it ended, he may press again.
        const third = prepare(['movie']);
        await pass(100);
        expect(await third).toEqual({ whole: true, movies: 0, series: 0 });
        expect(asked()).toEqual(['movie', 'movie']);
    });

    // 4.47 — « Me prévenir quand il arrive » and « Nouvel épisode », looked at
    // after each update the app makes itself (`provider-arrivals`); what is
    // done of them is the app's (`xtream-waited-arrivals.spec`).
    describe('what the lists that came bring (4.47)', () => {
        let arrivals: jest.MockedFunction<PhoneArrivalsCheck>;
        const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
        /** No finger, then the lists are looked at. */
        const LOOKED_MS = UNTOUCHED_MS + 1_000;
        const FILMS_KEPT = `provider:${ACCOUNT}:movie:0`;

        /** Closed, whatever it was doing, and opened again. */
        function reopen(gate?: () => Promise<void>): void {
            const now = Date.now();
            jest.clearAllTimers();
            // Jest sets the clock back with them: here, time goes on.
            jest.setSystemTime(now);
            arrivals = jest.fn<Promise<void>, Parameters<PhoneArrivalsCheck>>(
                async () => undefined
            );
            newPage(gate, arrivals);
        }
        async function read(...types: readonly Type[]): Promise<void> {
            for (const type of types) {
                const reading = list(type);
                await pass(200);
                await reading;
            }
        }
        async function prepared(...types: readonly Type[]): Promise<void> {
            const preparing = prepare(types);
            await pass(300);
            await preparing;
        }
        /** The lists looked at since the app opened, one row a time. */
        const looked = () =>
            arrivals.mock.calls.map(([news]) =>
                news.flatMap(({ types }) => types)
            );

        beforeEach(async () => {
            jest.useFakeTimers();
            localStorage.removeItem(PHONE_ARRIVALS_DUE_KEY);
            reopen();
            await read(...TYPES);
            await pass(LOOKED_MS);
        });
        afterEach(() => {
            jest.clearAllTimers();
            keepPhoneCategories(localStorage, ACCOUNT, 'movies', {
                hidden: [],
                shownByHand: [],
            });
        });

        it('the day’s update: once for all the lists that came, his first ones too, never for one that is the same', async () => {
            expect(looked()).toEqual([['movie', 'live', 'series']]);

            jest.setSystemTime(Date.now() + PROVIDER_LISTS_DAY_MS);
            given.movie = rows('movie', 1, 2, 3);
            given.series = rows('series', 1, 2);
            reopen();
            await read(...TYPES);
            await pass(UNTOUCHED_MS * 6);
            expect(asked()).toHaveLength(3);
            expect(looked()).toEqual([['movie', 'series']]);

            // Nothing new: only what he has not seen yet, once an opening.
            reopen();
            await read(...TYPES);
            await pass(LOOKED_MS);
            document.dispatchEvent(new Event('visibilitychange'));
            await pass(LOOKED_MS);
            expect(looked()).toEqual([[]]);
        });

        it('« Préparer » too; never under a film: once it is over, and his finger gone', async () => {
            let over: () => void = () => undefined;
            const film = new Promise<void>((resolve) => (over = resolve));
            reopen(() => film);
            given.movie = rows('movie', 1, 2, 3);
            await prepared('movie');
            await pass(UNTOUCHED_MS * 3);
            expect(looked()).toEqual([]);
            over();
            await pass(UNTOUCHED_MS - 1_000);
            expect(looked()).toEqual([]);
            await pass(2_000);
            expect(looked()).toEqual([['movie']]);
        });

        it('closed before it looked, or while it did, the app looks at its next opening', async () => {
            given.movie = rows('movie', 1, 2, 3);
            reopen();
            await prepared('movie');
            expect(looked()).toEqual([]);

            // They are now, to the letter, the ones he has.
            reopen();
            arrivals.mockReturnValue(new Promise<void>(() => undefined));
            await read('movie');
            await pass(LOOKED_MS);
            expect(looked()).toEqual([['movie']]);
            reopen();
            await read('movie');
            await pass(LOOKED_MS);
            expect(looked()).toEqual([['movie']]);
            reopen();
            await read('movie');
            await pass(LOOKED_MS);
            expect(looked()).toEqual([[]]);
        });

        it.each([
            ['hot, or short of battery', { calm: true }],
            ['on a network he or Android spares', { network: { waits: true } }],
        ])(
            'a phone %s: as soon as it no longer is, unless he asks',
            async (_, spared) => {
                const tell = jest.fn();
                given.movie = rows('movie', 1, 2, 3);
                reopen();
                await prepared('movie');
                phone.AuroraPhone = { tell, ...spared };
                reopen();
                await read('movie');
                await pass(LOOKED_MS);
                expect(looked()).toEqual([[]]);

                phone.AuroraPhone = { tell };
                document.dispatchEvent(new Event('visibilitychange'));
                await pass(LOOKED_MS);
                expect(looked()).toEqual([[], ['movie']]);

                phone.AuroraPhone = { tell, ...spared };
                given.movie = rows('movie', 1, 2, 3, 4);
                await prepared('movie');
                await pass(LOOKED_MS);
                expect(looked()).toEqual([[], ['movie'], ['movie']]);
            }
        );

        it('his waited searches are looked for in the lists kept, read once for all, as the page searches: his languages, his categories, the best first', async () => {
            apiService.getCategories.mockResolvedValue([
                FILMS,
                ENGLISH,
                { ...FILMS, category_id: '203', category_name: 'Horreur' },
            ]);
            keepPhoneCategories(localStorage, ACCOUNT, 'movies', {
                hidden: [203],
                shownByHand: [],
            });
            given.movie = [
                row('movie', 1, { name: 'Le making-of de Dune' }),
                row('movie', 2, { name: 'Dune' }),
                row('movie', 3, { name: 'Dune Drifter', category_id: '2' }),
                row('movie', 4, { name: 'Alien', category_id: '203' }),
            ];
            given.series = [
                row('series', 1),
                row('series', 2, { last_modified: '200' }),
            ];
            reopen();
            await prepared('movie', 'series');

            const wanted = [
                { term: 'dune', types: ['movie'], excludeHidden: true },
                {
                    term: 'alien',
                    types: ['live', 'movie'],
                    excludeHidden: true,
                },
                { term: 'ALIEN', types: ['movie'], excludeHidden: false },
            ];
            const found = new Map<string, unknown[]>();
            let started: readonly object[] = [];
            const look: PhoneArrivalsCheck = async ([news], kept) => {
                if (!news) return;
                for (const [term, hits] of await kept.search(news, wanted))
                    found.set(term, titles(hits));
                const series = await kept.series(ACCOUNT, new Set([2, 9]));
                started = [...series.values()];
            };
            // On the Home alone: none of them in this session.
            reopen();
            arrivals.mockImplementation(look);
            const reads = jest.spyOn(fake.records, 'get');
            await read('live');
            await pass(LOOKED_MS);
            expect([...found]).toEqual([
                ['dune', ['Dune', 'Le making-of de Dune']],
                ['alien', []],
                ['ALIEN', ['Alien']],
            ]);
            expect(started).toEqual([
                expect.objectContaining({ title: 'series 2', added: '200' }),
            ]);
            expect(
                reads.mock.calls.filter(([key]) => key === FILMS_KEPT)
            ).toHaveLength(1);

            // No room on the phone: in this session's.
            found.clear();
            fake = fakeIndexedDb({ failWrites: true });
            reopen();
            arrivals.mockImplementation(look);
            await read('movie');
            await pass(LOOKED_MS);
            expect(found.get('dune')).toEqual(['Dune', 'Le making-of de Dune']);
        });

        it('a list that cannot be read waits for the next opening, never in a loop', async () => {
            given.movie = rows('movie', 1, 2, 3);
            reopen();
            await prepared('movie');
            const part = fake.records.get(FILMS_KEPT);
            fake.records.delete(FILMS_KEPT);
            const look: PhoneArrivalsCheck = async ([news], kept) => {
                const dune = {
                    term: 'dune',
                    types: ['movie'],
                    excludeHidden: false,
                };
                if (news)
                    await kept.search(news, [dune]).catch(() => undefined);
            };
            reopen();
            arrivals.mockImplementation(look);
            await read('live');
            await pass(LOOKED_MS);
            document.dispatchEvent(new Event('visibilitychange'));
            await pass(LOOKED_MS);
            expect(looked()).toEqual([['movie']]);

            fake.records.set(FILMS_KEPT, part);
            for (const expected of [['movie'], []]) {
                reopen();
                arrivals.mockImplementation(look);
                await read('live');
                await pass(LOOKED_MS);
                expect(looked()).toEqual([expected]);
            }
        });

        // 6.4 (C633) — asked again while the phone charges, nobody looking
        // (`provider-night`): the app closed, or asleep.
        describe('at night (6.4)', () => {
            const HOUR_MS = 60 * 60 * 1000;
            const later = (hours: number) =>
                jest.setSystemTime(Date.now() + hours * HOUR_MS);
            async function night(stopped: () => boolean = () => false) {
                const updating = updateListsByNight(dataSource, stopped);
                await pass(1_000);
                return updating;
            }

            it('from half his period on, the oldest first, whatever the page last knew of the phone; what came is said in the morning', async () => {
                later(1);
                await prepared('movie');
                later(2);
                await prepared('live');
                // 14 hours, 13 hours, and 11: the morning would ask the first two.
                later(11);
                phone.AuroraPhone = {
                    tell: jest.fn(),
                    calm: true,
                    network: { waits: true },
                };
                given.movie = rows('movie', 1, 2, 3);
                reopen();
                expect(await night()).toEqual({ due: 2, came: 2, silent: 0 });
                expect(asked()).toEqual(['series', 'movie']);
                await pass(LOOKED_MS);
                // Looked at once, before the night's page goes, for Android (6.2).
                expect(looked()).toEqual([['movie']]);
                expect(arrivals.mock.calls[0][2]).toBe(true);

                // The same night again: they are of the day.
                reopen();
                expect(await night()).toEqual({ due: 0, came: 0, silent: 0 });
                expect(asked()).toEqual([]);

                phone.AuroraPhone = { tell: jest.fn() };
                reopen();
                await read('movie');
                expect(await list('movie')).toHaveLength(3);
                await pass(LOOKED_MS);
                expect(asked()).toEqual([]);
                // Nothing new to read: what the night found, said on the screen.
                expect(looked()).toEqual([[]]);
                expect(arrivals.mock.calls[0][2]).toBeFalsy();
            });

            it('a provider that gives nothing is left at once, his lists kept; stopped, the next night goes on from there', async () => {
                later(24);
                reopen();
                given.live = new Error('No provider');
                expect(await night()).toEqual({ due: 3, came: 0, silent: 1 });
                expect(asked()).toEqual(['live']);

                // Unplugged while the channels were on their way.
                given.live = rows('live', 1, 2);
                let unplugged = false;
                reopen();
                apiService.getStreams.mockImplementationOnce(async () => {
                    unplugged = true;
                    return given.live;
                });
                expect(await night(() => unplugged)).toEqual({
                    due: 3,
                    came: 1,
                    silent: 0,
                });
                expect(asked()).toEqual(['live']);
                // Nor are they looked at: marked, the next night does it (6.2).
                expect(looked()).toEqual([]);

                reopen();
                expect(await night()).toEqual({ due: 2, came: 2, silent: 0 });
                expect(asked()).toEqual(['movie', 'series']);
                expect(looked()).toEqual([['live']]);
                const live = list('live');
                await pass(200);
                expect(await live).toHaveLength(2);
            });

            it('what the night finds behind a film is said at its end, by the app that had already spoken; back while the night looks, one after the other (6.2)', async () => {
                let over: () => void = () => undefined;
                let film: Promise<void> = Promise.resolve();
                reopen(() => film);
                await read(...TYPES);
                await pass(LOOKED_MS);
                // What « Préparer » brought just before it waits for its end.
                film = new Promise<void>((resolve) => (over = resolve));
                given.live = rows('live', 1, 2);
                await prepared('live');
                await pass(LOOKED_MS);
                expect(looked()).toEqual([[]]);
                later(24);
                given.movie = rows('movie', 1, 2, 3);
                given.series = rows('series', 1, 2);
                expect(await night()).toEqual({ due: 3, came: 3, silent: 0 });
                over();
                await pass(LOOKED_MS);
                // Before any way back, which would ask again and hide it.
                const said = [[], ['movie', 'live', 'series'], []];
                expect(looked()).toEqual(said);
                expect(arrivals.mock.calls[1][2]).toBe(true);
                document.dispatchEvent(new Event('visibilitychange'));
                await pass(LOOKED_MS);
                expect(asked()).toHaveLength(4);
                expect(looked()).toEqual(said);

                // Back while the night looks: one after the other.
                later(24);
                given.movie = rows('movie', 1, 2, 3, 4);
                let told: () => void = () => undefined;
                arrivals.mockReturnValueOnce(
                    new Promise<void>((resolve) => (told = resolve))
                );
                const updating = updateListsByNight(dataSource, () => false);
                await pass(1_000);
                document.dispatchEvent(new Event('visibilitychange'));
                await pass(LOOKED_MS);
                expect(looked().slice(3)).toEqual([['movie']]);
                told();
                expect(await updating).toEqual({ due: 3, came: 3, silent: 0 });
                await pass(LOOKED_MS);
                expect(looked().slice(3)).toEqual([['movie'], []]);
            });

            it('the app asleep: its own lists change, its screens read them again once, after the film left open; the way back asks nothing but the list that film held', async () => {
                let over: () => void = () => undefined;
                let film = new Promise<void>((resolve) => (over = resolve));
                reopen(() => film);
                const mine = openCatalog(ACCOUNT);
                TestBed.inject(XTREAM_OPEN_CATALOGS).add(mine);
                await read(...TYPES);
                later(24);
                given.movie = rows('movie', 1, 2, 3);
                given.series = rows('series', 1, 2);
                expect(await night()).toEqual({ due: 3, came: 3, silent: 0 });
                expect(mine.reloadCategories).not.toHaveBeenCalled();

                over();
                await pass(LOOKED_MS);
                expect(mine.reloadCategories).toHaveBeenCalledTimes(1);
                document.dispatchEvent(new Event('visibilitychange'));
                await pass(LOOKED_MS);
                expect(asked()).toHaveLength(3);
                // The night did not wait for the film (6.2); the page says it after.
                expect(looked()).toEqual([['movie', 'series'], []]);
                expect(await list('movie')).toHaveLength(3);

                // Another film left open, and his favourite channel under
                // another number: that list alone is the day's to take.
                const favorites = () =>
                    JSON.parse(
                        localStorage.getItem(XTREAM_USER_DATA_KEYS.favorites) ??
                            '{}'
                    )[ACCOUNT];
                const adding = dataSource.addFavorite(
                    { id: 1, type: 'live' },
                    ACCOUNT
                );
                await pass(200);
                await adding;
                film = new Promise<void>((resolve) => (over = resolve));
                later(24);
                apiService.getStreams.mockClear();
                given.live = [row('live', 9, { name: 'live 1' })];
                const longer = night();
                await pass(6_000);
                expect(await longer).toEqual({ due: 3, came: 2, silent: 0 });
                expect(asked()).toEqual([...TYPES]);
                expect(favorites()).toEqual(['live:1']);

                over();
                document.dispatchEvent(new Event('visibilitychange'));
                await pass(LOOKED_MS * 2);
                expect(asked()).toEqual([...TYPES, 'live']);
                expect(favorites()).toEqual(['live:9']);
            });
        });
    });

    // 4.69 — idea 159 (Hugo, 22 Dec 2026) without a PC. The rule's own cases:
    // `account-takeover.sqlite.spec`, played by the PC.
    it('what he had on another account goes on on this one, that one only read; never undone, never half done (4.69)', async () => {
        const OLD = 'another-account';
        const named = (type: Type, id: number, name: string, more?: object) =>
            row(type, id, { name, ...more });
        const lists = {
            [OLD]: {
                live: [named('live', 18, 'FR - TF1 HD')],
                movie: [
                    named('movie', 11, 'FR - Heat (1995)'),
                    named('movie', 12, 'FR - Dune (2021)'),
                    named('movie', 15, 'FR - Nulle Part (2001)'),
                    named('movie', 16, 'FR - Alien (1979)'),
                ],
                series: [
                    named('series', 78, 'FR - Dark'),
                    named('series', 79, 'FR - Lost'),
                ],
            },
            [ACCOUNT]: {
                live: [named('live', 518, 'FR - TF1 HD')],
                movie: [
                    named('movie', 501, 'FR - Heat (1995)'),
                    named('movie', 506, 'FR - Alien (1979)'),
                    named('movie', 507, 'FR - Alien (1979)', {
                        category_id: '202',
                    }),
                    named('movie', 512, 'FR - Dune (2021)'),
                ],
                series: [
                    named('series', 578, 'FR - Dark'),
                    named('series', 579, 'FR - Lost'),
                ],
            },
        };
        frenchOnly.set(false);
        apiService.getCategories.mockResolvedValue([
            FILMS,
            { ...FILMS, category_id: '202', category_name: 'Action' },
        ]);
        for (const id of [OLD, ACCOUNT] as const) {
            given = lists[id];
            for (const type of TYPES)
                await dataSource.getContent(id, credentials, type);
            await settle();
        }
        const stopped = (
            playlistId: string,
            contentXtreamId: number,
            positionSeconds: number,
            episode?: readonly [series: number, number: number]
        ) =>
            dataSource.savePlaybackPosition(playlistId, {
                playlistId,
                contentXtreamId,
                contentType: episode ? 'episode' : 'vod',
                positionSeconds,
                ...(episode && {
                    seriesXtreamId: episode[0],
                    seasonNumber: 1,
                    episodeNumber: episode[1],
                }),
            });
        for (const id of [11, 16, 15])
            await dataSource.addFavorite({ id, type: 'movie' }, OLD);
        await dataSource.addFavorite({ id: 18, type: 'live' }, OLD);
        await dataSource.addFavorite({ id: 78, type: 'series' }, OLD);
        await dataSource.addRecentItem({ id: 11, type: 'movie' }, OLD);
        await stopped(OLD, 11, 100);
        // Named by the list alone; watched further on the new account since.
        await stopped(OLD, 12, 30);
        await stopped(OLD, 901, 40, [78, 1]);
        await stopped(OLD, 902, 50, [78, 2]);
        await stopped(OLD, 903, 60, [79, 1]);
        await dataSource.addFavorite({ id: 518, type: 'live' }, ACCOUNT);
        await stopped(ACCOUNT, 512, 200);
        // « Dark » was opened here since the app started, « Lost » never.
        TestBed.inject(XtreamKeptSheets).answers.set(
            xtreamDetailsAnswerKey('series', ACCOUNT, 578),
            JSON.stringify({
                episodes: {
                    1: [
                        { id: '601', season: 1, episode_num: 1 },
                        { id: '602', season: 1, episode_num: 2 },
                    ],
                },
            })
        );

        const his = () =>
            Object.values(XTREAM_USER_DATA_KEYS).map((key) =>
                JSON.parse(localStorage.getItem(key) ?? 'null')
            );
        const before = his();
        const preview = await dataSource.previewTakeover(OLD, ACCOUNT);
        expect(titles(preview.found)).toEqual([
            'FR - Heat (1995)',
            'FR - TF1 HD',
            'FR - Dark',
            'FR - Dune (2021)',
            'FR - Lost',
        ]);
        expect(
            preview.doubtful.map(({ title, candidates }) => [
                title,
                candidates.map((one) => `${one.xtreamId} ${one.category}`),
            ])
        ).toEqual([['FR - Alien (1979)', ['506 Films', '507 Action']]]);
        expect(titles(preview.missing)).toEqual(['FR - Nulle Part (2001)']);

        // Nothing to look through: said, never « not found ».
        await expect(
            dataSource.previewTakeover(OLD, 'no-list-here')
        ).rejects.toThrow();
        // No room for the last of it: as he had it.
        const choices = [{ type: 'movie' as const, from: 16, to: 507 }];
        const write = Storage.prototype.setItem;
        let full = true;
        const room = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(function (this: Storage, key, value) {
                if (full && key === XTREAM_USER_DATA_KEYS.playbackPositions) {
                    full = false;
                    throw new DOMException('full', 'QuotaExceededError');
                }
                write.call(this, key, value);
            });
        await expect(
            dataSource.applyTakeover(OLD, ACCOUNT, choices)
        ).rejects.toThrow('No room');
        room.mockRestore();
        expect(his()).toEqual(before);

        await dataSource.applyTakeover(OLD, ACCOUNT, choices);
        const favorites = JSON.parse(
            localStorage.getItem(XTREAM_USER_DATA_KEYS.favorites) ?? '{}'
        );
        expect(favorites[ACCOUNT]).toEqual([
            'live:518',
            'movie:501',
            'movie:507',
            'series:578',
        ]);
        expect(titles(await dataSource.getFavorites(ACCOUNT))).toEqual([
            'FR - TF1 HD',
            'FR - Heat (1995)',
            'FR - Alien (1979)',
            'FR - Dark',
        ]);
        expect(
            (await dataSource.getRecentItems(ACCOUNT)).map(
                (item) => `${item.xtream_id} ${item.title}`
            )
        ).toEqual(['501 FR - Heat (1995)']);
        const places = await dataSource.getAllPlaybackPositions(ACCOUNT);
        expect(
            places
                .map((place) =>
                    [
                        place.playlistId,
                        place.contentXtreamId,
                        place.seriesXtreamId ?? 'film',
                        place.positionSeconds,
                    ].join(' ')
                )
                .sort()
        ).toEqual(
            [
                `${ACCOUNT} 501 film 100`,
                `${ACCOUNT} 512 film 200`,
                `${ACCOUNT} 601 578 40`,
                `${ACCOUNT} 602 578 50`,
                // Until the sheet of « Lost » says its number.
                `${ACCOUNT} 1000000000000903 579 60`,
            ].sort()
        );

        const once = his();
        await dataSource.applyTakeover(OLD, ACCOUNT, choices);
        expect(his()).toEqual(once);
        his().forEach((kept, index) =>
            expect(kept[OLD]).toEqual(before[index][OLD])
        );
    });
});
