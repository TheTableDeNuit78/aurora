import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideRouter, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import { PlaylistActions } from '@iptvnator/m3u-state';
import { PlaylistInfoComponent } from '@iptvnator/playlist/shared/ui';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    DatabaseService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SourceActivityService,
} from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { ConfirmDialogData, DialogService } from '@iptvnator/ui/components';
import { PlaylistErrorViewComponent } from './playlist-error-view.component';

const XTREAM_PLAYLIST = {
    _id: 'xtream-1',
    title: 'Portal',
    serverUrl: 'http://portal.test',
    username: 'user',
    password: 'pass',
    importDate: '2026-09-30T10:00:00.000Z',
} as PlaylistMeta;

describe('PlaylistErrorViewComponent removal', () => {
    let activity: SourceActivityService;
    let busyDuringDelete: boolean[];
    let deleteResult: Observable<{ success: boolean }>;
    let playlistsService: { deletePlaylist: jest.Mock };
    let dialogService: { openConfirmDialog: jest.Mock };
    let store: { dispatch: jest.Mock };
    let snackBar: { open: jest.Mock };
    let navigate: jest.SpyInstance;

    function setup(): PlaylistErrorViewComponent {
        busyDuringDelete = [];
        deleteResult = of({ success: true });
        playlistsService = {
            deletePlaylist: jest.fn((id: string) => {
                busyDuringDelete.push(activity.isBusy(id));
                return deleteResult;
            }),
        };
        dialogService = { openConfirmDialog: jest.fn() };
        store = { dispatch: jest.fn() };
        snackBar = { open: jest.fn() };

        TestBed.configureTestingModule({
            imports: [PlaylistErrorViewComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: PlaylistContextFacade,
                    useValue: { activePlaylist: signal(XTREAM_PLAYLIST) },
                },
                { provide: PlaylistsService, useValue: playlistsService },
                {
                    provide: DatabaseService,
                    useValue: { createOperationId: () => 'op-1' },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: true },
                },
                { provide: DialogService, useValue: dialogService },
                { provide: MatDialog, useValue: { open: jest.fn() } },
                { provide: MatSnackBar, useValue: snackBar },
                { provide: Store, useValue: store },
                provideRouter([]),
            ],
        });
        activity = TestBed.inject(SourceActivityService);
        navigate = jest
            .spyOn(TestBed.inject(Router), 'navigate')
            .mockResolvedValue(true);
        return TestBed.createComponent(PlaylistErrorViewComponent)
            .componentInstance;
    }

    function confirmRemoval(component: PlaylistErrorViewComponent) {
        component.removeClicked();
        const data = dialogService.openConfirmDialog.mock
            .calls[0][0] as ConfirmDialogData;
        data.onConfirm();
        return data;
    }

    it('opens the editor with a viewport height cap from the error view', () => {
        const component = setup();
        component.openPlaylistDetails();

        expect(TestBed.inject(MatDialog).open).toHaveBeenCalledWith(
            PlaylistInfoComponent,
            expect.objectContaining({
                data: XTREAM_PLAYLIST,
                maxHeight: 'calc(100vh - 32px)',
            })
        );
    });

    it('asks with a named destructive action', () => {
        const component = setup();
        component.removeClicked();

        expect(dialogService.openConfirmDialog).toHaveBeenCalledWith(
            expect.objectContaining({
                confirmLabel: 'HOME.PLAYLISTS.REMOVE',
                tone: 'destructive',
            })
        );
    });

    it('removes through the shared delete action: busy source, Xtream cache, commit, toast', async () => {
        const component = setup();
        confirmRemoval(component);

        await new Promise((resolve) => setTimeout(resolve));

        // The worker delete (with an operation id) drops the Xtream cache.
        expect(playlistsService.deletePlaylist).toHaveBeenCalledWith(
            'xtream-1',
            expect.objectContaining({ operationId: 'op-1' })
        );
        // The source is marked busy while it is deleted, then released.
        expect(busyDuringDelete).toEqual([true]);
        expect(activity.isBusy('xtream-1')).toBe(false);
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.playlistRemovalCommitted({
                playlistId: 'xtream-1',
            })
        );
        expect(snackBar.open).toHaveBeenCalledWith(
            'HOME.PLAYLISTS.REMOVE_DIALOG.SUCCESS',
            undefined,
            { duration: 2000 }
        );
        expect(navigate).toHaveBeenCalledWith(['/']);
    });

    it('keeps the playlist and stays put when the delete fails', async () => {
        const component = setup();
        deleteResult = new Observable((subscriber) =>
            subscriber.error(new Error('worker failed'))
        );

        await component.removePlaylist(XTREAM_PLAYLIST);

        expect(store.dispatch).not.toHaveBeenCalled();
        expect(snackBar.open).not.toHaveBeenCalled();
        expect(navigate).not.toHaveBeenCalled();
        expect(activity.isBusy('xtream-1')).toBe(false);
    });

    it('does not start a second removal while the source is busy', async () => {
        const component = setup();
        const release = activity.begin(['xtream-1']);

        component.removeClicked();
        await component.removePlaylist(XTREAM_PLAYLIST);

        expect(dialogService.openConfirmDialog).not.toHaveBeenCalled();
        expect(playlistsService.deletePlaylist).not.toHaveBeenCalled();
        release();
    });
});

/** The view under a host that projects its own « Réessayer ». */
@Component({
    imports: [PlaylistErrorViewComponent],
    template: `
        <app-playlist-error-view
            title="Failed"
            [viewType]="'ERROR'"
            [showActionButtons]="actions()"
        >
            <button type="button" class="host-retry">Retry</button>
        </app-playlist-error-view>
    `,
})
class RetryHostComponent {
    readonly actions = signal(true);
}

/**
 * C531 (6/n, RELEVE.md § E n° 3): the old app's `Empty` and `ErrorState` in
 * place of IPTVnator's drawings — an icon by kind, never an image, the old
 * `.btn` for the actions, the host's own way out first.
 */
describe('PlaylistErrorViewComponent look', () => {
    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [
                PlaylistErrorViewComponent,
                RetryHostComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: PlaylistContextFacade,
                    useValue: { activePlaylist: signal(XTREAM_PLAYLIST) },
                },
                { provide: PlaylistsService, useValue: {} },
                { provide: DatabaseService, useValue: {} },
                { provide: RuntimeCapabilitiesService, useValue: {} },
                { provide: DialogService, useValue: {} },
                { provide: MatDialog, useValue: {} },
                { provide: MatSnackBar, useValue: {} },
                { provide: Store, useValue: {} },
                provideRouter([]),
            ],
        });
    });

    function render(
        viewType: 'ERROR' | 'EMPTY_CATEGORY' | 'NO_SEARCH_RESULTS',
        inputs: Record<string, unknown> = {}
    ): HTMLElement {
        const fixture = TestBed.createComponent(PlaylistErrorViewComponent);
        fixture.componentRef.setInput('title', 'Title');
        fixture.componentRef.setInput('viewType', viewType);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        return fixture.nativeElement;
    }

    const iconOf = (host: HTMLElement): string | null | undefined =>
        host
            .querySelector('mat-icon.error-view__icon')
            ?.getAttribute('data-mat-icon-name');

    it('draws a failure as the old ErrorState: the warning icon, the danger ink', () => {
        const host = render('ERROR');

        expect(host.querySelector('img')).toBeNull();
        expect(iconOf(host)).toBe('warning');
        expect(
            host
                .querySelector('.error-view')
                ?.classList.contains('error-view--error')
        ).toBe(true);
    });

    it.each(['EMPTY_CATEGORY', 'NO_SEARCH_RESULTS'] as const)(
        'draws %s as the old Empty: the search icon, the dim ink',
        (viewType) => {
            const host = render(viewType, { showActionButtons: false });

            expect(host.querySelector('img')).toBeNull();
            expect(iconOf(host)).toBe('search');
            expect(host.querySelector('.error-view--error')).toBeNull();
            // Nothing to act on: the row holds nothing and hides.
            expect(
                host.querySelector('.error-view__actions:empty')
            ).not.toBeNull();
        }
    );

    it('draws no icon at all without its illustration', () => {
        const host = render('EMPTY_CATEGORY', { showIllustration: false });

        expect(host.querySelector('mat-icon.error-view__icon')).toBeNull();
        expect(host.querySelector('img')).toBeNull();
    });

    it('gives its actions the old .btn, « Supprimer » the danger one', () => {
        const host = render('ERROR');
        const buttons = Array.from(
            host.querySelectorAll<HTMLButtonElement>(
                '.error-view__actions button'
            )
        );

        expect(buttons).toHaveLength(3);
        for (const button of buttons) {
            expect(button.type).toBe('button');
            expect(button.classList).toContain('error-view__button');
            expect(button.classList).not.toContain('mat-mdc-button-base');
        }
        expect(buttons[2].classList).toContain('error-view__button--danger');
    });

    it("puts the host's own way out first in the row", () => {
        const fixture = TestBed.createComponent(RetryHostComponent);
        fixture.detectChanges();
        const row: HTMLElement = fixture.nativeElement.querySelector(
            '.error-view__actions'
        );

        expect(row.firstElementChild?.classList).toContain('host-retry');
        expect(row.querySelectorAll('button')).toHaveLength(4);

        fixture.componentInstance.actions.set(false);
        fixture.detectChanges();

        expect(row.querySelectorAll('button')).toHaveLength(1);
    });
});
