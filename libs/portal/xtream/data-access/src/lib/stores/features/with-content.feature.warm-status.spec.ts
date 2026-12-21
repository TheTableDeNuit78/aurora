import { TestBed } from '@angular/core/testing';
import { PortalStatusType } from '../../xtream-state';
import {
    createContentTestProviders,
    createContentTestStore,
    createDeferred,
    createPendingRestoreServiceMock,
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

// The first visit of Films on a warm start (fenêtre 1, 27 nov. 2026, #11): the
// films waited for the live catalog's status rewrite (63-89 ms: it relinks the
// favorites, queued behind the series read) and their own (2-10 ms), although
// every status had just been read 'completed'. The rewrite no longer holds a
// saved catalog back; the import path still waits for its completion mark
// (with-content.import-lifecycle.spec.ts).
describe('withContent warm start does not wait for its status rewrites', () => {
    let store: InstanceType<typeof TestContentStore>;
    let rewrites: Array<{
        type: StreamType;
        answer: ReturnType<typeof createDeferred<boolean>>;
    }>;
    let dataSource: {
        getCategories: jest.Mock;
        getCachedCategories: jest.Mock;
        getContent: jest.Mock;
        getCachedContent: jest.Mock;
        hasCategories: jest.Mock;
        hasContent: jest.Mock;
        restoreUserData: jest.Mock;
    };
    let databaseService: {
        cancelOperation: jest.Mock;
        clearXtreamImportCache: jest.Mock;
        createOperationId: jest.Mock;
        getXtreamImportStatus: jest.Mock;
        setXtreamImportStatus: jest.Mock;
        supportsDbOperationCancellation: jest.Mock;
    };

    beforeEach(() => {
        localStorage.clear();
        rewrites = [];
        let operationCounter = 0;
        dataSource = {
            getCategories: jest.fn().mockResolvedValue([]),
            getCachedCategories: jest.fn().mockResolvedValue([]),
            getContent: jest
                .fn()
                .mockImplementation(
                    (
                        _playlistId: string,
                        _credentials: unknown,
                        type: StreamType
                    ) => Promise.resolve(ROWS[type])
                ),
            getCachedContent: jest
                .fn()
                .mockImplementation((_playlistId: string, type: StreamType) =>
                    Promise.resolve(ROWS[type])
                ),
            hasCategories: jest.fn().mockResolvedValue(true),
            hasContent: jest.fn().mockResolvedValue(true),
            restoreUserData: jest.fn().mockResolvedValue(undefined),
        };
        databaseService = {
            cancelOperation: jest.fn().mockResolvedValue(true),
            clearXtreamImportCache: jest.fn().mockResolvedValue(true),
            createOperationId: jest
                .fn()
                .mockImplementation((prefix?: string) => {
                    operationCounter += 1;
                    return `${prefix ?? 'db-op'}-${operationCounter}`;
                }),
            getXtreamImportStatus: jest.fn().mockResolvedValue('completed'),
            setXtreamImportStatus: jest
                .fn()
                .mockImplementation((_playlistId: string, type: StreamType) => {
                    const answer = createDeferred<boolean>();
                    rewrites.push({ type, answer });
                    return answer.promise;
                }),
            supportsDbOperationCancellation: jest.fn().mockReturnValue(true),
        };
        checkPortalStatusMock = jest.fn().mockResolvedValue('active');

        TestBed.configureTestingModule({
            providers: createContentTestProviders(TestContentStore, {
                dataSource,
                databaseService,
                xtreamApiService: {
                    cancelSession: jest.fn().mockResolvedValue(true),
                },
                pendingRestoreService: createPendingRestoreServiceMock(),
                dataService: { sendIpcEvent: jest.fn() },
            }),
        });

        store = TestBed.inject(TestContentStore);
    });

    afterEach(() => {
        localStorage.clear();
    });

    it('publishes every saved catalog before its status rewrite answers, then waits for the rewrites', async () => {
        let settled = false;
        const initialization = store.initializeContent().then(() => {
            settled = true;
        });

        await waitForCondition(() => store.serialStreams().length === 1, 100);
        // No rewrite has answered, and the three catalogs are already there.
        expect(store.liveStreams()).toEqual(LIVE);
        expect(store.vodStreams()).toEqual(MOVIES);
        expect(store.serialStreams()).toEqual(SERIES);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        // The rewrites still go out, one per catalog, in the same order.
        expect(rewrites.map((rewrite) => rewrite.type)).toEqual([
            'live',
            'movie',
            'series',
        ]);
        // The initialization still waits for them.
        expect(settled).toBe(false);
        expect(store.isContentInitialized()).toBe(false);

        for (const rewrite of rewrites) rewrite.answer.resolve(true);
        await initialization;

        expect(store.isContentInitialized()).toBe(true);
        expect(store.isLoadingContent()).toBe(false);
        expect(dataSource.getContent).not.toHaveBeenCalled();
    });

    it('keeps the catalogs and finishes when a warm status rewrite fails: the stored status already reads completed', async () => {
        const initialization = store.initializeContent();
        await waitForCondition(() => rewrites.length === 3, 100);

        rewrites[0].answer.resolve(false);
        rewrites[1].answer.reject(new Error('database busy'));
        rewrites[2].answer.resolve(true);
        await initialization;

        expect(store.isContentInitialized()).toBe(true);
        expect(store.contentInitBlockReason()).toBeNull();
        expect(store.liveStreams()).toEqual(LIVE);
        expect(store.vodStreams()).toEqual(MOVIES);
        expect(store.serialStreams()).toEqual(SERIES);
    });

    it('still waits for the completion mark of a catalog handed back to the provider', async () => {
        dataSource.getCachedContent.mockImplementation(
            (_playlistId: string, type: StreamType) =>
                Promise.resolve(type === 'movie' ? [] : ROWS[type])
        );

        const initialization = store.initializeContent();
        await waitForCondition(() => rewrites.length === 2, 100);
        // The live catalog is out; the films came from the provider, so they
        // wait for their mark, and the series behind them too.
        expect(rewrites.map((rewrite) => rewrite.type)).toEqual([
            'live',
            'movie',
        ]);
        expect(store.liveStreams()).toEqual(LIVE);
        expect(store.vodStreams()).toEqual([]);
        expect(store.serialStreams()).toEqual([]);

        rewrites[1].answer.resolve(true);
        await waitForCondition(() => rewrites.length === 3, 100);
        expect(store.vodStreams()).toEqual(MOVIES);
        for (const rewrite of rewrites) rewrite.answer.resolve(true);
        await initialization;

        expect(store.serialStreams()).toEqual(SERIES);
        expect(store.isContentInitialized()).toBe(true);
    });
});
