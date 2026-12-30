import { HttpTestingController } from '@angular/common/http/testing';
import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import { prepareSourceConnection } from '@iptvnator/services/source-sync/connection';
import type { Playlist } from '@iptvnator/shared/interfaces';
import { keepPhoneMovedPictures } from '@iptvnator/shared/interfaces/moved-picture-sites';
import { BehaviorSubject, first, firstValueFrom } from 'rxjs';
import { PROVIDER_LISTS_DAY_MS, UNTOUCHED_MS } from './provider-catalog-kept';
import { IndexedDbPwaCatalogStore } from './pwa-catalog-cache';
import {
    ACCOUNT,
    credentials,
    fakeIndexedDb,
    loadCatalogPage,
    settle,
    type CatalogApiMock,
    type FakeIndexedDb,
} from './pwa-catalog.spec-helpers';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';

/**
 * What he chose follows its title in the phone app, through the lists it keeps
 * (`provider-catalog-kept.spec` has theirs). Synthetic data only.
 */
describe('a title under another number, in the phone app (provider-replaced-titles)', () => {
    let apiService: CatalogApiMock;
    let dataSource: PwaXtreamDataSource;
    let http: HttpTestingController;
    let fake: FakeIndexedDb;
    let account: Partial<Playlist>;
    const phone = globalThis as { AuroraPhone?: unknown };
    const FILMS = {
        category_id: '201',
        category_name: 'Films',
        parent_id: 0,
    };

    function providerGives(rows: readonly object[]): void {
        apiService.getStreams.mockReset().mockResolvedValue(rows);
        apiService.getCategories.mockReset().mockResolvedValue([FILMS]);
    }

    /** The app opened again on the same phone. */
    function newPage(gate?: () => Promise<void>): void {
        ({ dataSource, http } = loadCatalogPage({
            apiService,
            account: () => account,
            store: new IndexedDbPwaCatalogStore(() => fake.factory),
            gate,
        }));
    }

    const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

    /** Under fake timers, the little IndexedDB answers as they advance. */
    async function timed<T>(asked: Promise<T>): Promise<T> {
        await pass(100);
        return asked;
    }

    beforeEach(async () => {
        localStorage.clear();
        // Searched today: `provider-catalog-kept.spec` looks for these (4.66).
        keepPhoneMovedPictures(localStorage, ACCOUNT, {
            at: Date.now(),
            sites: {},
        });
        await prepareSourceConnection();
        apiService = { getStreams: jest.fn(), getCategories: jest.fn() };
        fake = fakeIndexedDb();
        phone.AuroraPhone = { tell: jest.fn() };
        account = {
            _id: ACCOUNT,
            title: 'Synthetic',
            serverUrl: credentials.serverUrl,
            username: credentials.username,
            password: credentials.password,
        };
        newPage();
    });

    afterEach(async () => {
        jest.useRealTimers();
        delete phone.AuroraPhone;
        await settle();
        http.verify();
        localStorage.clear();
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
});
