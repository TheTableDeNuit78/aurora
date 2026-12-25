import { TestBed } from '@angular/core/testing';
import { accountTitlesToldApart } from '@iptvnator/shared/interfaces';
import { MERGE_DUPLICATES_STORAGE_PREFIX } from '../../merge-duplicates-saved.util';
import { PortalStatusType } from '../../xtream-state';
import { channelNamesRead } from '../../streaming-platforms.util';
import {
    createContentTestProviders,
    createContentTestStore,
    createPendingRestoreServiceMock,
} from './with-content.feature.spec-helpers';
import { mergeWhenOn } from './with-selection-content.util';
import type { XtreamSelectionItem } from './with-selection.models';

jest.mock('@iptvnator/portal/shared/util', () => ({
    createLogger: () => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

const TestContentStore = createContentTestStore(() =>
    Promise.resolve('active' as PortalStatusType)
);

type Idle = (idle: { timeRemaining(): number }) => void;
const scope = globalThis as { requestIdleCallback?: (run: Idle) => number };

/**
 * The speed lock of « Tout » (1-m): each time the store publishes the live
 * channels — the account's first read and each reload —, their names are read
 * in the idle moments, so the first sort of « Tout » no longer reads 21 735
 * names (24-29 ms on Hugo's account, notes/fenetre-1-26nov/1-m/ab-4.txt).
 */
describe('withContent reads the live names ahead (1-m)', () => {
    let store: InstanceType<typeof TestContentStore>;
    let idleQueue: Idle[];
    let dataSource: { getContent: jest.Mock; [method: string]: jest.Mock };
    const runIdle = () => {
        while (idleQueue.length)
            idleQueue.shift()?.({ timeRemaining: () => 50 });
    };
    const live = (tag: string) =>
        Array.from({ length: 12 }, (_, i) => ({
            xtream_id: i + 1,
            name: `${tag} SPORT ${i + 1} FHD`,
            category_id: (i % 2) + 1,
        }));

    beforeEach(() => {
        localStorage.clear();
        idleQueue = [];
        scope.requestIdleCallback = (run) => idleQueue.push(run);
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
        delete scope.requestIdleCallback;
        localStorage.clear();
    });

    it('on the first read of the account, then on each reload', async () => {
        dataSource.getContent.mockImplementation(
            async (_id: string, _credentials: unknown, type: string) =>
                type === 'live' ? live('READ-AHEAD-1') : []
        );
        const before = channelNamesRead();
        await store.initializeContent();
        expect(store.liveStreams()).toHaveLength(12);
        runIdle();
        expect(channelNamesRead() - before).toBe(12);

        dataSource.getContent.mockImplementation(
            async (_id: string, _credentials: unknown, type: string) =>
                type === 'live' ? live('READ-AHEAD-2') : []
        );
        await store.reloadCachedContent();
        expect(store.liveStreams()[0].name).toBe('READ-AHEAD-2 SPORT 1 FHD');
        runIdle();
        expect(channelNamesRead() - before).toBe(24);
    });

    // 5-SERIES-TITRES-PAR-PAYS-REFAITS-AU-CLIC-F5: only the lists read behind
    // the resting home had their titles worked out. After any other read (a
    // click before that rest, the catalog's update), the next click on Films
    // or Séries worked them all out in one go.
    it('works out the films and the series on each read too, before their click', async () => {
        const merge = { vod: true, series: true };
        for (const screen of Object.keys(merge)) {
            localStorage.setItem(MERGE_DUPLICATES_STORAGE_PREFIX + screen, '1');
        }
        let reads = 0;
        const answer = (tag: string) =>
            dataSource.getContent.mockImplementation(
                async (_id: string, _credentials: unknown, type: string) =>
                    type === 'live'
                        ? []
                        : Array.from({ length: 12 }, (_, i) => ({
                              xtream_id: i + 1,
                              get title() {
                                  reads++;
                                  return `FR - ${tag} ${type} ${i >> 1} (2021)`;
                              },
                          }))
            );
        /** The titles each page reads as it opens, the app having rested. */
        const readAtTheClick = () => {
            const lists = {
                vod: store.vodStreams() as unknown as XtreamSelectionItem[],
                series: store.serialStreams() as unknown as XtreamSelectionItem[],
            };
            runIdle();
            return (['vod', 'series'] as const).map((screen) => {
                reads = 0;
                mergeWhenOn(screen, merge, lists[screen]);
                accountTitlesToldApart(lists[screen]);
                return reads;
            });
        };

        answer('First');
        await store.initializeContent();
        expect(store.serialStreams()).toHaveLength(12);
        expect(readAtTheClick()).toEqual([0, 0]);

        answer('Update');
        await store.reloadCachedContent();
        expect(store.vodStreams()[0]).toMatchObject({
            title: 'FR - Update movie 0 (2021)',
        });
        expect(readAtTheClick()).toEqual([0, 0]);
    });
});
