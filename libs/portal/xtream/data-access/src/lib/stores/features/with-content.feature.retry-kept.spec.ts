import { TestBed } from '@angular/core/testing';
import { PortalStatusType } from '../../xtream-state';
import { RETURN_COUNTS_FOR_MS } from './ask-catalog-after-return';
import {
    createContentTestProviders,
    createContentTestStore,
    createDeferred,
    createPendingRestoreServiceMock,
    PENDING_RESTORE_STATE,
    waitForCondition,
} from './with-content.feature.spec-helpers';

jest.mock('@iptvnator/portal/shared/util', () => ({
    createLogger: () => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

type StreamType = 'live' | 'movie' | 'series';

let checkPortalStatusMock: jest.Mock<Promise<PortalStatusType>, []>;

const TestContentStore = createContentTestStore(() => checkPortalStatusMock());

const LIVE = [{ stream_id: 1, name: 'Chaîne' }];
const MOVIES = [{ stream_id: 2, name: 'Film' }];
const SERIES = [{ series_id: 3, name: 'Série' }];
const ROWS: Record<StreamType, unknown[]> = {
    live: LIVE,
    movie: MOVIES,
    series: SERIES,
};

// 3R-HORS-LIGNE-RETOUR-AUTRE-PAGE-F1 (fenêtre 1, 14 Dec 2026): the first load
// reads the channels, the films, then the series; the network dropped before
// the series. Its retry set every type back to 'loading' and asked the
// provider for all of them again (Films blinked to its loading screen, and the
// PWA downloaded the whole film catalog again); and the network back was heard
// only from the section showing the error. The retry now keeps what loaded,
// and the store hears the network back from every page.
describe('withContent retry of a load that failed after some types', () => {
    let store: InstanceType<typeof TestContentStore>;
    let seriesFails: boolean;
    let dataSource: {
        getCategories: jest.Mock;
        getCachedCategories: jest.Mock;
        getContent: jest.Mock;
        getCachedContent: jest.Mock;
        hasCategories: jest.Mock;
        hasContent: jest.Mock;
        forgetMissingLists: jest.Mock;
        restoreUserData: jest.Mock;
    };
    let pendingRestoreService: ReturnType<
        typeof createPendingRestoreServiceMock
    >;

    const askedContent = (): StreamType[] =>
        dataSource.getContent.mock.calls.map((call) => call[2] as StreamType);
    const askedCategories = (): string[] =>
        dataSource.getCategories.mock.calls.map((call) => call[2] as string);

    async function failAfterTheFilms(): Promise<void> {
        await store.initializeContent();
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'error',
        });
        expect(store.contentInitBlockReason()).toBe('error');
        dataSource.getContent.mockClear();
        dataSource.getCategories.mockClear();
        checkPortalStatusMock.mockClear();
    }

    beforeEach(() => {
        localStorage.clear();
        seriesFails = true;
        let operationCounter = 0;
        dataSource = {
            getCategories: jest
                .fn()
                .mockImplementation(
                    (
                        _playlistId: string,
                        _credentials: unknown,
                        type: string
                    ) => Promise.resolve([{ category_id: `${type}-1` }])
                ),
            getCachedCategories: jest.fn().mockResolvedValue([]),
            getContent: jest
                .fn()
                .mockImplementation(
                    (
                        _playlistId: string,
                        _credentials: unknown,
                        type: StreamType
                    ) =>
                        type === 'series' && seriesFails
                            ? Promise.reject(
                                  new Error('net::ERR_INTERNET_DISCONNECTED')
                              )
                            : Promise.resolve(ROWS[type])
                ),
            getCachedContent: jest.fn().mockResolvedValue([]),
            hasCategories: jest.fn().mockResolvedValue(false),
            hasContent: jest.fn().mockResolvedValue(false),
            forgetMissingLists: jest.fn(),
            restoreUserData: jest.fn().mockResolvedValue(undefined),
        };
        pendingRestoreService = createPendingRestoreServiceMock();
        checkPortalStatusMock = jest.fn().mockResolvedValue('active');

        TestBed.configureTestingModule({
            providers: createContentTestProviders(TestContentStore, {
                dataSource,
                databaseService: {
                    cancelOperation: jest.fn().mockResolvedValue(true),
                    clearXtreamImportCache: jest.fn().mockResolvedValue(true),
                    createOperationId: jest
                        .fn()
                        .mockImplementation((prefix?: string) => {
                            operationCounter += 1;
                            return `${prefix ?? 'db-op'}-${operationCounter}`;
                        }),
                    // Never a warm start: each type is asked to the provider.
                    getXtreamImportStatus: jest.fn().mockResolvedValue(null),
                    setXtreamImportStatus: jest.fn().mockResolvedValue(true),
                    supportsDbOperationCancellation: jest
                        .fn()
                        .mockReturnValue(true),
                },
                xtreamApiService: {
                    cancelSession: jest.fn().mockResolvedValue(true),
                },
                pendingRestoreService,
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
        localStorage.clear();
    });

    it('keeps the films on screen and asks the provider for the series only', async () => {
        await failAfterTheFilms();
        seriesFails = false;
        const series = createDeferred<unknown[]>();
        let statesWhileSeriesLoad: unknown = null;
        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: StreamType) => {
                if (type !== 'series') return Promise.resolve(ROWS[type]);
                statesWhileSeriesLoad = store.contentLoadStateByType();
                return series.promise;
            }
        );

        const retry = store.retryContentInitialization();
        await waitForCondition(() => statesWhileSeriesLoad !== null);

        // Films never went back to its loading screen, nor its rows away.
        expect(statesWhileSeriesLoad).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'loading',
        });
        expect(store.vodStreams()).toEqual(MOVIES);
        expect(store.liveStreams()).toEqual(LIVE);
        expect(store.vodCategories()).toEqual([{ category_id: 'vod-1' }]);

        series.resolve(SERIES);
        await retry;

        expect(askedContent()).toEqual(['series']);
        expect(askedCategories()).toEqual(['series']);
        expect(store.serialStreams()).toEqual(SERIES);
        expect(store.serialCategories()).toEqual([{ category_id: 'series-1' }]);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        expect(store.isContentInitialized()).toBe(true);
        expect(store.contentInitBlockReason()).toBeNull();
    });

    it('keeps the films through a retry that fails again', async () => {
        await failAfterTheFilms();

        await store.retryContentInitialization();

        expect(askedContent()).toEqual(['series']);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'error',
        });
        expect(store.vodStreams()).toEqual(MOVIES);
        expect(store.contentInitBlockReason()).toBe('error');

        dataSource.getContent.mockClear();
        seriesFails = false;
        await store.retryContentInitialization();

        expect(askedContent()).toEqual(['series']);
        expect(store.contentLoadStateByType().series).toBe('ready');
    });

    it('asks again for every type once the account changed', async () => {
        await failAfterTheFilms();
        seriesFails = false;
        store.switchPlaylist('playlist-2');

        await store.retryContentInitialization();

        expect(askedContent()).toEqual(['live', 'movie', 'series']);
    });

    it('reads again, once the series loaded, the rows a reload withheld', async () => {
        const categories = createDeferred<unknown[]>();
        dataSource.getCategories.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: string) =>
                type === 'live'
                    ? categories.promise
                    : Promise.resolve([{ category_id: `${type}-1` }])
        );
        const load = store.initializeContent();
        await waitForCondition(() => askedCategories().length === 3);
        // « Français seulement » changed during the load: the rows it
        // publishes are withheld until a load succeeds.
        await store.reloadCachedContent();
        categories.resolve([]);
        await load;
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'error',
        });
        expect(store.vodStreams()).toEqual([]);
        dataSource.getContent.mockClear();
        seriesFails = false;

        await store.retryContentInitialization();

        // The import asked the series only; the withheld rows were read
        // again after it, with the series (`reloadCachedContent`).
        expect(askedContent()[0]).toBe('series');
        expect(askedContent().slice(1).sort()).toEqual([
            'live',
            'movie',
            'series',
        ]);
        expect(store.liveStreams()).toEqual(LIVE);
        expect(store.vodStreams()).toEqual(MOVIES);
        expect(store.serialStreams()).toEqual(SERIES);
    });

    it('asks again for a loaded type no longer ready', async () => {
        await failAfterTheFilms();
        // The route sent Films back to loading meanwhile.
        store.prepareContentLoading('vod');
        expect(store.contentLoadStateByType().vod).toBe('loading');
        seriesFails = false;

        await store.retryContentInitialization();

        expect(askedContent()).toEqual(['movie', 'series']);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
    });

    it('forgets the failed load once the account is left', async () => {
        await failAfterTheFilms();
        store.resetContent();
        // Back on the account, Films read from its saved catalog.
        await store.hydrateCachedContent('vod');
        expect(store.contentLoadStateByType().vod).toBe('ready');
        seriesFails = false;

        await store.retryContentInitialization();

        expect(askedContent()).toEqual(['live', 'movie', 'series']);
    });

    // DEFAUT-FILMS-VIDE-AU-RETOUR-D-INTERNET-F3 (24 Dec 2026).
    it('loads the sections never read once the provider answers, beside the one shown', async () => {
        // Opened without the network: Direct's saved lists alone were read.
        dataSource.getCachedContent.mockImplementation(
            (_playlistId: string, type: StreamType) =>
                Promise.resolve(ROWS[type])
        );
        await store.hydrateCachedContent('live');
        expect(store.isContentInitialized()).toBe(true);
        expect(store.contentLoadStateByType().vod).toBe('idle');
        seriesFails = false;
        const films = createDeferred<unknown[]>();
        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: StreamType) =>
                type === 'movie' ? films.promise : Promise.resolve(ROWS[type])
        );

        // The provider is back and Films opens (the route's own call).
        const load = store.initializeContent();
        await waitForCondition(() => askedContent().includes('movie'));
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'loading',
            series: 'loading',
        });
        expect(store.liveStreams()).toEqual(LIVE);
        expect(store.isContentInitialized()).toBe(false);
        films.resolve(MOVIES);
        await load;

        expect(store.vodStreams()).toEqual(MOVIES);
        expect(store.serialStreams()).toEqual(SERIES);
        expect(store.isContentInitialized()).toBe(true);
        expect(askedContent()).toEqual(['movie', 'series']);

        // Every section has its lists: opening another asks nothing.
        await store.initializeContent();
        expect(askedContent()).toEqual(['movie', 'series']);
    });

    // DEFAUT-TEL-LISTE-DU-PC-JAMAIS-REPRISE-F3: the provider still down, the
    // PC's lists come since the error: the button takes them.
    it('looks again for the lists not found, the provider still out of reach', async () => {
        checkPortalStatusMock.mockResolvedValue('unavailable');
        store.setContentInitBlockReason('unavailable');
        await store.retryContentInitialization();
        expect(store.contentInitBlockReason()).toBe('unavailable');

        dataSource.forgetMissingLists.mockClear();
        dataSource.forgetMissingLists.mockImplementation(() => {
            dataSource.hasContent.mockResolvedValue(true);
            dataSource.hasCategories.mockResolvedValue(true);
            dataSource.getCachedContent.mockImplementation(
                (_playlistId: string, type: StreamType) =>
                    Promise.resolve(ROWS[type])
            );
        });
        await store.retryContentInitialization();

        expect(dataSource.forgetMissingLists.mock.calls).toEqual([
            ['playlist-1'],
        ]);
        expect(store.contentInitBlockReason()).toBeNull();
        expect(store.vodStreams()).toEqual(MOVIES);
        expect(askedContent()).toEqual([]);
    });

    it('asks again for every type after a load that read a parked restore', async () => {
        pendingRestoreService.getOrThrow.mockReturnValue(PENDING_RESTORE_STATE);
        await store.initializeContent();
        expect(store.contentLoadStateByType().vod).toBe('ready');
        dataSource.getContent.mockClear();
        seriesFails = false;

        await store.retryContentInitialization();

        expect(askedContent()).toEqual(['live', 'movie', 'series']);
    });

    describe('the network back', () => {
        const online = () => window.dispatchEvent(new Event('online'));

        it('loads the failed type by itself, from any page', async () => {
            await failAfterTheFilms();
            seriesFails = false;

            online();
            await waitForCondition(
                () => store.contentLoadStateByType().series === 'ready'
            );

            expect(checkPortalStatusMock).toHaveBeenCalledTimes(1);
            expect(askedContent()).toEqual(['series']);
            expect(store.serialStreams()).toEqual(SERIES);
            expect(store.contentInitBlockReason()).toBeNull();
        });

        it('asks again for a provider out of reach', async () => {
            store.setContentInitBlockReason('unavailable');

            online();
            await waitForCondition(
                () => checkPortalStatusMock.mock.calls.length > 0
            );

            expect(checkPortalStatusMock).toHaveBeenCalledTimes(1);
        });

        it.each([
            'cancelled',
            'expired',
            'inactive',
            'response-too-large',
        ] as const)(
            'never asks again by itself for the %s verdict',
            async (reason) => {
                store.setContentInitBlockReason(reason);

                online();
                await new Promise((resolve) => setTimeout(resolve, 0));

                expect(checkPortalStatusMock).not.toHaveBeenCalled();
                expect(dataSource.getContent).not.toHaveBeenCalled();
            }
        );

        // DEFAUT-FILMS-VIDE-AU-RETOUR-D-INTERNET-F3: no click either.
        it('beside saved lists, asks the provider, then loads what is missing', async () => {
            dataSource.getCachedContent.mockResolvedValue(LIVE);
            await store.hydrateCachedContent('live');
            checkPortalStatusMock.mockResolvedValue('unavailable');
            await store.checkPortalStatus();
            seriesFails = false;

            // Still out of reach: the lists shown stay, nothing is blocked.
            online();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(checkPortalStatusMock).toHaveBeenCalledTimes(2);
            expect(store.contentInitBlockReason()).toBeNull();
            expect(store.contentLoadStateByType().live).toBe('ready');
            expect(askedContent()).toEqual([]);

            checkPortalStatusMock.mockResolvedValue('active');
            online();
            await waitForCondition(
                () => store.contentLoadStateByType().series === 'ready'
            );
            expect(askedContent()).toEqual(['movie', 'series']);
            expect(store.vodStreams()).toEqual(MOVIES);

            // It answers: the next time the network blinks asks nothing.
            online();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(checkPortalStatusMock).toHaveBeenCalledTimes(3);
        });

        // DEFAUT-CATALOGUE-RETOUR-RESEAU-UNE-FOIS-F1: one ask, and that one
        // lost, « injoignable » stayed until a click.
        it('asks again soon after while the lists are missing, a load the return cut included, then leaves the provider alone', async () => {
            jest.useFakeTimers();
            const onLine = jest.spyOn(navigator, 'onLine', 'get');
            let back = 0;
            const askedAt: number[] = [];
            const answer = (
                status: PortalStatusType | Promise<PortalStatusType>
            ) =>
                checkPortalStatusMock.mockImplementation(() => {
                    askedAt.push(Date.now() - back);
                    return Promise.resolve(status);
                });
            const blink = () => {
                onLine.mockReturnValue(false);
                window.dispatchEvent(new Event('offline'));
                onLine.mockReturnValue(true);
                askedAt.length = 0;
                back = Date.now();
                online();
            };
            try {
                // The first load is under way at the return: it fails after.
                answer('unavailable');
                blink();
                await jest.advanceTimersByTimeAsync(500);
                expect(askedAt).toEqual([]);
                store.setContentInitBlockReason('unavailable');
                TestBed.tick();
                // A box that restarts: its Internet comes minutes later.
                await jest.advanceTimersByTimeAsync(2 * RETURN_COUNTS_FOR_MS);
                expect(askedAt).toEqual([
                    1_500,
                    3_500,
                    ...Array.from({ length: 21 }, (_, k) => 7_500 + k * 15_000),
                ]);
                expect(store.contentInitBlockReason()).toBe('unavailable');

                // One at a time, however slow the answer. It answers, and a
                // list fails: three more downloads, not one every 15 s.
                const slow = createDeferred<PortalStatusType>();
                answer(slow.promise);
                blink();
                await jest.advanceTimersByTimeAsync(0);
                store.setContentInitBlockReason('error');
                TestBed.tick();
                await jest.advanceTimersByTimeAsync(10_000);
                expect(askedAt).toEqual([0]);
                slow.resolve('active');
                await jest.advanceTimersByTimeAsync(60_000);
                expect(askedAt).toEqual([0, 11_000, 13_000, 17_000]);
                expect(store.contentInitBlockReason()).toBe('error');

                // Asked at the return, lost; the next one is answered.
                answer('unavailable');
                blink();
                await jest.advanceTimersByTimeAsync(0);
                expect(askedAt).toEqual([0]);
                answer('active');
                seriesFails = false;
                await jest.advanceTimersByTimeAsync(RETURN_COUNTS_FOR_MS);
                expect(askedAt).toEqual([0, 1_000]);
                expect(store.contentInitBlockReason()).toBeNull();
                expect(store.vodStreams()).toEqual(MOVIES);
                expect(store.serialStreams()).toEqual(SERIES);

                // Long after the return, it falls: that is not the network.
                await jest.advanceTimersByTimeAsync(1);
                answer('unavailable');
                store.setContentInitBlockReason('unavailable');
                TestBed.tick();
                await jest.advanceTimersByTimeAsync(20_000);
                expect(askedAt).toEqual([0, 1_000]);

                // The store gone, the ask that waited goes with it.
                blink();
                await jest.advanceTimersByTimeAsync(0);
                TestBed.resetTestingModule();
                await jest.advanceTimersByTimeAsync(20_000);
                expect(askedAt).toEqual([0]);
            } finally {
                onLine.mockRestore();
                jest.useRealTimers();
            }
        });

        // 4.74 (the mobile app): up to 83 MB at each of those asks, on a
        // network where what is heavy waits (4.16).
        describe('in the phone app, where what is heavy waits', () => {
            const phone = window as unknown as { AuroraPhone?: unknown };
            const says = (waits: boolean, state = 'internet') => {
                phone.AuroraPhone = {
                    tell: () => undefined,
                    network: {
                        state,
                        counted: waits,
                        abroad: false,
                        saving: false,
                        waits,
                    },
                };
                window.dispatchEvent(
                    new CustomEvent('aurora:app', {
                        detail: { order: 'network' },
                    })
                );
            };
            let onLine: jest.SpyInstance;
            const blink = async () => {
                jest.useFakeTimers();
                onLine.mockReturnValue(false);
                window.dispatchEvent(new Event('offline'));
                onLine.mockReturnValue(true);
                online();
                await jest.advanceTimersByTimeAsync(60_000);
            };

            beforeEach(() => {
                onLine = jest.spyOn(navigator, 'onLine', 'get');
                says(true);
            });

            afterEach(() => {
                delete phone.AuroraPhone;
                onLine.mockRestore();
                jest.useRealTimers();
            });

            it('asks only whether the provider answers, then loads by itself on the next free network', async () => {
                await failAfterTheFilms();
                seriesFails = false;
                checkPortalStatusMock.mockResolvedValueOnce('unavailable');

                // Out of reach, then it answers: one second later, no more.
                await blink();
                expect(checkPortalStatusMock).toHaveBeenCalledTimes(2);
                expect(store.contentInitBlockReason()).toBe('error');
                expect(askedContent()).toEqual([]);

                // No network at all is not a free one, nor one not proven yet.
                says(false, 'none');
                says(false, 'unproven');
                await jest.advanceTimersByTimeAsync(2 * RETURN_COUNTS_FOR_MS);
                expect(checkPortalStatusMock).toHaveBeenCalledTimes(2);

                // Home, long after: the first ask lost, the next one goes.
                checkPortalStatusMock.mockResolvedValueOnce('unavailable');
                says(false);
                await jest.advanceTimersByTimeAsync(0);
                expect(checkPortalStatusMock).toHaveBeenCalledTimes(3);
                expect(askedContent()).toEqual([]);
                await jest.advanceTimersByTimeAsync(2_000);
                expect(checkPortalStatusMock).toHaveBeenCalledTimes(4);
                expect(askedContent()).toEqual(['series']);
                expect(store.serialStreams()).toEqual(SERIES);
                expect(store.contentInitBlockReason()).toBeNull();
            });

            it('loads what he asks for himself', async () => {
                await failAfterTheFilms();
                seriesFails = false;

                await store.retryContentInitialization();

                expect(askedContent()).toEqual(['series']);
                expect(store.contentInitBlockReason()).toBeNull();
            });

            it('shows at once the lists the phone keeps', async () => {
                await failAfterTheFilms();
                seriesFails = false;
                dataSource.hasContent.mockResolvedValue(true);
                dataSource.hasCategories.mockResolvedValue(true);

                await blink();

                expect(store.contentLoadStateByType().series).toBe('ready');
                expect(checkPortalStatusMock).toHaveBeenCalledTimes(1);
            });

            it('beside saved lists, only says that the provider is back', async () => {
                dataSource.getCachedContent.mockResolvedValue(LIVE);
                await store.hydrateCachedContent('live');
                checkPortalStatusMock.mockResolvedValue('unavailable');
                await store.checkPortalStatus();
                checkPortalStatusMock.mockResolvedValue('active');

                await blink();

                expect(checkPortalStatusMock).toHaveBeenCalledTimes(2);
                expect(store.portalStatus()).toBe('active');
                expect(askedContent()).toEqual([]);
                expect(store.contentLoadStateByType().live).toBe('ready');
                expect(store.contentInitBlockReason()).toBeNull();
            });
        });

        it('asks nothing while nothing failed', async () => {
            online();
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(checkPortalStatusMock).not.toHaveBeenCalled();
        });

        it('stops listening once the store is gone', async () => {
            store.setContentInitBlockReason('error');
            TestBed.resetTestingModule();

            online();
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(checkPortalStatusMock).not.toHaveBeenCalled();
        });
    });
});
