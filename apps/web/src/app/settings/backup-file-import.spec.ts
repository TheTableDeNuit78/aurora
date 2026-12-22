import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { PlaylistActions, selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { PlaylistsService } from '@iptvnator/services';
import {
    PlaylistBackupImportSummary,
    PlaylistBackupService,
} from '@iptvnator/services/playlist-backup';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { MockProvider } from 'ng-mocks';
import { of } from 'rxjs';
import {
    importBackupText,
    restoreDroppedBackup,
    RESTORED_SOURCES_WAIT_MS,
} from './backup-file-import';

// 3B-SAUVEGARDE-FICHIER (Hugo, 1 Dec 2026 at 13:06: « j'ai plus qu'à
// déposer ce fichier, ça se connecte automatiquement »; 3 Dec 2026 at 19:10:
// « fini la sauvegarde dans un fichier »).

const BACKUP = JSON.stringify({
    kind: 'iptvnator-playlist-backup',
    version: 1,
    playlists: [],
});

const summaryOf = (
    counts: Partial<PlaylistBackupImportSummary>
): PlaylistBackupImportSummary => ({
    imported: 0,
    merged: 0,
    skipped: 0,
    failed: 0,
    errors: [],
    ...counts,
});

const xtream = {
    _id: 'restored-xtream',
    title: 'Mon compte',
    serverUrl: 'http://provider.test',
} as PlaylistMeta;
const m3u = { _id: 'restored-m3u', title: 'Ma liste' } as PlaylistMeta;

const fileOf = (text: string, name = 'aurora-sauvegarde-2026-12-03.json') =>
    ({ name, text: () => Promise.resolve(text) }) as unknown as File;

describe('restoreDroppedBackup', () => {
    let importBackup: jest.Mock;
    let getAllData: jest.Mock;
    let reconcile: jest.Mock;
    let store: MockStore;
    let navigate: jest.SpyInstance;

    function configure(existing: PlaylistMeta[], listed: PlaylistMeta[]) {
        importBackup = jest.fn();
        getAllData = jest.fn(() => of(existing));
        reconcile = jest.fn();
        TestBed.configureTestingModule({
            providers: [
                provideRouter([]),
                MockProvider(PlaylistBackupService, { importBackup }),
                MockProvider(XtreamStore, {
                    reconcilePendingRestoreBlock: reconcile,
                }),
                { provide: PlaylistsService, useValue: { getAllData } },
                provideMockStore({
                    selectors: [
                        { selector: selectAllPlaylistsMeta, value: listed },
                    ],
                }),
            ],
        });
        store = TestBed.inject(MockStore);
        jest.spyOn(store, 'dispatch');
        navigate = jest
            .spyOn(TestBed.inject(Router), 'navigate')
            .mockResolvedValue(true);
        return TestBed.inject(Injector);
    }

    it('takes the file back, then opens its first account on a fresh install', async () => {
        const injector = configure([], [xtream, m3u]);
        importBackup.mockResolvedValue(summaryOf({ imported: 2 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: true, restored: 2, failed: 0 });
        expect(importBackup).toHaveBeenCalledWith(BACKUP, expect.any(Function));
        expect(reconcile).toHaveBeenCalledTimes(1);
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.removeAllPlaylists()
        );
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.loadPlaylists()
        );
        // The account connects with its restored login: its catalog opens.
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'restored-xtream',
            'vod',
        ]);
    });

    it('opens the Xtream account before an M3U list: its catalog is the one to import', async () => {
        const injector = configure([], [m3u, xtream]);
        importBackup.mockResolvedValue(summaryOf({ imported: 2 }));

        await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            'restored-xtream',
            'vod',
        ]);
    });

    it('still restores, without moving, when the saved list cannot be read', async () => {
        const injector = configure([], [xtream]);
        getAllData.mockImplementation(() => {
            throw new Error('database locked');
        });
        importBackup.mockResolvedValue(summaryOf({ imported: 1 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: true, restored: 1, failed: 0 });
        expect(importBackup).toHaveBeenCalledTimes(1);
        expect(navigate).not.toHaveBeenCalled();
    });

    it('waits for the reloaded list before opening the account', async () => {
        jest.useFakeTimers();
        try {
            const injector = configure([], []);
            importBackup.mockResolvedValue(summaryOf({ imported: 1 }));

            const running = restoreDroppedBackup(injector, fileOf(BACKUP));
            for (let i = 0; i < 20; i++) await Promise.resolve();
            expect(navigate).not.toHaveBeenCalled();

            store.overrideSelector(selectAllPlaylistsMeta, [m3u]);
            store.refreshState();
            await expect(running).resolves.toEqual({
                ok: true,
                restored: 1,
                failed: 0,
            });
            expect(navigate).toHaveBeenCalledWith([
                '/workspace',
                'playlists',
                'restored-m3u',
            ]);
        } finally {
            jest.useRealTimers();
        }
    });

    it('stays on the dashboard when the list never comes', async () => {
        jest.useFakeTimers();
        try {
            const injector = configure([], []);
            importBackup.mockResolvedValue(summaryOf({ imported: 1 }));

            const running = restoreDroppedBackup(injector, fileOf(BACKUP));
            for (let i = 0; i < 20; i++) await Promise.resolve();
            jest.advanceTimersByTime(RESTORED_SOURCES_WAIT_MS);

            await expect(running).resolves.toEqual({
                ok: true,
                restored: 1,
                failed: 0,
            });
            expect(navigate).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
    });

    it('never leaves the current page when sources were already there', async () => {
        const injector = configure([m3u], [m3u, xtream]);
        importBackup.mockResolvedValue(summaryOf({ imported: 1, merged: 1 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: true, restored: 2, failed: 0 });
        expect(navigate).not.toHaveBeenCalled();
    });

    it('says how many sources failed beside the restored ones', async () => {
        const injector = configure([], [xtream]);
        importBackup.mockResolvedValue(summaryOf({ imported: 1, failed: 2 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: true, restored: 1, failed: 2 });
        expect(navigate).toHaveBeenCalledTimes(1);
    });

    it('refuses, and opens nothing, when no source could come back', async () => {
        const injector = configure([], [xtream]);
        importBackup.mockResolvedValue(summaryOf({ failed: 1 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: false, reason: 'restore-failed' });
        expect(navigate).not.toHaveBeenCalled();
    });

    it.each([
        ['broken JSON', '{broken'],
        ['another JSON', '{"name":"package"}'],
        ['a JSON list', '[]'],
        ['null', 'null'],
    ])(
        'says a file is no backup (%s), and touches nothing',
        async (_, text) => {
            const injector = configure([], [xtream]);

            const result = await restoreDroppedBackup(injector, fileOf(text));

            expect(result).toEqual({ ok: false, reason: 'not-backup' });
            expect(importBackup).not.toHaveBeenCalled();
            expect(store.dispatch).not.toHaveBeenCalled();
            expect(navigate).not.toHaveBeenCalled();
        }
    );

    it('says an unreadable file could not be read', async () => {
        const injector = configure([], [xtream]);
        const file = {
            name: 'aurora-sauvegarde.json',
            text: () => Promise.reject(new Error('locked')),
        } as unknown as File;

        const result = await restoreDroppedBackup(injector, file);

        expect(result).toEqual({ ok: false, reason: 'read-error' });
        expect(importBackup).not.toHaveBeenCalled();
    });

    it('says the restore failed when the backup service throws', async () => {
        const injector = configure([], [xtream]);
        importBackup.mockRejectedValue(
            new Error('Unsupported backup version.')
        );

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: false, reason: 'restore-failed' });
        expect(navigate).not.toHaveBeenCalled();
    });

    it('takes a second dropped file back after a first one', async () => {
        const injector = configure([], [xtream]);
        importBackup.mockResolvedValue(summaryOf({ imported: 1 }));
        await restoreDroppedBackup(injector, fileOf(BACKUP));
        getAllData.mockReturnValue(of([xtream]));
        importBackup.mockResolvedValue(summaryOf({ merged: 1 }));

        const result = await restoreDroppedBackup(injector, fileOf(BACKUP));

        expect(result).toEqual({ ok: true, restored: 1, failed: 0 });
        expect(importBackup).toHaveBeenCalledTimes(2);
        // Only the fresh install opened the account.
        expect(navigate).toHaveBeenCalledTimes(1);
    });
});

describe('importBackupText', () => {
    it('reloads the source list only when the file changed something', async () => {
        const importBackup = jest
            .fn()
            .mockResolvedValue(summaryOf({ skipped: 1 }));
        const reconcile = jest.fn();
        TestBed.configureTestingModule({
            providers: [
                MockProvider(PlaylistBackupService, { importBackup }),
                MockProvider(XtreamStore, {
                    reconcilePendingRestoreBlock: reconcile,
                }),
                provideMockStore(),
            ],
        });
        const store = TestBed.inject(MockStore);
        jest.spyOn(store, 'dispatch');

        const summary = await importBackupText(
            TestBed.inject(Injector),
            BACKUP
        );

        expect(summary).toEqual(summaryOf({ skipped: 1 }));
        expect(reconcile).toHaveBeenCalledTimes(1);
        expect(store.dispatch).not.toHaveBeenCalled();
    });
});
