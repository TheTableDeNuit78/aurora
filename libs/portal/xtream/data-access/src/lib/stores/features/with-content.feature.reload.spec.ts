import { TestBed } from '@angular/core/testing';
import { patchState } from '@ngrx/signals';
import { unprotected } from '@ngrx/signals/testing';
import { SourceActivityService } from '@iptvnator/services';
import { PortalStatusType } from '../../xtream-state';
import {
    createContentTestProviders,
    createContentTestStore,
    createDeferred,
    createPendingRestoreServiceMock,
    TEST_PLAYLIST,
    waitForCondition,
} from './with-content.feature.spec-helpers';
import { readChannelNamesAhead } from '../../streaming-platforms.util';
import { RELOAD_RETRY_MS } from './xtream-read-with-one-retry';

jest.mock('@iptvnator/portal/shared/util', () => ({
    createLogger: () => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

type ContentType = 'live' | 'movie' | 'series';

const TestContentStore = createContentTestStore(() =>
    Promise.resolve('active' as PortalStatusType)
);

/**
 * Catalog reloads (`reloadCategories` / `reloadCachedContent`) drop stale
 * reads. Split from `with-content.feature.spec.ts`, which sits at the spec
 * line cap.
 */
describe('withContent catalog reloads', () => {
    let store: InstanceType<typeof TestContentStore>;
    let dataSource: {
        getCategories: jest.Mock;
        getCachedCategories: jest.Mock;
        getContent: jest.Mock;
        getCachedContent: jest.Mock;
        hasCategories: jest.Mock;
        hasContent: jest.Mock;
        restoreUserData: jest.Mock;
    };

    beforeEach(() => {
        localStorage.clear();
        dataSource = {
            getCategories: jest.fn().mockResolvedValue([]),
            getCachedCategories: jest.fn().mockResolvedValue([]),
            getContent: jest.fn().mockResolvedValue([]),
            getCachedContent: jest.fn().mockResolvedValue([]),
            hasCategories: jest.fn().mockResolvedValue(true),
            hasContent: jest.fn().mockResolvedValue(false),
            restoreUserData: jest.fn().mockResolvedValue(undefined),
        };
        TestBed.configureTestingModule({
            providers: createContentTestProviders(TestContentStore, {
                dataSource,
                databaseService: {
                    clearXtreamImportCache: jest.fn().mockResolvedValue(true),
                    cancelOperation: jest.fn().mockResolvedValue(true),
                    createOperationId: jest.fn(
                        (prefix?: string) => `${prefix ?? 'db-op'}-1`
                    ),
                    getXtreamImportStatus: jest
                        .fn()
                        .mockResolvedValue('completed'),
                    setXtreamImportStatus: jest.fn().mockResolvedValue(true),
                    supportsDbOperationCancellation: jest
                        .fn()
                        .mockReturnValue(true),
                },
                xtreamApiService: {
                    cancelSession: jest.fn().mockResolvedValue(true),
                },
                pendingRestoreService: createPendingRestoreServiceMock(),
                dataService: {
                    sendIpcEvent: jest
                        .fn()
                        .mockResolvedValue({ success: true }),
                },
            }),
        });
        store = TestBed.inject(TestContentStore);
    });

    afterEach(() => {
        // A test that publishes live rows starts reading their names ahead,
        // a slice per idle moment on real timers here; left running, its
        // next slice fires in the following test, on that test's fake
        // timers, and counts as one of its pending timers. A newer (empty)
        // list stops it, whatever the environment's pace
        // (3R-SPECS-5S-WITH-CONTENT-RELOAD-F5).
        readChannelNamesAhead([]);
        jest.restoreAllMocks();
        jest.useRealTimers();
        localStorage.clear();
    });

    const readsOf = (type: ContentType): number =>
        dataSource.getContent.mock.calls.filter((call) => call[2] === type)
            .length;
    const logged = (consoleError: jest.SpyInstance, text: string): number =>
        consoleError.mock.calls.filter((call) =>
            call.some((arg: unknown) => String(arg).includes(text))
        ).length;
    /**
     * Fake timers from here on. The live rows published so far started their
     * names' reading ahead on real timers: a slice of it landing once the
     * timers are fake leaves its next slice among this case's pending timers,
     * or not, depending on the case that ran before
     * (3O-MELANGE-15-SUITES-DEPENDENT-ORDRE-F2, red under --seed=7). A newer
     * (empty) list stops it first, as the afterEach does.
     */
    const useFakeTimersFromHere = (): void => {
        readChannelNamesAhead([]);
        jest.useFakeTimers();
    };

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): nothing
    // withholds the whole catalog any more; a reload's guard still drops a
    // read whose requester moved on.
    it('drops reads whose guard says no and publishes the others', async () => {
        dataSource.getCategories.mockResolvedValue([{ category_id: 'x' }]);
        dataSource.getContent.mockResolvedValue([{ xtream_id: 1 }]);
        await store.initializeContent();
        expect(store.liveStreams()).toEqual([{ xtream_id: 1 }]);
        expect('withholdCatalog' in store).toBe(false);

        dataSource.getCategories.mockResolvedValue([{ category_id: 'y' }]);
        dataSource.getContent.mockResolvedValue([{ xtream_id: 2 }]);
        await store.reloadCategories(() => false);
        await store.reloadCachedContent(() => false);
        expect(store.liveCategories()).toEqual([{ category_id: 'x' }]);
        expect(store.liveStreams()).toEqual([{ xtream_id: 1 }]);

        await store.reloadCachedContent();
        expect(store.liveStreams()).toEqual([{ xtream_id: 2 }]);
        await store.reloadCategories();
        expect(store.liveCategories()).toEqual([{ category_id: 'y' }]);

        // Read again as they were (the day's update, for a title added
        // elsewhere): the very lists shown stay, so nothing is worked out nor
        // drawn again (5-FILMS-DOUBLONS-RELUS-LISTE-NEUVE-F3).
        const reads = (...rows: [number, string][]) =>
            dataSource.getContent.mockImplementation(async () =>
                rows.map(([id, title]) => ({ id, title }))
            );
        dataSource.getCategories.mockImplementation(async () => [
            { category_id: 'y' },
        ]);
        reads([1, 'Dune'], [2, 'Up'], [3, 'Heat']);
        await store.reloadCachedContent();
        const lists = () => [
            store.liveCategories(),
            store.vodCategories(),
            store.serialCategories(),
            store.liveStreams(),
            store.vodStreams(),
            store.serialStreams(),
        ];
        const shown: unknown[] = lists();
        await store.reloadCategories();
        await store.reloadCachedContent();
        expect(lists().map((list, i) => list === shown[i])).toEqual(
            shown.map(() => true)
        );

        // One title added on top, one renamed, one gone: the other stays the
        // row it was.
        const films = store.vodStreams();
        reads([4, 'Alien'], [1, 'Dune'], [2, 'Up (2009)']);
        await store.reloadCachedContent();
        expect(store.vodStreams()).toEqual([
            { id: 4, title: 'Alien' },
            { id: 1, title: 'Dune' },
            { id: 2, title: 'Up (2009)' },
        ]);
        expect(store.vodStreams().map((row) => films.indexOf(row))).toEqual([
            -1, 0, -1,
        ]);
        reads([4, 'Alien']);
        await store.reloadCachedContent();
        expect(store.vodStreams()).toEqual([{ id: 4, title: 'Alien' }]);
    });

    it('withholds rows published by a hydration a reload request overtook and reloads them afterwards', async () => {
        const live = createDeferred<unknown[]>();
        let calls = 0;
        dataSource.getContent.mockImplementation(() => {
            calls += 1;
            if (calls === 1) {
                // The hydration's live read is held open; the reload request
                // lands while it is in flight.
                return live.promise;
            }
            // Reads 2-3 still belong to the hydration, later ones to the
            // deferred reload.
            return Promise.resolve(
                calls <= 3 ? [{ xtream_id: 1 }] : [{ xtream_id: 2 }]
            );
        });
        let categoryCalls = 0;
        dataSource.getCategories.mockImplementation(async () => {
            categoryCalls += 1;
            return categoryCalls <= 3
                ? [{ category_id: 'old' }]
                : [{ category_id: 'new' }];
        });
        const initialization = store.initializeContent();
        await waitForCondition(() => calls === 1);

        await store.reloadCachedContent();
        expect(calls).toBe(1);

        live.resolve([{ xtream_id: 1 }]);
        await initialization;

        expect(calls).toBe(6);
        expect(categoryCalls).toBe(6);
        expect(store.liveCategories()).toEqual([{ category_id: 'new' }]);
        expect(store.liveStreams()).toEqual([{ xtream_id: 2 }]);
        expect(store.vodStreams()).toEqual([{ xtream_id: 2 }]);
        expect(store.serialStreams()).toEqual([{ xtream_id: 2 }]);
        expect(store.isContentInitialized()).toBe(true);
    });

    it("carries the deferred request's publish guard into the reload", async () => {
        const live = createDeferred<unknown[]>();
        let calls = 0;
        dataSource.getContent.mockImplementation(() => {
            calls += 1;
            return calls === 1
                ? live.promise
                : Promise.resolve([{ xtream_id: calls }]);
        });
        const initialization = store.initializeContent();
        await waitForCondition(() => calls === 1);

        let current = true;
        await store.reloadCachedContent(() => current);
        // The requester moved on again before the hydration settled.
        current = false;
        live.resolve([{ xtream_id: 1 }]);
        await initialization;

        // The reload stops at its first guard check instead of publishing
        // the older rows; the superseding apply reads everything again.
        expect(calls).toBe(4);
        expect(store.liveStreams()).toEqual([]);
        expect(store.vodStreams()).toEqual([]);
        expect(store.serialStreams()).toEqual([]);
    });

    // C141 a: the series sheet draws its head from a catalog row only when
    // the row is the open playlist's; a reload publishes the series with
    // their owner, as it does the films.
    it('records the series owner with the reloaded series', async () => {
        dataSource.getContent.mockResolvedValue([{ xtream_id: 1 }]);
        await store.initializeContent();
        patchState(unprotected(store), { serialStreamsPlaylistId: null });

        dataSource.getContent.mockResolvedValue([{ xtream_id: 2 }]);
        await store.reloadCachedContent();

        expect(store.serialStreams()).toEqual([{ xtream_id: 2 }]);
        expect(store.serialStreamsPlaylistId()).toBe(TEST_PLAYLIST.id);
    });

    // 3R-RELECTURE-RATEE-VIDE-CATEGORIES: a failed category reload keeps the
    // lists on screen and reads once more after a pause.
    it('keeps the category lists on screen when their reload fails twice', async () => {
        dataSource.getCategories.mockResolvedValue([{ category_id: 'x' }]);
        await store.reloadCategories();
        expect(store.liveCategories()).toEqual([{ category_id: 'x' }]);

        useFakeTimersFromHere();
        dataSource.getCategories.mockClear();
        dataSource.getCategories.mockRejectedValue(new Error('db'));
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const reloading = store.reloadCategories();
        await jest.advanceTimersByTimeAsync(RELOAD_RETRY_MS);
        expect(jest.getTimerCount()).toBe(0);
        await reloading;
        expect(jest.getTimerCount()).toBe(0);

        expect(dataSource.getCategories).toHaveBeenCalledTimes(6);
        expect(store.liveCategories()).toEqual([{ category_id: 'x' }]);
        expect(store.vodCategories()).toEqual([{ category_id: 'x' }]);
        expect(store.serialCategories()).toEqual([{ category_id: 'x' }]);
        expect(
            consoleError.mock.calls.filter((call) =>
                call.some((arg) =>
                    String(arg).includes('Error reloading categories')
                )
            )
        ).toHaveLength(2);
        consoleError.mockRestore();
    });

    it('reads the categories once more after a failed reload and shows them', async () => {
        dataSource.getCategories.mockResolvedValue([{ category_id: 'x' }]);
        await store.reloadCategories();
        patchState(unprotected(store), { vodCategoriesPlaylistId: null });

        useFakeTimersFromHere();
        dataSource.getCategories.mockClear();
        dataSource.getCategories
            .mockRejectedValueOnce(new Error('db'))
            .mockResolvedValue([{ category_id: 'y' }]);
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const reloading = store.reloadCategories();
        await jest.advanceTimersByTimeAsync(0);
        expect(dataSource.getCategories).toHaveBeenCalledTimes(3);
        expect(store.liveCategories()).toEqual([{ category_id: 'x' }]);
        expect(store.vodCategoriesPlaylistId()).toBeNull();
        expect(store.vodCategories()).toEqual([{ category_id: 'x' }]);
        expect(store.serialCategories()).toEqual([{ category_id: 'x' }]);

        await jest.advanceTimersByTimeAsync(RELOAD_RETRY_MS - 1);
        expect(dataSource.getCategories).toHaveBeenCalledTimes(3);
        expect(store.liveCategories()).toEqual([{ category_id: 'x' }]);
        await jest.advanceTimersByTimeAsync(1);
        await reloading;
        expect(dataSource.getCategories).toHaveBeenCalledTimes(6);
        expect(store.liveCategories()).toEqual([{ category_id: 'y' }]);
        expect(store.vodCategories()).toEqual([{ category_id: 'y' }]);
        expect(store.serialCategories()).toEqual([{ category_id: 'y' }]);
        expect(store.vodCategoriesPlaylistId()).toBe(store.playlistId());
        expect(store.vodCategoriesPlaylistId()).toBe(TEST_PLAYLIST.id);
        expect(
            consoleError.mock.calls.filter((call) =>
                call.some((arg) =>
                    String(arg).includes('Error reloading categories')
                )
            )
        ).toHaveLength(1);
        consoleError.mockRestore();
    });

    it('drops the second read when the playlist was switched during the pause', async () => {
        dataSource.getCategories.mockResolvedValue([{ category_id: 'x' }]);
        await store.reloadCategories();

        useFakeTimersFromHere();
        dataSource.getCategories.mockClear();
        dataSource.getCategories.mockRejectedValue(new Error('db'));
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const reloading = store.reloadCategories();
        await jest.advanceTimersByTimeAsync(0);
        // The first read failed and its pause is pending: the switch below
        // happens during the pause, so only the check after it can stop the read.
        expect(dataSource.getCategories).toHaveBeenCalledTimes(3);
        expect(jest.getTimerCount()).toBe(1);
        store.switchPlaylist('playlist-b');
        dataSource.getCategories.mockResolvedValue([{ category_id: 'stale' }]);
        await jest.advanceTimersByTimeAsync(RELOAD_RETRY_MS);
        await reloading;
        expect(jest.getTimerCount()).toBe(0);

        expect(dataSource.getCategories).toHaveBeenCalledTimes(3);
        expect(store.liveCategories()).toEqual([{ category_id: 'x' }]);
        expect(store.vodCategories()).toEqual([{ category_id: 'x' }]);
        expect(store.serialCategories()).toEqual([{ category_id: 'x' }]);
        expect(
            consoleError.mock.calls.filter((call) =>
                call.some((arg) =>
                    String(arg).includes('Error reloading categories')
                )
            )
        ).toHaveLength(1);
        consoleError.mockRestore();
    });

    // 3R-RELECTURE-RATEE-VIDE-CATEGORIES: a caller that moved on during the
    // pause stops the second category read.
    it('does not read the categories again once the caller moved on during the pause', async () => {
        dataSource.getCategories.mockResolvedValue([{ category_id: 'x' }]);
        await store.reloadCategories();

        useFakeTimersFromHere();
        dataSource.getCategories.mockClear();
        dataSource.getCategories.mockRejectedValue(new Error('db'));
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        let wanted = true;
        const reloading = store.reloadCategories(() => wanted);
        await jest.advanceTimersByTimeAsync(0);
        // The first read failed and its pause is pending: the caller moves
        // on during the pause, so only the check after it can stop the read.
        expect(dataSource.getCategories).toHaveBeenCalledTimes(3);
        expect(jest.getTimerCount()).toBe(1);
        wanted = false;
        dataSource.getCategories.mockResolvedValue([{ category_id: 'stale' }]);
        await jest.advanceTimersByTimeAsync(RELOAD_RETRY_MS);
        await reloading;
        expect(jest.getTimerCount()).toBe(0);

        expect(dataSource.getCategories).toHaveBeenCalledTimes(3);
        expect(store.liveCategories()).toEqual([{ category_id: 'x' }]);
        expect(store.vodCategories()).toEqual([{ category_id: 'x' }]);
        expect(store.serialCategories()).toEqual([{ category_id: 'x' }]);
        expect(
            consoleError.mock.calls.filter((call) =>
                call.some((arg) =>
                    String(arg).includes('Error reloading categories')
                )
            )
        ).toHaveLength(1);
        consoleError.mockRestore();
    });

    // 3R-RELECTURE-RATEE-VIDE-CATEGORIES: a reload asked during another one's
    // pause publishes at once; the paused one's second read, made after it,
    // publishes last.
    it('publishes a reload asked during the pause, then the later second read', async () => {
        dataSource.getCategories.mockResolvedValue([{ category_id: 'x' }]);
        await store.reloadCategories();

        useFakeTimersFromHere();
        dataSource.getCategories.mockClear();
        dataSource.getCategories
            .mockRejectedValueOnce(new Error('db'))
            .mockResolvedValue([{ category_id: 'y' }]);
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const first = store.reloadCategories();
        await jest.advanceTimersByTimeAsync(0);
        expect(dataSource.getCategories).toHaveBeenCalledTimes(3);
        expect(jest.getTimerCount()).toBe(1);
        expect(store.liveCategories()).toEqual([{ category_id: 'x' }]);
        expect(store.vodCategories()).toEqual([{ category_id: 'x' }]);
        expect(store.serialCategories()).toEqual([{ category_id: 'x' }]);

        await store.reloadCategories();
        expect(dataSource.getCategories).toHaveBeenCalledTimes(6);
        expect(store.liveCategories()).toEqual([{ category_id: 'y' }]);
        expect(store.vodCategories()).toEqual([{ category_id: 'y' }]);
        expect(store.serialCategories()).toEqual([{ category_id: 'y' }]);
        expect(jest.getTimerCount()).toBe(1);

        dataSource.getCategories.mockResolvedValue([{ category_id: 'z' }]);
        await jest.advanceTimersByTimeAsync(RELOAD_RETRY_MS);
        await first;
        expect(jest.getTimerCount()).toBe(0);

        expect(dataSource.getCategories).toHaveBeenCalledTimes(9);
        expect(store.liveCategories()).toEqual([{ category_id: 'z' }]);
        expect(store.vodCategories()).toEqual([{ category_id: 'z' }]);
        expect(store.serialCategories()).toEqual([{ category_id: 'z' }]);
        expect(
            consoleError.mock.calls.filter((call) =>
                call.some((arg) =>
                    String(arg).includes('Error reloading categories')
                )
            )
        ).toHaveLength(1);
        consoleError.mockRestore();
    });

    // 3R-RELECTURE-RATEE-VIDE-LISTES: a failed cached reload keeps the
    // type's rows on screen and reads once more after a pause, like the
    // categories; the other types reload all the same.
    it('keeps the rows of a type whose cached reload fails twice and lets the others reload', async () => {
        dataSource.getContent.mockResolvedValue([{ xtream_id: 1 }]);
        await store.initializeContent();
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        useFakeTimersFromHere();
        dataSource.getContent.mockClear();
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: ContentType) =>
                type === 'movie'
                    ? Promise.reject(new Error('db'))
                    : Promise.resolve([{ xtream_id: 2 }])
        );
        const reloading = store.reloadCachedContent();
        await jest.advanceTimersByTimeAsync(RELOAD_RETRY_MS);
        // Checked before awaiting: a longer pause fails here, not on
        // jest's timeout.
        expect(jest.getTimerCount()).toBe(0);
        expect(readsOf('movie')).toBe(2);
        await reloading;

        expect(readsOf('live')).toBe(1);
        expect(readsOf('series')).toBe(1);
        expect(store.vodStreams()).toEqual([{ xtream_id: 1 }]);
        expect(store.vodStreamsPlaylistId()).toBe(TEST_PLAYLIST.id);
        expect(store.liveStreams()).toEqual([{ xtream_id: 2 }]);
        expect(store.serialStreams()).toEqual([{ xtream_id: 2 }]);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        expect(logged(consoleError, 'Error reloading VOD streams')).toBe(2);
        expect(consoleError).toHaveBeenCalledTimes(2);
        consoleError.mockRestore();
    });

    it('reads a type once more after a failed cached reload and shows its new rows', async () => {
        dataSource.getContent.mockResolvedValue([{ xtream_id: 1 }]);
        await store.initializeContent();
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        useFakeTimersFromHere();
        dataSource.getContent.mockClear();
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        // Cleared so that only the reload can set the films' owner again.
        patchState(unprotected(store), { vodStreamsPlaylistId: null });

        let movieReads = 0;
        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: ContentType) => {
                if (type !== 'movie') {
                    return Promise.resolve([{ xtream_id: 2 }]);
                }
                movieReads += 1;
                return movieReads === 1
                    ? Promise.reject(new Error('db'))
                    : Promise.resolve([{ xtream_id: 3 }]);
            }
        );
        const reloading = store.reloadCachedContent();
        await jest.advanceTimersByTimeAsync(0);
        // The first film read failed (logged) and its pause is pending: the
        // channels are already published, the old film rows stay, and the
        // series wait for the films.
        expect(readsOf('movie')).toBe(1);
        expect(logged(consoleError, 'Error reloading VOD streams')).toBe(1);
        expect(consoleError).toHaveBeenCalledTimes(1);
        expect(readsOf('live')).toBe(1);
        expect(store.liveStreams()).toEqual([{ xtream_id: 2 }]);
        expect(readsOf('series')).toBe(0);
        expect(store.vodStreams()).toEqual([{ xtream_id: 1 }]);
        expect(store.vodStreamsPlaylistId()).toBeNull();

        await jest.advanceTimersByTimeAsync(RELOAD_RETRY_MS - 1);
        expect(readsOf('movie')).toBe(1);
        expect(store.vodStreams()).toEqual([{ xtream_id: 1 }]);
        expect(readsOf('series')).toBe(0);
        expect(store.vodStreamsPlaylistId()).toBeNull();
        await jest.advanceTimersByTimeAsync(1);
        // Checked before awaiting: a longer pause fails here, not on
        // jest's timeout.
        expect(jest.getTimerCount()).toBe(0);
        expect(readsOf('movie')).toBe(2);
        await reloading;

        expect(store.vodStreams()).toEqual([{ xtream_id: 3 }]);
        expect(store.vodStreamsPlaylistId()).toBe(TEST_PLAYLIST.id);
        expect(store.serialStreams()).toEqual([{ xtream_id: 2 }]);
        expect(readsOf('live')).toBe(1);
        expect(readsOf('series')).toBe(1);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        expect(logged(consoleError, 'Error reloading VOD streams')).toBe(1);
        expect(consoleError).toHaveBeenCalledTimes(1);
        consoleError.mockRestore();
    });

    it('does not read a type again once its playlist was switched during the pause', async () => {
        dataSource.getContent.mockResolvedValue([{ xtream_id: 1 }]);
        await store.initializeContent();
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        useFakeTimersFromHere();
        dataSource.getContent.mockClear();
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const pause = jest.spyOn(globalThis, 'setTimeout');

        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: ContentType) =>
                type === 'movie'
                    ? Promise.reject(new Error('db'))
                    : Promise.resolve([{ xtream_id: 2 }])
        );
        const reloading = store.reloadCachedContent();
        await jest.advanceTimersByTimeAsync(0);
        expect(readsOf('movie')).toBe(1);
        // The failure is handled (logged by readWithOneRetry), so its pause
        // has started: the stillWanted() check and the setTimeout run in
        // the same turn as the log.
        expect(logged(consoleError, 'Error reloading VOD streams')).toBe(1);
        expect(pause).toHaveBeenCalledWith(
            expect.any(Function),
            RELOAD_RETRY_MS
        );
        store.switchPlaylist('playlist-b');
        await jest.advanceTimersByTimeAsync(RELOAD_RETRY_MS);
        await reloading;

        expect(jest.getTimerCount()).toBe(0);
        expect(readsOf('movie')).toBe(1);
        expect(readsOf('series')).toBe(0);
        expect(readsOf('live')).toBe(1);
        expect(store.liveStreams()).toEqual([{ xtream_id: 2 }]);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        expect(store.vodStreams()).toEqual([{ xtream_id: 1 }]);
        expect(store.serialStreams()).toEqual([{ xtream_id: 1 }]);
        expect(logged(consoleError, 'Error reloading VOD streams')).toBe(1);
        expect(consoleError).toHaveBeenCalledTimes(1);
        consoleError.mockRestore();
        pause.mockRestore();
    });

    it('does not read a type again once the caller moved on during the pause', async () => {
        dataSource.getContent.mockResolvedValue([{ xtream_id: 1 }]);
        await store.initializeContent();
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        useFakeTimersFromHere();
        dataSource.getContent.mockClear();
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const pause = jest.spyOn(globalThis, 'setTimeout');

        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: ContentType) =>
                type === 'movie'
                    ? Promise.reject(new Error('db'))
                    : Promise.resolve([{ xtream_id: 2 }])
        );
        let wanted = true;
        const reloading = store.reloadCachedContent(() => wanted);
        await jest.advanceTimersByTimeAsync(0);
        expect(readsOf('movie')).toBe(1);
        // The failure is handled (logged by readWithOneRetry), so its pause
        // has started: the stillWanted() check and the setTimeout run in
        // the same turn as the log.
        expect(logged(consoleError, 'Error reloading VOD streams')).toBe(1);
        expect(pause).toHaveBeenCalledWith(
            expect.any(Function),
            RELOAD_RETRY_MS
        );
        wanted = false;
        await jest.advanceTimersByTimeAsync(RELOAD_RETRY_MS);
        await reloading;

        expect(jest.getTimerCount()).toBe(0);
        expect(readsOf('movie')).toBe(1);
        expect(readsOf('series')).toBe(0);
        expect(readsOf('live')).toBe(1);
        expect(store.liveStreams()).toEqual([{ xtream_id: 2 }]);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        expect(store.vodStreams()).toEqual([{ xtream_id: 1 }]);
        expect(store.serialStreams()).toEqual([{ xtream_id: 1 }]);
        expect(logged(consoleError, 'Error reloading VOD streams')).toBe(1);
        expect(consoleError).toHaveBeenCalledTimes(1);
        consoleError.mockRestore();
        pause.mockRestore();
    });

    it('keeps the channels of a live reload that fails twice', async () => {
        dataSource.getContent.mockResolvedValue([{ xtream_id: 1 }]);
        await store.initializeContent();
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        useFakeTimersFromHere();
        dataSource.getContent.mockClear();
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: ContentType) =>
                type === 'live'
                    ? Promise.reject(new Error('db'))
                    : Promise.resolve([{ xtream_id: 2 }])
        );
        const reloading = store.reloadCachedContent();
        await jest.advanceTimersByTimeAsync(RELOAD_RETRY_MS);
        await reloading;

        expect(jest.getTimerCount()).toBe(0);
        expect(readsOf('live')).toBe(2);
        expect(readsOf('movie')).toBe(1);
        expect(readsOf('series')).toBe(1);
        expect(store.liveStreams()).toEqual([{ xtream_id: 1 }]);
        expect(store.vodStreams()).toEqual([{ xtream_id: 2 }]);
        expect(store.serialStreams()).toEqual([{ xtream_id: 2 }]);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        expect(logged(consoleError, 'Error reloading live streams')).toBe(2);
        expect(consoleError).toHaveBeenCalledTimes(2);
        consoleError.mockRestore();
    });

    it('keeps the series of a series reload that fails twice', async () => {
        dataSource.getContent.mockResolvedValue([{ xtream_id: 1 }]);
        await store.initializeContent();
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        useFakeTimersFromHere();
        dataSource.getContent.mockClear();
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: ContentType) =>
                type === 'series'
                    ? Promise.reject(new Error('db'))
                    : Promise.resolve([{ xtream_id: 2 }])
        );
        const reloading = store.reloadCachedContent();
        await jest.advanceTimersByTimeAsync(RELOAD_RETRY_MS);
        await reloading;

        expect(jest.getTimerCount()).toBe(0);
        expect(readsOf('series')).toBe(2);
        expect(readsOf('live')).toBe(1);
        expect(readsOf('movie')).toBe(1);
        expect(store.liveStreams()).toEqual([{ xtream_id: 2 }]);
        expect(store.serialStreams()).toEqual([{ xtream_id: 1 }]);
        expect(store.serialStreamsPlaylistId()).toBe(TEST_PLAYLIST.id);
        expect(store.vodStreams()).toEqual([{ xtream_id: 2 }]);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        expect(logged(consoleError, 'Error reloading series')).toBe(2);
        expect(consoleError).toHaveBeenCalledTimes(2);
        consoleError.mockRestore();
    });

    // An account being deleted fetches nothing more: the reload stops,
    // without the second read nor the types after it.
    it('reads nothing more once its account is being deleted during the pause', async () => {
        dataSource.getContent.mockResolvedValue([{ xtream_id: 1 }]);
        await store.initializeContent();
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        useFakeTimersFromHere();
        dataSource.getContent.mockClear();
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: ContentType) =>
                type === 'live'
                    ? Promise.reject(new Error('db'))
                    : Promise.resolve([{ xtream_id: 2 }])
        );
        const reloading = store.reloadCachedContent();
        await jest.advanceTimersByTimeAsync(0);
        expect(readsOf('live')).toBe(1);
        expect(logged(consoleError, 'Error reloading live streams')).toBe(1);
        TestBed.inject(SourceActivityService).setLeaving(
            TEST_PLAYLIST.id,
            true
        );
        await jest.advanceTimersByTimeAsync(RELOAD_RETRY_MS);
        await reloading;

        expect(jest.getTimerCount()).toBe(0);
        expect(readsOf('live')).toBe(1);
        expect(readsOf('movie')).toBe(0);
        expect(readsOf('series')).toBe(0);
        expect(store.liveStreams()).toEqual([{ xtream_id: 1 }]);
        expect(store.vodStreams()).toEqual([{ xtream_id: 1 }]);
        expect(store.serialStreams()).toEqual([{ xtream_id: 1 }]);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        expect(logged(consoleError, 'Error reloading live streams')).toBe(1);
        expect(consoleError).toHaveBeenCalledTimes(1);
        consoleError.mockRestore();
    });

    // An account marked as being deleted during a read that succeeds: the
    // rows read are dropped and no other type is read.
    it('neither publishes nor reads more once its account is being deleted during a read', async () => {
        dataSource.getContent.mockResolvedValue([{ xtream_id: 1 }]);
        await store.initializeContent();
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        useFakeTimersFromHere();
        dataSource.getContent.mockClear();
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        const live = createDeferred<unknown[]>();
        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: ContentType) =>
                type === 'live'
                    ? live.promise
                    : Promise.resolve([{ xtream_id: 2 }])
        );
        const reloading = store.reloadCachedContent();
        await jest.advanceTimersByTimeAsync(0);
        expect(readsOf('live')).toBe(1);
        TestBed.inject(SourceActivityService).setLeaving(
            TEST_PLAYLIST.id,
            true
        );
        live.resolve([{ xtream_id: 2 }]);
        await jest.advanceTimersByTimeAsync(0);
        await reloading;

        expect(jest.getTimerCount()).toBe(0);
        expect(readsOf('live')).toBe(1);
        expect(readsOf('movie')).toBe(0);
        expect(readsOf('series')).toBe(0);
        expect(store.liveStreams()).toEqual([{ xtream_id: 1 }]);
        expect(store.vodStreams()).toEqual([{ xtream_id: 1 }]);
        expect(store.serialStreams()).toEqual([{ xtream_id: 1 }]);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        // A deletion is not an error: nothing is logged.
        expect(consoleError).not.toHaveBeenCalled();
        consoleError.mockRestore();
    });

    // A reload asked during another one's pause publishes at once; the
    // paused one's second read, made after it, publishes last.
    it('publishes a cached reload asked during the pause, then the later second read', async () => {
        dataSource.getContent.mockResolvedValue([{ xtream_id: 1 }]);
        await store.initializeContent();
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        useFakeTimersFromHere();
        dataSource.getContent.mockClear();
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        let movieReads = 0;
        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: ContentType) => {
                if (type !== 'movie') {
                    return Promise.resolve([{ xtream_id: 2 }]);
                }
                movieReads += 1;
                return movieReads === 1
                    ? Promise.reject(new Error('db'))
                    : Promise.resolve([{ xtream_id: movieReads + 1 }]);
            }
        );
        const first = store.reloadCachedContent();
        await jest.advanceTimersByTimeAsync(0);
        const second = store.reloadCachedContent();
        await jest.advanceTimersByTimeAsync(0);
        expect(store.vodStreams()).toEqual([{ xtream_id: 3 }]);
        expect(readsOf('movie')).toBe(2);
        expect(readsOf('series')).toBe(1);

        await jest.advanceTimersByTimeAsync(RELOAD_RETRY_MS);
        await Promise.all([first, second]);

        expect(jest.getTimerCount()).toBe(0);
        expect(readsOf('movie')).toBe(3);
        expect(readsOf('live')).toBe(2);
        expect(readsOf('series')).toBe(2);
        expect(store.vodStreams()).toEqual([{ xtream_id: 4 }]);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        expect(store.liveStreams()).toEqual([{ xtream_id: 2 }]);
        expect(store.serialStreams()).toEqual([{ xtream_id: 2 }]);
        expect(logged(consoleError, 'Error reloading VOD streams')).toBe(1);
        expect(consoleError).toHaveBeenCalledTimes(1);
        consoleError.mockRestore();
    });

    // The state is read live: a type sent back to loading during the pause
    // (its account reopened) is left to its load.
    it('does not read a type again once it went back to loading during the pause', async () => {
        dataSource.getContent.mockResolvedValue([{ xtream_id: 1 }]);
        await store.initializeContent();
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        useFakeTimersFromHere();
        dataSource.getContent.mockClear();
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        let movieReads = 0;
        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: ContentType) => {
                if (type !== 'movie') {
                    return Promise.resolve([{ xtream_id: 2 }]);
                }
                movieReads += 1;
                return movieReads === 1
                    ? Promise.reject(new Error('db'))
                    : Promise.resolve([{ xtream_id: 3 }]);
            }
        );
        const reloading = store.reloadCachedContent();
        await jest.advanceTimersByTimeAsync(0);
        expect(readsOf('movie')).toBe(1);
        expect(logged(consoleError, 'Error reloading VOD streams')).toBe(1);
        patchState(unprotected(store), {
            contentLoadStateByType: {
                ...store.contentLoadStateByType(),
                vod: 'loading',
            },
        });
        await jest.advanceTimersByTimeAsync(RELOAD_RETRY_MS);
        await reloading;

        expect(jest.getTimerCount()).toBe(0);
        expect(readsOf('movie')).toBe(1);
        expect(readsOf('live')).toBe(1);
        expect(store.vodStreams()).toEqual([{ xtream_id: 1 }]);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'loading',
            series: 'ready',
        });
        expect(store.liveStreams()).toEqual([{ xtream_id: 2 }]);
        expect(logged(consoleError, 'Error reloading VOD streams')).toBe(1);
        expect(consoleError).toHaveBeenCalledTimes(1);
        expect(readsOf('series')).toBe(1);
        expect(store.serialStreams()).toEqual([{ xtream_id: 2 }]);
        consoleError.mockRestore();
    });

    // A type sent back to loading during its own read is not published;
    // one sent back before its turn is not read.
    it('neither publishes a type sent back to loading during its read nor reads one sent back before its turn', async () => {
        dataSource.getContent.mockResolvedValue([{ xtream_id: 1 }]);
        await store.initializeContent();
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        useFakeTimersFromHere();
        dataSource.getContent.mockClear();

        const live = createDeferred<unknown[]>();
        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: ContentType) =>
                type === 'live'
                    ? live.promise
                    : Promise.resolve([{ xtream_id: 2 }])
        );
        const reloading = store.reloadCachedContent();
        await jest.advanceTimersByTimeAsync(0);
        expect(readsOf('live')).toBe(1);
        patchState(unprotected(store), {
            contentLoadStateByType: {
                live: 'loading',
                vod: 'loading',
                series: 'ready',
            },
        });
        live.resolve([{ xtream_id: 2 }]);
        await jest.advanceTimersByTimeAsync(0);
        await reloading;

        expect(store.liveStreams()).toEqual([{ xtream_id: 1 }]);
        expect(jest.getTimerCount()).toBe(0);
        expect(readsOf('movie')).toBe(0);
        expect(store.vodStreams()).toEqual([{ xtream_id: 1 }]);
        expect(readsOf('series')).toBe(1);
        expect(store.serialStreams()).toEqual([{ xtream_id: 2 }]);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'loading',
            vod: 'loading',
            series: 'ready',
        });
    });

    it('drops reloads whose playlist was switched away while they read', async () => {
        dataSource.getCategories.mockResolvedValue([{ category_id: 'a' }]);
        dataSource.getContent.mockResolvedValue([{ xtream_id: 1 }]);
        await store.initializeContent();

        const categories = createDeferred<unknown[]>();
        const content = createDeferred<unknown[]>();
        dataSource.getCategories.mockReturnValue(categories.promise);
        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: ContentType) =>
                type === 'live'
                    ? content.promise
                    : Promise.reject(new Error('db'))
        );
        const reloadingCategories = store.reloadCategories();
        const reloadingContent = store.reloadCachedContent();
        store.switchPlaylist('playlist-b');
        categories.resolve([{ category_id: 'stale' }]);
        content.resolve([{ xtream_id: 99 }]);
        await reloadingCategories;
        await reloadingContent;

        expect(store.liveCategories()).toEqual([{ category_id: 'a' }]);
        expect(store.liveStreams()).toEqual([{ xtream_id: 1 }]);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
    });
});
