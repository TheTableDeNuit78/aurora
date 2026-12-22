import { TestBed } from '@angular/core/testing';
import type {
    PlaylistMeta,
    XtreamCatalogSyncResult,
    XtreamCatalogUpdateOutcome,
} from '@iptvnator/shared/interfaces';
import { DatabaseService } from './database-electron.service';
import {
    XTREAM_DAILY_UPDATE_MS,
    XtreamDailyRefreshService,
    type XtreamAccountUpdated,
} from './xtream-daily-refresh.service';
import { XtreamPendingRestoreService } from './xtream-pending-restore.service';

const account = {
    _id: 'p',
    serverUrl: 'http://main.example.invalid',
    backupServerUrls: ['http://backup.example.invalid'],
    username: 'u',
    password: 'secret',
    userAgent: ' Aurora ',
} as PlaylistMeta;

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

describe('XtreamDailyRefreshService (R5, C207 b)', () => {
    let db: {
        getXtreamImportStatus: jest.Mock;
        updateXtreamCatalog: jest.Mock;
        updateXtreamPlaylistDetails: jest.Mock;
    };
    let pending: { getOrThrow: jest.Mock };
    let service: XtreamDailyRefreshService;

    function answer(outcome: XtreamCatalogUpdateOutcome | null) {
        db.updateXtreamCatalog.mockResolvedValue(outcome);
    }

    beforeEach(() => {
        db = {
            getXtreamImportStatus: jest.fn().mockResolvedValue('completed'),
            updateXtreamCatalog: jest.fn(),
            updateXtreamPlaylistDetails: jest.fn().mockResolvedValue(true),
        };
        pending = { getOrThrow: jest.fn().mockReturnValue(null) };
        TestBed.configureTestingModule({
            providers: [
                { provide: DatabaseService, useValue: db },
                { provide: XtreamPendingRestoreService, useValue: pending },
            ],
        });
        service = TestBed.inject(XtreamDailyRefreshService);
    });

    it('is due once a day, only for an Xtream account', () => {
        const now = 10 * XTREAM_DAILY_UPDATE_MS;
        expect(service.isDue(account, now)).toBe(true);
        expect(
            service.isDue(
                { ...account, updateDate: now - XTREAM_DAILY_UPDATE_MS + 1 },
                now
            )
        ).toBe(false);
        expect(
            service.isDue(
                { ...account, updateDate: now - XTREAM_DAILY_UPDATE_MS },
                now
            )
        ).toBe(true);
        expect(
            service.isDue(
                { _id: 'm3u', url: 'http://list' } as PlaylistMeta,
                now
            )
        ).toBe(false);
    });

    it('updates only the imported catalogs, through the backup addresses, then waits a day', async () => {
        db.getXtreamImportStatus.mockImplementation(async (_id, type) =>
            type === 'live' ? 'failed' : 'completed'
        );
        answer({
            types: [
                { type: 'movie', downloaded: true, ...unchanged, added: 2 },
                { type: 'series', downloaded: true, ...unchanged },
            ],
        });

        const result = await service.updateAccount(account);

        expect(db.updateXtreamCatalog).toHaveBeenCalledWith({
            playlistId: 'p',
            types: ['movie', 'series'],
            url: 'http://main.example.invalid',
            fallbackUrls: ['http://backup.example.invalid'],
            username: 'u',
            password: 'secret',
            userAgent: 'Aurora',
        });
        expect(result).toEqual(
            expect.objectContaining({
                status: 'done',
                shrunk: [],
                changed: true,
                updateDate: expect.any(Number),
            })
        );
        expect(db.updateXtreamPlaylistDetails).toHaveBeenCalledWith({
            id: 'p',
            updateDate: (result as { updateDate: number }).updateDate,
        });
        expect(service.changed()?.playlistId).toBe('p');
        expect(service.isUpdating('p')).toBe(false);
    });

    it('keeps the day open when a list was not read, and names a catalog kept by the shrink guard', async () => {
        answer({
            types: [
                { type: 'live', downloaded: false },
                {
                    type: 'movie',
                    downloaded: true,
                    ...unchanged,
                    applied: false,
                    skipped: 'shrunk',
                },
                {
                    type: 'series',
                    downloaded: true,
                    ...unchanged,
                    applied: false,
                    skipped: 'not-imported',
                },
            ],
        });

        const result = await service.updateAccount(account);

        expect(result).toEqual({
            status: 'done',
            outcome: expect.anything(),
            shrunk: ['movie'],
            changed: false,
        });
        // Not marked: the next launch tries again.
        expect(db.updateXtreamPlaylistDetails).not.toHaveBeenCalled();
        expect(service.changed()).toBeNull();
    });

    it('asks a short list applied only for the catalogs Hugo accepted that it updates (C221 c)', async () => {
        db.getXtreamImportStatus.mockImplementation(async (_id, type) =>
            type === 'live' ? 'failed' : 'completed'
        );
        answer({
            types: [
                { type: 'movie', downloaded: true, ...unchanged, removed: 13 },
                { type: 'series', downloaded: true, ...unchanged },
            ],
        });

        // Direct is not updated here: its acceptance goes nowhere.
        const result = await service.updateAccount(account, {
            acceptShrunk: ['movie', 'live'],
        });
        expect(db.updateXtreamCatalog.mock.calls[0][0]).toEqual(
            expect.objectContaining({
                types: ['movie', 'series'],
                acceptShrunk: ['movie'],
            })
        );
        expect(result).toEqual(
            expect.objectContaining({
                shrunk: [],
                changed: true,
                updateDate: expect.any(Number),
            })
        );

        // Nothing accepted, or only what is not updated: never asked.
        await service.updateAccount(account);
        await service.updateAccount(account, { acceptShrunk: ['live'] });
        for (const [request] of db.updateXtreamCatalog.mock.calls.slice(1))
            expect(request).not.toHaveProperty('acceptShrunk');
    });

    it('tells its listeners each update that wrote the day or changed the catalog, once written — never one that did neither (R5-cache, R5-cache-vide)', async () => {
        const heard: XtreamAccountUpdated[] = [];
        const failing = jest.fn(() => {
            throw new Error('a reader failed');
        });
        // The failing reader first: the one after it is told all the same.
        service.observeUpdates(failing);
        const stop = service.observeUpdates((update) => heard.push(update));

        // Read in full, nothing changed: the day moves, the lists stay.
        answer({
            types: [{ type: 'movie', downloaded: true, ...unchanged }],
        });
        const quiet = await service.updateAccount(account);
        expect(heard).toEqual([
            {
                playlistId: 'p',
                changed: false,
                updateDate: (quiet as { updateDate: number }).updateDate,
            },
        ]);
        // Told once the day is in the database.
        expect(
            db.updateXtreamPlaylistDetails.mock.invocationCallOrder[0]
        ).toBeLessThan(failing.mock.invocationCallOrder[0]);

        // A list left unread and nothing changed: no day, nothing told.
        answer({ types: [{ type: 'movie', downloaded: false }] });
        await service.updateAccount(account);
        expect(heard).toHaveLength(1);

        answer({
            types: [
                { type: 'movie', downloaded: true, ...unchanged, removed: 1 },
            ],
        });
        // A reader that throws neither stops the others nor the update.
        await expect(service.updateAccount(account)).resolves.toEqual(
            expect.objectContaining({ status: 'done', changed: true })
        );
        expect(heard[1]).toEqual({
            playlistId: 'p',
            changed: true,
            updateDate: expect.any(Number),
        });
        expect(failing).toHaveBeenCalledTimes(2);

        stop();
        await service.updateAccount(account);
        expect(heard).toHaveLength(2);
        expect(failing).toHaveBeenCalledTimes(3);
    });

    it('a catalog not imported in the worker still lets the day close', async () => {
        answer({
            types: [
                { type: 'live', downloaded: true, ...unchanged },
                {
                    type: 'movie',
                    downloaded: true,
                    ...unchanged,
                    applied: false,
                    skipped: 'not-imported',
                },
                { type: 'series', downloaded: true, ...unchanged },
            ],
        });

        const result = await service.updateAccount(account);

        expect(result).toEqual(
            expect.objectContaining({ changed: false, shrunk: [] })
        );
        expect(db.updateXtreamPlaylistDetails).toHaveBeenCalledTimes(1);
    });

    it('waits for a restore, an unreadable one too, and never runs twice for one account', async () => {
        pending.getOrThrow.mockReturnValueOnce({ playlistId: 'p' });
        expect(await service.updateAccount(account)).toEqual({
            status: 'skipped',
            reason: 'restore',
        });
        pending.getOrThrow.mockImplementationOnce(() => {
            throw new Error('unreadable');
        });
        expect(await service.updateAccount(account)).toEqual({
            status: 'skipped',
            reason: 'restore',
        });
        expect(db.updateXtreamCatalog).not.toHaveBeenCalled();

        let finish: (value: XtreamCatalogUpdateOutcome) => void = () =>
            undefined;
        db.updateXtreamCatalog.mockReturnValue(
            new Promise<XtreamCatalogUpdateOutcome>((resolve) => {
                finish = resolve;
            })
        );
        const first = service.updateAccount(account);
        // Let the import statuses be read before the second call.
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(service.isUpdating('p')).toBe(true);
        expect(await service.updateAccount(account)).toEqual({
            status: 'skipped',
            reason: 'busy',
        });
        finish({ types: [] });
        await first;
        expect(db.updateXtreamCatalog).toHaveBeenCalledTimes(1);
        expect(service.isUpdating('p')).toBe(false);
    });

    it('asks nothing when no catalog is imported, and says when the main process cannot update', async () => {
        db.getXtreamImportStatus.mockResolvedValue('importing');
        expect(await service.updateAccount(account)).toEqual({
            status: 'skipped',
            reason: 'not-imported',
        });
        expect(
            await service.updateAccount({
                _id: 'm3u',
                url: 'x',
            } as PlaylistMeta)
        ).toEqual({ status: 'skipped', reason: 'not-xtream' });
        expect(db.updateXtreamCatalog).not.toHaveBeenCalled();

        db.getXtreamImportStatus.mockResolvedValue('completed');
        answer(null);
        expect(await service.updateAccount(account)).toEqual({
            status: 'unsupported',
        });
        expect(db.updateXtreamPlaylistDetails).not.toHaveBeenCalled();
    });
});
