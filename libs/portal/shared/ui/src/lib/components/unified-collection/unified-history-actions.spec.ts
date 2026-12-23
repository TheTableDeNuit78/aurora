import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { UnifiedCollectionDataService } from '@iptvnator/portal/shared/data-access';
import {
    CATALOG_LIST_SEARCH,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { DialogService } from '@iptvnator/ui/components';
import { createHistoryActions, HISTORY_PILLS } from './unified-history-actions';

function row(uid: string, contentType: UnifiedCollectionItem['contentType']) {
    return { uid, name: uid, contentType } as UnifiedCollectionItem;
}

describe('createHistoryActions', () => {
    const route = {} as ActivatedRoute;
    let router: { navigate: jest.Mock };
    let dialog: { openConfirmDialog: jest.Mock };
    let snackBar: { open: jest.Mock };
    let data: {
        load: jest.Mock;
        loadedRequest: ReturnType<typeof signal>;
        dropContentType: jest.Mock;
        removeRecentItemsBatch: jest.Mock;
    };

    function setup(
        rows: UnifiedCollectionItem[],
        listSearch: { input: jest.Mock } | null = null
    ) {
        router = { navigate: jest.fn().mockResolvedValue(true) };
        dialog = { openConfirmDialog: jest.fn() };
        snackBar = { open: jest.fn() };
        data = {
            load: jest.fn().mockResolvedValue(null),
            loadedRequest: signal({ scope: 'playlist' }),
            dropContentType: jest.fn(),
            removeRecentItemsBatch: jest.fn().mockResolvedValue(undefined),
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: Router, useValue: router },
                { provide: ActivatedRoute, useValue: route },
                { provide: CATALOG_LIST_SEARCH, useValue: listSearch },
                { provide: DialogService, useValue: dialog },
                { provide: MatSnackBar, useValue: snackBar },
                { provide: UnifiedCollectionDataService, useValue: data },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
            ],
        });
        return TestBed.runInInjectionContext(() =>
            createHistoryActions(signal(rows))
        );
    }

    it('empties every shown row once confirmed, in IPTVnator’s dialog', () => {
        const rows = [row('a', 'movie'), row('b', 'live'), row('c', 'series')];
        const actions = setup(rows);

        actions.clearAll();
        const config = dialog.openConfirmDialog.mock.calls[0][0];
        expect(config).toMatchObject({
            title: 'WORKSPACE.HISTORY.CLEAR_ALL',
            message: 'WORKSPACE.HISTORY.CLEAR_ALL_MESSAGE_PLAYLIST',
            confirmLabel: 'WORKSPACE.HISTORY.CLEAR_ALL',
            tone: 'destructive',
        });
        expect(data.removeRecentItemsBatch).not.toHaveBeenCalled();

        config.onConfirm();
        expect(data.removeRecentItemsBatch).toHaveBeenCalledWith(rows);
        expect(data.dropContentType.mock.calls.map(([kind]) => kind)).toEqual([
            'live',
            'movie',
            'series',
        ]);
        expect([...data.dropContentType.mock.calls[0][1]]).toEqual([
            'a',
            'b',
            'c',
        ]);
    });

    // 3R-COLLECTION-ECRITURE-RATEE-MUETTE-F6
    it('reads the rows again when the database refuses to empty them, and says so', async () => {
        setup([row('a', 'movie')]).clearAll();
        const { onConfirm } = dialog.openConfirmDialog.mock.calls[0][0];
        await onConfirm();
        expect(snackBar.open).not.toHaveBeenCalled();
        expect(data.load).not.toHaveBeenCalled();

        data.removeRecentItemsBatch.mockRejectedValueOnce(
            new Error('SQLite write failed')
        );
        await onConfirm();

        expect(snackBar.open).toHaveBeenCalledWith(
            'WORKSPACE.DASHBOARD.ACTION_FAILED',
            undefined,
            { duration: 6000 }
        );
        expect(data.load.mock.calls).toEqual([
            [{ mode: 'recent', scope: 'playlist' }],
        ]);
    });

    it('names every account when the rows come from all of them', () => {
        const actions = setup([row('a', 'movie')]);
        data.loadedRequest.set({ scope: 'all' });

        actions.clearAll();

        expect(dialog.openConfirmDialog.mock.calls[0][0].message).toBe(
            'WORKSPACE.HISTORY.CLEAR_ALL_MESSAGE_ALL'
        );
    });

    it('asks nothing with no row', () => {
        setup([]).clearAll();

        expect(dialog.openConfirmDialog).not.toHaveBeenCalled();
    });

    // 5-FAVORIS-HISTORIQUE-CHAQUE-LETTRE-F6: each letter was a navigation.
    it('hands each letter to the shell’s search, which writes ?q= once the typing pauses', () => {
        const input = jest.fn();
        const actions = setup([], { input });

        for (const typed of ['a', 'al', '']) actions.filter(typed);

        expect(input.mock.calls).toEqual([['a'], ['al'], ['']]);
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('writes the filter in IPTVnator’s ?q=, in place, without a shell', () => {
        const actions = setup([]);

        actions.filter('ali');
        actions.filter('  ');

        expect(router.navigate.mock.calls).toEqual([
            [
                [],
                {
                    relativeTo: route,
                    queryParams: { q: 'ali' },
                    queryParamsHandling: 'merge',
                    replaceUrl: true,
                },
            ],
            [
                [],
                {
                    relativeTo: route,
                    queryParams: { q: null },
                    queryParamsHandling: 'merge',
                    replaceUrl: true,
                },
            ],
        ]);
    });
});

describe('HISTORY_PILLS', () => {
    it('are the old app’s pills that IPTVnator’s history can fill, in its order', () => {
        expect(HISTORY_PILLS.map((pill) => pill.key)).toEqual([
            'all',
            'movie',
            'series',
            'live',
        ]);
    });
});
