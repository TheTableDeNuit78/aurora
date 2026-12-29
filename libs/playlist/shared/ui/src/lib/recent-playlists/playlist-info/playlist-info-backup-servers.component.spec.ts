import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';
import { of, Subject, throwError } from 'rxjs';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { PlaylistActions } from '@iptvnator/m3u-state';
import {
    DatabaseService,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { Playlist } from '@iptvnator/shared/interfaces';
import { PlaylistInfoComponent } from './playlist-info.component';
import { STALKER_PLAYLIST_CONNECTION_EDITOR } from './stalker-playlist-connection-editor.token';

/**
 * C96-2 B: an Xtream account's backup addresses in its edit dialog — shown one
 * per line, checked, saved as a clean list; an M3U playlist has no such field.
 */
describe('PlaylistInfoComponent backup addresses', () => {
    const base = {
        id: 'playlist-1',
        _id: 'playlist-1',
        title: 'Old Xtream',
        count: 0,
        importDate: '2026-04-01T00:00:00.000Z',
        autoRefresh: false,
    };
    const xtream = {
        ...base,
        serverUrl: 'http://old.example:8080',
        username: 'old-user',
        password: 'old-pass',
        backupServerUrls: ['http://backup-1.example:8080'],
    } as Playlist & { id: string };
    const m3u = {
        ...base,
        title: 'My Playlist',
        url: 'https://example.com/playlist.m3u',
    } as Playlist & { id: string };

    function render(playlist: Playlist & { id: string }, desktop = false) {
        TestBed.configureTestingModule({
            imports: [PlaylistInfoComponent, TranslateModule.forRoot()],
            providers: [
                { provide: MAT_DIALOG_DATA, useValue: playlist },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylistById: jest.fn(() => of(playlist)),
                        getRawPlaylistById: jest.fn(() => of('#EXTM3U\n')),
                        updatePlaylistMeta: jest.fn((saved) => of(saved)),
                    },
                },
                {
                    provide: DatabaseService,
                    useValue: { updateXtreamPlaylistDetails: jest.fn() },
                },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: { supportsDataManagement: false },
                },
                { provide: Store, useValue: { dispatch: jest.fn() } },
                {
                    provide: SettingsStore,
                    useValue: { getSettings: jest.fn(() => ({ epgUrl: [] })) },
                },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                {
                    provide: MatDialogRef,
                    useValue: {
                        beforeClosed: () => new Subject<void>(),
                        close: jest.fn(),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsDesktopFileSave: false,
                        supportsXtreamSqliteDataSource: desktop,
                    },
                },
                { provide: STALKER_PLAYLIST_CONNECTION_EDITOR, useValue: {} },
            ],
        });
        const fixture = TestBed.createComponent(PlaylistInfoComponent);
        fixture.detectChanges();
        return fixture;
    }

    it('shows the backup addresses of an Xtream account, one per line, and saves the edited list', async () => {
        const fixture = render(xtream);
        const component = fixture.componentInstance;

        const field = fixture.nativeElement.querySelector(
            '[data-test-id="xtream-backup-urls"]'
        ) as HTMLTextAreaElement;
        expect(field.value).toBe('http://backup-1.example:8080');

        const control =
            component.playlistDetails.controls['backupServerUrlsText'];
        control.setValue('ftp://nope.example');
        expect(control.errors).toEqual({
            xtreamBackupServerUrls: { invalid: 'ftp://nope.example' },
        });
        // Defect #21 (window 5, 20 Nov 2026 at 22:32): a phrase is not three
        // servers — the field refuses it and quotes it whole.
        control.setValue('pas une adresse');
        expect(control.errors).toEqual({
            xtreamBackupServerUrls: { invalid: 'pas une adresse' },
        });
        control.setValue(
            'http://backup-1.example:8080\nbackup-2.example http://old.example:8080'
        );
        expect(control.valid).toBe(true);

        const { open } = TestBed.inject(MatSnackBar) as unknown as {
            open: jest.Mock;
        };
        const { close } = TestBed.inject(MatDialogRef) as unknown as {
            close: jest.Mock;
        };
        const dispatch = TestBed.inject(Store).dispatch as jest.Mock;
        const write = TestBed.inject(PlaylistsService)
            .updatePlaylistMeta as jest.Mock;
        const says = () => open.mock.calls.map(([message]) => message);

        // Refused: said, and the dialog stays, with what he typed.
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        write.mockReturnValueOnce(throwError(() => new Error('refused')));
        await component.saveChanges(component.playlistDetails.value);
        consoleError.mockRestore();
        expect(says()).toEqual(['HOME.PLAYLISTS.PLAYLIST_UPDATE_FAILED']);
        expect(dispatch).not.toHaveBeenCalled();
        expect(close).not.toHaveBeenCalled();
        open.mockClear();

        // Nothing is said before it is written.
        const written = new Subject<Playlist>();
        write.mockReturnValueOnce(written);
        const saving = component.saveChanges(component.playlistDetails.value);
        await new Promise((done) => setTimeout(done));
        expect(write).toHaveBeenCalledTimes(2);
        expect(open).not.toHaveBeenCalled();
        expect(close).not.toHaveBeenCalled();
        written.next(xtream);
        await saving;
        expect(says()).toEqual(['HOME.PLAYLISTS.PLAYLIST_UPDATE_SUCCESS']);
        expect(close).toHaveBeenCalledTimes(1);

        const saved = dispatch.mock.calls
            .map(([action]) => action)
            .find(
                (action) =>
                    action.type === PlaylistActions.updatePlaylistMeta.type
            ).playlist;
        expect(saved.backupServerUrls).toEqual([
            'http://backup-1.example:8080',
            'http://backup-2.example',
        ]);
        expect(saved).not.toHaveProperty('backupServerUrlsText');
        expect(write).toHaveBeenLastCalledWith(saved);
    });

    // 3R-ECRANS-IPTVNATOR (Hugo, 19 Dec 2026 at 01:12): the order and the pair
    // of « Ajoute ton abonnement ».
    it('asks in the order of the screen that adds an account, the access side by side', () => {
        const host = render(xtream, true).nativeElement as HTMLElement;
        const body = host.querySelector('.playlist-info-body') as HTMLElement;
        const fields = [
            ...body.querySelectorAll(
                '[formControlName], app-xtream-content-selection'
            ),
        ].map(
            (field) =>
                field.getAttribute('formControlName') ??
                field.tagName.toLowerCase()
        );

        expect(fields.slice(0, 6)).toEqual([
            'title',
            'serverUrl',
            'backupServerUrlsText',
            'username',
            'password',
            'app-xtream-content-selection',
        ]);
        expect(
            [
                ...body.querySelectorAll(
                    '.playlist-info-pair [formControlName]'
                ),
            ].map((field) => field.getAttribute('formControlName'))
        ).toEqual(['username', 'password']);
    });

    it('leaves no empty pair in the box of a playlist without access', () => {
        const pair = (render(m3u).nativeElement as HTMLElement).querySelector(
            '.playlist-info-pair'
        );

        // `:empty` hides it; a space or a text in it would leave a hole.
        expect(pair?.matches(':empty')).toBe(true);
    });

    it('has no backups field for an M3U playlist', () => {
        const fixture = render(m3u);
        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="xtream-backup-urls"]'
            )
        ).toBeNull();
        expect(
            fixture.componentInstance.playlistDetails.controls[
                'backupServerUrlsText'
            ]
        ).toBeUndefined();
    });
});
