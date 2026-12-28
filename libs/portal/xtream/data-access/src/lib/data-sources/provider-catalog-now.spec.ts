import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { XTREAM_OPEN_CATALOGS } from '@iptvnator/services';
import {
    CONNECTION_KEY,
    prepareSourceConnection,
} from '@iptvnator/services/source-sync/connection';
import type { Playlist } from '@iptvnator/shared/interfaces';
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

    it('the open screens read them again once, and not under a film', async () => {
        let closeFilm: () => void = () => undefined;
        await keepAll();
        newPage(() => new Promise((resolve) => (closeFilm = resolve)));
        const mine = openCatalog(ACCOUNT);
        TestBed.inject(XTREAM_OPEN_CATALOGS).add(mine);
        for (const type of TYPES) await list(type);

        expect(await prepare()).toMatchObject({ whole: true });
        await settle();
        expect(mine.reloadCategories).not.toHaveBeenCalled();
        closeFilm();
        await settle();
        expect(mine.reloadCategories).toHaveBeenCalledTimes(1);
        expect(mine.reloadCachedContent).toHaveBeenCalledTimes(1);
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
        expect(await prepare()).toEqual({ whole: false, movies: 0, series: 1 });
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
