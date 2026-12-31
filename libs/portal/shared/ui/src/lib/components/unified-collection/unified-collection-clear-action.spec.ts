import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import {
    CollectionMode,
    UnifiedCollectionDataService,
} from '@iptvnator/portal/shared/data-access';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { ConfirmDialogData, DialogService } from '@iptvnator/ui/components';
import { createClearCollectionAction } from './unified-collection-clear-action';

const recentItem: UnifiedCollectionItem = {
    uid: 'm3u::playlist-1::one',
    name: 'Channel One',
    contentType: 'live',
    sourceType: 'm3u',
    playlistId: 'playlist-1',
    playlistName: 'Playlist One',
    streamUrl: 'https://example.com/one.m3u8',
};

describe('createClearCollectionAction', () => {
    const openConfirmDialog = jest.fn();
    const data = {
        clearFavorites: jest.fn().mockResolvedValue(undefined),
        clearHistory: jest.fn().mockResolvedValue(undefined),
    };
    const request = { scope: 'playlist', playlistId: 'playlist-1' } as const;
    const dropCurrentType = jest.fn();
    const reload = jest.fn().mockResolvedValue(undefined);
    const snackBar = { open: jest.fn() };

    function createAction(
        mode: CollectionMode,
        items: UnifiedCollectionItem[] = [recentItem]
    ) {
        TestBed.configureTestingModule({
            providers: [
                { provide: DialogService, useValue: { openConfirmDialog } },
                { provide: MatSnackBar, useValue: snackBar },
                {
                    provide: SettingsStore,
                    useValue: { showFrenchContentOnly: signal(true) },
                },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
            ],
        });
        return TestBed.runInInjectionContext(() =>
            createClearCollectionAction({
                mode: signal(mode),
                items: signal(items),
                typeLabelKey: signal('PORTALS.LIVE_TV'),
                request: signal(request),
                data: data as unknown as UnifiedCollectionDataService,
                dropCurrentType,
                reload,
            })
        );
    }

    function lastDialog(): ConfirmDialogData {
        return openConfirmDialog.mock.calls.at(-1)?.[0];
    }

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('asks once, as a destructive Clear, before removing recently viewed rows', () => {
        createAction('recent').run();

        expect(openConfirmDialog).toHaveBeenCalledTimes(1);
        expect(lastDialog()).toMatchObject({
            title: 'WORKSPACE.SHELL.CLEAR_RECENTLY_VIEWED_DIALOG_TITLE',
            message:
                'WORKSPACE.SHELL.CLEAR_RECENTLY_VIEWED_DIALOG_MESSAGE_PLAYLIST',
            confirmLabel: 'CLEAR',
            tone: 'destructive',
        });
        expect(dropCurrentType).not.toHaveBeenCalled();
        expect(data.clearHistory).not.toHaveBeenCalled();

        lastDialog().onConfirm();

        expect(dropCurrentType).toHaveBeenCalledTimes(1);
        // Every channel of the history, not only the rows on screen.
        expect(data.clearHistory.mock.calls).toEqual([
            [request, expect.any(Function), 'live'],
        ]);
        const [, shown] = data.clearHistory.mock.calls[0];
        expect(
            shown([recentItem, { ...recentItem, name: '|DE| Das Erste' }])
        ).toEqual([recentItem]);
        expect(data.clearFavorites).not.toHaveBeenCalled();
    });

    // 3R-COLLECTION-ECRITURE-RATEE-MUETTE-F6
    it.each([
        ['favorites', data.clearFavorites],
        ['recent', data.clearHistory],
    ] as const)(
        'puts the %s rows back when the database refuses, and says so',
        async (mode, write) => {
            createAction(mode).run();
            await lastDialog().onConfirm();
            expect(snackBar.open).not.toHaveBeenCalled();
            expect(reload).not.toHaveBeenCalled();

            write.mockRejectedValueOnce(new Error('SQLite write failed'));
            await lastDialog().onConfirm();

            expect(snackBar.open).toHaveBeenCalledWith(
                'WORKSPACE.DASHBOARD.ACTION_FAILED',
                undefined,
                { duration: 6000 }
            );
            expect(reload).toHaveBeenCalledTimes(1);
        }
    );

    it('asks nothing when the tab on screen has no rows', () => {
        createAction('recent', []).run();

        expect(openConfirmDialog).not.toHaveBeenCalled();
        expect(data.clearHistory).not.toHaveBeenCalled();
    });
});
