import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    readXtreamNewTitlesList,
    XTREAM_NEW_TITLES_LIST_KEY,
    XTREAM_OPEN_CATALOGS,
} from '@iptvnator/services';
import {
    CONNECTION_KEY,
    prepareSourceConnection,
} from '@iptvnator/services/source-sync/connection';
import {
    keptListsKey,
    writtenAt,
    type KeptHead,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import { PROVIDER_LISTS_DAY_MS, UNTOUCHED_MS } from './provider-catalog-kept';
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
 * the screens read. Synthetic data only.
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
    function newPage(gate?: () => Promise<void>): void {
        apiService.getStreams.mockClear();
        ({ dataSource } = loadCatalogPage({
            apiService,
            account: () => account,
            store: new IndexedDbPwaCatalogStore(() => fake.factory),
            gate,
            frenchOnly,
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
        localStorage.removeItem(CONNECTION_KEY);
        localStorage.removeItem(XTREAM_NEW_TITLES_LIST_KEY);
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
});
