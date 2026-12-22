import { TestBed } from '@angular/core/testing';
import type {
    PlaylistMeta,
    XtreamCatalogSyncResult,
    XtreamCatalogUpdateOutcome,
    XtreamContentType,
} from '@iptvnator/shared/interfaces';
import { DatabaseService } from './database-electron.service';
import {
    XTREAM_CATALOG_CHANGED_EVENT,
    XtreamDailyRefreshService,
} from './xtream-daily-refresh.service';
import { XtreamPendingRestoreService } from './xtream-pending-restore.service';

/** 3B-COMPTE-NEUF-PREPARE: a new account's catalogs, imported in the background. */
const account = {
    _id: 'A',
    serverUrl: 'http://main.example.invalid',
    backupServerUrls: ['http://backup.example.invalid'],
    username: 'u',
    password: 'secret',
    xtreamContentTypes: ['movie', 'live', 'series'],
} as unknown as PlaylistMeta;

const written = (added: number): XtreamCatalogSyncResult => ({
    success: true,
    applied: true,
    added,
    updated: 0,
    removed: 0,
    categoriesAdded: added > 0 ? 1 : 0,
    categoriesRenamed: 0,
    categoriesRemoved: 0,
});

function outcome(
    ...types: Array<[XtreamContentType, XtreamCatalogSyncResult | null]>
): XtreamCatalogUpdateOutcome {
    return {
        types: types.map(([type, result]) =>
            result
                ? { type, downloaded: true as const, ...result }
                : { type, downloaded: false as const }
        ),
    };
}

describe('XtreamDailyRefreshService.importNewAccount (3B-COMPTE-NEUF-PREPARE)', () => {
    const host = window as unknown as { electron?: unknown };
    const original = host.electron;
    let statuses: Record<string, string>;
    let db: {
        getXtreamImportStatus: jest.Mock;
        updateXtreamPlaylistDetails: jest.Mock;
    };
    let bridge: { xtreamUpdateCatalog: jest.Mock };
    let service: XtreamDailyRefreshService;
    let said: Array<{ playlistId: string }>;
    const hear = (event: Event) =>
        said.push((event as CustomEvent<{ playlistId: string }>).detail);

    beforeEach(() => {
        statuses = {};
        said = [];
        window.addEventListener(XTREAM_CATALOG_CHANGED_EVENT, hear);
        db = {
            getXtreamImportStatus: jest.fn(
                async (_id: string, type: string) => statuses[type] ?? 'idle'
            ),
            updateXtreamPlaylistDetails: jest.fn().mockResolvedValue(true),
        };
        bridge = {
            xtreamUpdateCatalog: jest
                .fn()
                .mockResolvedValue(
                    outcome(
                        ['movie', written(3)],
                        ['live', written(2)],
                        ['series', written(1)]
                    )
                ),
        };
        host.electron = bridge;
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
    });

    afterEach(() => {
        window.removeEventListener(XTREAM_CATALOG_CHANGED_EVENT, hear);
        host.electron = original;
    });

    it('asks the never imported catalogs only, then writes the day and tells the dashboard once', async () => {
        statuses['live'] = 'completed';
        bridge.xtreamUpdateCatalog.mockResolvedValue(
            outcome(['movie', written(3)], ['series', written(1)])
        );
        const order: string[] = [];
        db.updateXtreamPlaylistDetails.mockImplementation(async () => {
            order.push('day');
            return true;
        });
        const result = await service.importNewAccount(account, {
            afterCatalog: async () => {
                order.push('restore');
            },
        });

        expect(bridge.xtreamUpdateCatalog).toHaveBeenCalledTimes(1);
        expect(bridge.xtreamUpdateCatalog).toHaveBeenCalledWith({
            playlistId: 'A',
            types: ['movie', 'series'],
            url: 'http://main.example.invalid',
            fallbackUrls: ['http://backup.example.invalid'],
            username: 'u',
            password: 'secret',
        });
        expect(result.status).toBe('done');
        const updateDate = (result as { updateDate?: number }).updateDate;
        expect(typeof updateDate).toBe('number');
        expect(db.updateXtreamPlaylistDetails).toHaveBeenCalledWith({
            id: 'A',
            updateDate,
        });
        // The backup's restore before the day: the account is ready after both.
        expect(order).toEqual(['restore', 'day']);
        expect(said).toEqual([{ playlistId: 'A' }]);
        expect(service.isUpdating('A')).toBe(false);
    });

    it('never asks an account with a catalog whose import failed, stopped or runs, nor one already imported', async () => {
        for (const status of ['failed', 'cancelled', 'importing']) {
            statuses = { live: status };
            await expect(service.importNewAccount(account)).resolves.toEqual({
                status: 'skipped',
                reason: 'not-new',
            });
        }
        statuses = {
            movie: 'completed',
            live: 'completed',
            series: 'completed',
        };
        await expect(service.newCatalogs(account)).resolves.toEqual([]);
        await expect(service.importNewAccount(account)).resolves.toEqual({
            status: 'skipped',
            reason: 'not-new',
        });
        expect(bridge.xtreamUpdateCatalog).not.toHaveBeenCalled();
        await expect(
            service.importNewAccount({
                ...account,
                serverUrl: undefined,
            } as unknown as PlaylistMeta)
        ).resolves.toEqual({ status: 'skipped', reason: 'not-xtream' });
    });

    it('is one at a time per account: a second call while the first runs is busy', async () => {
        let answer!: (value: XtreamCatalogUpdateOutcome) => void;
        bridge.xtreamUpdateCatalog.mockReturnValue(
            new Promise((resolve) => (answer = resolve))
        );
        const first = service.importNewAccount(account);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
        await expect(service.importNewAccount(account)).resolves.toEqual({
            status: 'skipped',
            reason: 'busy',
        });
        answer(
            outcome(
                ['movie', written(1)],
                ['live', written(1)],
                ['series', written(1)]
            )
        );
        await expect(first).resolves.toMatchObject({ status: 'done' });
        expect(bridge.xtreamUpdateCatalog).toHaveBeenCalledTimes(1);
    });

    it('a list not read: no day, no restore, the rest told, tried again at the next pass', async () => {
        bridge.xtreamUpdateCatalog.mockResolvedValue(
            outcome(
                ['movie', null],
                ['live', written(2)],
                ['series', written(0)]
            )
        );
        const afterCatalog = jest.fn(async () => undefined);
        const result = await service.importNewAccount(account, {
            afterCatalog,
        });

        expect(result).toMatchObject({ status: 'done', changed: true });
        expect((result as { updateDate?: number }).updateDate).toBeUndefined();
        expect(afterCatalog).not.toHaveBeenCalled();
        expect(db.updateXtreamPlaylistDetails).not.toHaveBeenCalled();
        expect(said).toEqual([{ playlistId: 'A' }]);
    });

    it('an answer that misses a catalog asked: no day, no restore, the written ones told', async () => {
        // Asked: movie, live, series; the main process answers two of them only.
        bridge.xtreamUpdateCatalog.mockResolvedValue(
            outcome(['movie', written(3)], ['live', written(2)])
        );
        const afterCatalog = jest.fn(async () => undefined);
        const result = await service.importNewAccount(account, {
            afterCatalog,
        });

        expect(result).toMatchObject({ status: 'done', changed: true });
        expect((result as { updateDate?: number }).updateDate).toBeUndefined();
        expect(afterCatalog).not.toHaveBeenCalled();
        expect(db.updateXtreamPlaylistDetails).not.toHaveBeenCalled();
        expect(said).toEqual([{ playlistId: 'A' }]);
    });

    it('a restore that fails: the catalog is told all the same, no day, the error goes to the caller', async () => {
        const failure = new Error('restore');
        await expect(
            service.importNewAccount(account, {
                afterCatalog: () => Promise.reject(failure),
            })
        ).rejects.toBe(failure);
        expect(db.updateXtreamPlaylistDetails).not.toHaveBeenCalled();
        expect(said).toEqual([{ playlistId: 'A' }]);
        expect(service.isUpdating('A')).toBe(false);
    });

    it('an older main process: unsupported, nothing written', async () => {
        host.electron = {};
        await expect(service.importNewAccount(account)).resolves.toEqual({
            status: 'unsupported',
        });
        expect(db.updateXtreamPlaylistDetails).not.toHaveBeenCalled();
        expect(said).toEqual([]);
    });
});
