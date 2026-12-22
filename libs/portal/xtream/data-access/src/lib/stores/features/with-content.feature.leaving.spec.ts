import { TestBed } from '@angular/core/testing';
import { SourceActivityService } from '@iptvnator/services';
import { PortalStatusType } from '../../xtream-state';
import {
    createContentTestProviders,
    createContentTestStore,
    createPendingRestoreServiceMock,
    TEST_PLAYLIST,
} from './with-content.feature.spec-helpers';
import { CATEGORY_RELOAD_RETRY_MS } from './xtream-category-reload';

jest.mock('@iptvnator/portal/shared/util', () => ({
    createLogger: () => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

let checkPortalStatusMock: jest.Mock<Promise<PortalStatusType>, []>;

const TestContentStore = createContentTestStore(() => checkPortalStatusMock());

/**
 * 3B-SUPPR-COMPTE-BLOQUE (Hugo, 3 Dec 2026 at 19:25: « quand je fais sup le
 * compte sur aurora je peux entre voir des films ect mais apres je peux
 * plus »): from « Supprimer » on, the account's catalog is about to go, so
 * nothing fetches or imports it again.
 */
describe('withContent and an account being deleted', () => {
    let store: InstanceType<typeof TestContentStore>;
    let activity: SourceActivityService;
    let dataSource: Record<string, jest.Mock>;
    let databaseService: Record<string, jest.Mock>;

    beforeEach(() => {
        localStorage.clear();
        checkPortalStatusMock = jest.fn().mockResolvedValue('active');
        dataSource = {
            getCategories: jest.fn().mockResolvedValue([]),
            getCachedCategories: jest.fn().mockResolvedValue([]),
            getContent: jest.fn().mockResolvedValue([]),
            getCachedContent: jest.fn().mockResolvedValue([]),
            hasCategories: jest.fn().mockResolvedValue(false),
            hasContent: jest.fn().mockResolvedValue(false),
            restoreUserData: jest.fn().mockResolvedValue(undefined),
        };
        databaseService = {
            clearXtreamImportCache: jest.fn().mockResolvedValue(true),
            cancelOperation: jest.fn().mockResolvedValue(true),
            createOperationId: jest
                .fn()
                .mockImplementation(
                    (prefix?: string) => `${prefix ?? 'db-op'}-1`
                ),
            getXtreamImportStatus: jest.fn().mockResolvedValue('completed'),
            setXtreamImportStatus: jest.fn().mockResolvedValue(true),
            supportsDbOperationCancellation: jest.fn().mockReturnValue(true),
        };

        TestBed.configureTestingModule({
            providers: createContentTestProviders(TestContentStore, {
                dataSource,
                databaseService,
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
        activity = TestBed.inject(SourceActivityService);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
        localStorage.clear();
    });

    it('fetches and imports nothing, and holds nothing, while it is being deleted', async () => {
        activity.setLeaving(TEST_PLAYLIST.id, true);
        const begin = jest.spyOn(activity, 'begin');

        await store.initializeContent();
        await store.fetchAllCategories();
        await store.fetchAllContent();

        expect(begin).not.toHaveBeenCalled();
        expect(checkPortalStatusMock).not.toHaveBeenCalled();
        for (const [name, mock] of Object.entries(dataSource)) {
            expect([name, mock.mock.calls.length]).toEqual([name, 0]);
        }
        expect(databaseService['setXtreamImportStatus']).not.toHaveBeenCalled();
        expect(store.isContentInitialized()).toBe(false);
    });

    it('opens its catalog again once the delete is undone or stopped', async () => {
        activity.setLeaving(TEST_PLAYLIST.id, true);
        activity.setLeaving(TEST_PLAYLIST.id, false);
        const begin = jest.spyOn(activity, 'begin');

        await store.initializeContent();

        expect(begin).toHaveBeenCalledWith([TEST_PLAYLIST.id]);
        const touched = Object.values(dataSource).some(
            (mock) => mock.mock.calls.length > 0
        );
        expect(touched).toBe(true);
    });

    // 3R-RELECTURE-RATEE-VIDE-CATEGORIES: the second category read after a
    // failure skips an account being deleted.
    it('does not read the categories again once the account is being deleted', async () => {
        jest.useFakeTimers();
        dataSource['getCategories'].mockRejectedValue(new Error('db'));
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const reloading = store.reloadCategories();
        await jest.advanceTimersByTimeAsync(0);
        // The first read failed and its pause is pending: the deletion below
        // happens during the pause, so only the check after it can stop the read.
        expect(dataSource['getCategories']).toHaveBeenCalledTimes(3);
        expect(jest.getTimerCount()).toBe(1);
        activity.setLeaving(TEST_PLAYLIST.id, true);
        await jest.advanceTimersByTimeAsync(CATEGORY_RELOAD_RETRY_MS);
        expect(jest.getTimerCount()).toBe(0);
        await reloading;
        expect(jest.getTimerCount()).toBe(0);

        expect(dataSource['getCategories']).toHaveBeenCalledTimes(3);
        expect(
            consoleError.mock.calls.filter((call) =>
                call.some((arg) =>
                    String(arg).includes('Error reloading categories')
                )
            )
        ).toHaveLength(1);
        expect(consoleError).toHaveBeenCalledTimes(1);
        consoleError.mockRestore();
    });
});
