import { TestBed } from '@angular/core/testing';
import type {
    PlaylistMeta,
    XtreamBackupRecentlyViewedItem,
    XtreamCatalogSyncResult,
    XtreamCatalogUpdateOutcome,
    XtreamPendingRestoreState,
} from '@iptvnator/shared/interfaces';
import { DatabaseService } from './database-electron.service';
import { XtreamDailyRefreshService } from './xtream-daily-refresh.service';
import { XtreamDeferredCatalogRestoreService } from './xtream-deferred-catalog-restore.service';
import { XtreamPendingRestoreService } from './xtream-pending-restore.service';

/**
 * C219 b (Hugo, 30 Nov 2026 at 00:43): the update in place applies, itself,
 * what waits for the provider — a backup's history or hidden categories, and
 * the history of a title an earlier update removed (R5-historique) —,
 * without emptying anything or asking. The waiting record is the real one
 * (localStorage); the native journal is a fake that merges as the worker does.
 */
const account = {
    _id: 'p',
    serverUrl: 'http://main.example.invalid',
    username: 'u',
    password: 'secret',
} as PlaylistMeta;
const journalKey = 'xtream-history-recovery:p';
const unchanged: XtreamCatalogSyncResult = {
    success: true,
    applied: true,
    added: 0,
    updated: 0,
    removed: 0,
    categoriesAdded: 0,
    categoriesRenamed: 0,
    categoriesRemoved: 0,
};
const movies = (
    result: Partial<XtreamCatalogSyncResult>
): XtreamCatalogUpdateOutcome => ({
    types: [{ type: 'movie', downloaded: true, ...unchanged, ...result }],
});
const watched = (xtreamId: number): XtreamBackupRecentlyViewedItem => ({
    contentType: 'movie',
    xtreamId,
    viewedAt: `2026-11-0${xtreamId % 9}T20:00:00.000Z`,
});
const waitingState = (
    state: Partial<XtreamPendingRestoreState>
): XtreamPendingRestoreState => ({
    favorites: [],
    playbackPositions: [],
    hiddenCategories: [],
    recentlyViewed: [],
    ...state,
});

describe('XtreamDailyRefreshService — what waits (C219 b, R5-historique)', () => {
    let values: Map<string, string>;
    let present: number[];
    let categories: { id: number; xtream_id: number; hidden: boolean }[];
    const host = window as unknown as { electron?: unknown };
    const original = host.electron;
    /** The database calls the service makes, each one named (no index signature). */
    let db: Record<
        | 'getAllXtreamCategories'
        | 'getRecentItemsOrThrow'
        | 'getXtreamImportStatus'
        | 'hasXtreamContent'
        | 'readAppState'
        | 'restoreXtreamUserData'
        | 'setAppState'
        | 'updateCategoryVisibility'
        | 'updateXtreamPlaylistDetails',
        jest.Mock
    >;
    /** The main process's update, called by the service itself. */
    let bridge: { xtreamUpdateCatalog: jest.Mock };
    let deferred: XtreamDeferredCatalogRestoreService;
    let service: XtreamDailyRefreshService;
    let warn: jest.SpyInstance;

    afterEach(() => {
        host.electron = original;
    });

    beforeEach(() => {
        localStorage.clear();
        values = new Map();
        present = [];
        categories = [];
        bridge = { xtreamUpdateCatalog: jest.fn() };
        host.electron = bridge;
        db = {
            getXtreamImportStatus: jest.fn().mockResolvedValue('completed'),
            hasXtreamContent: jest.fn().mockResolvedValue(true),
            updateXtreamPlaylistDetails: jest.fn().mockResolvedValue(true),
            readAppState: jest.fn(async (key: string) => ({
                value: values.get(key) ?? null,
            })),
            setAppState: jest.fn(async (key: string, value: string) => {
                if (key === journalKey && value) {
                    // The worker merges what arrives under the journal it kept.
                    const incoming = JSON.parse(value);
                    const kept = values.has(key)
                        ? JSON.parse(values.get(key) as string).recentlyViewed
                        : [];
                    const rows = new Map(
                        [...incoming.recentlyViewed, ...kept].map(
                            (row: XtreamBackupRecentlyViewedItem) => [
                                `${row.contentType}:${row.xtreamId}`,
                                row,
                            ]
                        )
                    );
                    values.set(
                        key,
                        JSON.stringify({
                            ...incoming,
                            recentlyViewed: [...rows.values()],
                        })
                    );
                } else if (value) values.set(key, value);
                else values.delete(key);
                return true;
            }),
            restoreXtreamUserData: jest.fn().mockResolvedValue({
                success: true,
                resolvedHistory: [],
            }),
            getRecentItemsOrThrow: jest.fn(async () =>
                present.map((xtreamId) => ({
                    type: 'movie',
                    xtream_id: xtreamId,
                }))
            ),
            getAllXtreamCategories: jest.fn(
                async (_id: string, type: string) =>
                    type === 'movies'
                        ? categories.map((row) => ({ ...row }))
                        : []
            ),
            updateCategoryVisibility: jest.fn(
                async (ids: number[], hidden: boolean) => {
                    for (const row of categories)
                        if (ids.includes(row.id)) row.hidden = hidden;
                    return true;
                }
            ),
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: DatabaseService, useValue: db },
                {
                    provide: XtreamPendingRestoreService,
                    useValue: { getOrThrow: jest.fn().mockReturnValue(null) },
                },
            ],
        });
        service = TestBed.inject(XtreamDailyRefreshService);
        deferred = TestBed.inject(XtreamDeferredCatalogRestoreService);
        warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        warn.mockRestore();
        localStorage.clear();
    });

    it('asks nothing more when nothing waits and no history was kept', async () => {
        bridge.xtreamUpdateCatalog.mockResolvedValue(
            movies({ added: 2, updated: 1, categoriesAdded: 1 })
        );

        const result = await service.updateAccount(account);

        expect(result).toEqual(
            expect.objectContaining({ status: 'done', changed: true })
        );
        // C184: titles were added, so the native journal is read once — a
        // delete stopped midway may have left history waiting there.
        expect(db.readAppState.mock.calls).toEqual([[journalKey]]);
        for (const name of [
            'setAppState',
            'restoreXtreamUserData',
            'getAllXtreamCategories',
            'updateCategoryVisibility',
        ] as const)
            expect(db[name]).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
    });

    it("applies a backup's waiting history whose title came back, and parks the one still missing", async () => {
        deferred.prepare(
            'p',
            waitingState({ recentlyViewed: [watched(7), watched(8)] }),
            []
        );
        bridge.xtreamUpdateCatalog.mockImplementation(async () => {
            present = [7];
            return movies({ added: 1 });
        });
        const told = jest.fn();
        service.observeUpdates(told);

        const result = await service.updateAccount(account);

        expect(JSON.parse(db.setAppState.mock.calls[0][1])).toEqual({
            version: 1,
            contentTypes: ['movie'],
            recentlyViewed: [watched(7), watched(8)],
        });
        expect(db.restoreXtreamUserData).toHaveBeenCalledWith('p', [], []);
        expect(deferred.getSnapshot('p').state.recentlyViewed).toEqual([
            watched(8),
        ]);
        expect(values.has(journalKey)).toBe(false);
        expect(result).toEqual(
            expect.objectContaining({ status: 'done', changed: true })
        );
        expect(told).toHaveBeenCalledWith(
            expect.objectContaining({ playlistId: 'p', changed: true })
        );
        // Written before the day: a failure here would have kept the day open.
        expect(
            db.restoreXtreamUserData.mock.invocationCallOrder[0]
        ).toBeLessThan(
            db.updateXtreamPlaylistDetails.mock.invocationCallOrder[0]
        );
    });

    it('keeps the history of a title the update removed waiting, and gives it back when the title returns', async () => {
        // The worker kept 9's history in its journal before 9's row went.
        values.set(
            journalKey,
            JSON.stringify({
                version: 1,
                contentTypes: ['movie'],
                recentlyViewed: [watched(9)],
            })
        );
        bridge.xtreamUpdateCatalog.mockResolvedValueOnce(
            movies({ removed: 1, historyKept: 1 })
        );

        await service.updateAccount(account);

        expect(deferred.getSnapshot('p').state.recentlyViewed).toEqual([
            watched(9),
        ]);
        expect(values.has(journalKey)).toBe(false);

        bridge.xtreamUpdateCatalog.mockImplementationOnce(async () => {
            present = [9];
            return movies({ added: 1 });
        });
        db.restoreXtreamUserData.mockClear();

        await service.updateAccount({ ...account, updateDate: 0 });

        expect(db.restoreXtreamUserData).toHaveBeenCalledWith('p', [], []);
        expect(deferred.getSnapshot('p').state.recentlyViewed).toEqual([]);
        expect(values.has(journalKey)).toBe(false);
        expect(warn).not.toHaveBeenCalled();
    });

    it('replays the history a stopped delete left in the journal as soon as its titles come back (C184)', async () => {
        // The delete kept 9's history in the journal before the content
        // went, then was stopped: the account stays, and nothing waits in
        // the waiting record.
        values.set(
            journalKey,
            JSON.stringify({
                version: 1,
                contentTypes: ['live', 'movie', 'series'],
                recentlyViewed: [watched(9)],
            })
        );
        bridge.xtreamUpdateCatalog.mockImplementation(async () => {
            present = [9];
            return movies({ added: 1 });
        });

        const result = await service.updateAccount(account);

        expect(db.restoreXtreamUserData).toHaveBeenCalledWith('p', [], []);
        expect(values.has(journalKey)).toBe(false);
        expect(deferred.getSnapshot('p').state.recentlyViewed).toEqual([]);
        expect(result).toEqual(
            expect.objectContaining({ status: 'done', changed: true })
        );
        expect(warn).not.toHaveBeenCalled();
    });

    it('an update that adds nothing never reads the journal', async () => {
        values.set(
            journalKey,
            JSON.stringify({
                version: 1,
                contentTypes: ['movie'],
                recentlyViewed: [watched(9)],
            })
        );
        bridge.xtreamUpdateCatalog.mockResolvedValue(movies({ updated: 3 }));

        await service.updateAccount(account);

        expect(db.readAppState).not.toHaveBeenCalled();
        expect(db.restoreXtreamUserData).not.toHaveBeenCalled();
        expect(values.has(journalKey)).toBe(true);
    });

    it('hides a waiting hidden category the update brought back, never one the catalog already owned', async () => {
        deferred.prepare(
            'p',
            waitingState({
                hiddenCategories: [
                    { categoryType: 'movies', xtreamId: 50 },
                    { categoryType: 'movies', xtreamId: 51 },
                ],
            }),
            []
        );
        categories = [{ id: 1, xtream_id: 51, hidden: false }];
        bridge.xtreamUpdateCatalog.mockImplementation(async () => {
            categories = [
                ...categories,
                { id: 2, xtream_id: 50, hidden: false },
            ];
            return movies({ categoriesAdded: 1 });
        });

        const result = await service.updateAccount(account);

        expect(db.updateCategoryVisibility).toHaveBeenCalledTimes(1);
        expect(db.updateCategoryVisibility).toHaveBeenCalledWith([2], true);
        expect(categories).toEqual([
            { id: 1, xtream_id: 51, hidden: false },
            { id: 2, xtream_id: 50, hidden: true },
        ]);
        expect(db.restoreXtreamUserData).not.toHaveBeenCalled();
        expect(deferred.getSnapshot('p').state.hiddenCategories).toEqual([]);
        expect(result).toEqual(
            expect.objectContaining({ status: 'done', changed: true })
        );
    });

    it('a failure applying what waits never fails the update, and keeps the journal', async () => {
        deferred.prepare(
            'p',
            waitingState({ recentlyViewed: [watched(7)] }),
            []
        );
        bridge.xtreamUpdateCatalog.mockImplementation(async () => {
            present = [7];
            return movies({ added: 1 });
        });
        db.restoreXtreamUserData.mockResolvedValue({ success: false });

        const result = await service.updateAccount(account);

        expect(result).toEqual(
            expect.objectContaining({
                status: 'done',
                changed: true,
                updateDate: expect.any(Number),
            })
        );
        expect(warn).toHaveBeenCalledWith(
            'Waiting restore not applied after the catalog update:',
            'Error'
        );
        expect(values.has(journalKey)).toBe(true);
        expect(deferred.getSnapshot('p').state.recentlyViewed).toEqual([
            watched(7),
        ]);
        expect(service.isUpdating('p')).toBe(false);
    });

    it('an unreadable waiting record is never touched; the journal the worker kept stays', async () => {
        localStorage.setItem('xtream-catalog-restore-p', '{"version":2}');
        values.set(
            journalKey,
            JSON.stringify({
                version: 1,
                contentTypes: ['movie'],
                recentlyViewed: [watched(9)],
            })
        );
        bridge.xtreamUpdateCatalog.mockResolvedValue(
            movies({ removed: 1, historyKept: 1 })
        );

        const result = await service.updateAccount(account);

        expect(result).toEqual(expect.objectContaining({ status: 'done' }));
        expect(db.setAppState).not.toHaveBeenCalled();
        expect(db.restoreXtreamUserData).not.toHaveBeenCalled();
        expect(localStorage.getItem('xtream-catalog-restore-p')).toBe(
            '{"version":2}'
        );
        expect(values.has(journalKey)).toBe(true);
    });
});
