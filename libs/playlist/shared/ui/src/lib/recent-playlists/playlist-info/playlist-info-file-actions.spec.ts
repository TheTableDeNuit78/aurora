import { Clipboard } from '@angular/cdk/clipboard';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import {
    PlaylistsService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { PlaylistInfoFileActions } from './playlist-info-file-actions';

const DEFAULT_FILE_NAME = 'HOME.PLAYLISTS.INFO_DIALOG.EXPORT_DEFAULT_FILE_NAME';
const EXPORT_FILE_TYPE = 'HOME.PLAYLISTS.INFO_DIALOG.EXPORT_FILE_TYPE';

/*
 * An untitled playlist is exported under a name in Aurora's language: IPTVnator
 * fell back to the English « exported » (Hugo, 17 Nov 2026 at 01:28: « qu'il
 * manque pas des mots »). Kept apart from playlist-info.component.spec.ts,
 * which is at the 1 200-line ceiling of tools/eslint/max-lines-config.mjs.
 */
describe('PlaylistInfoFileActions', () => {
    const originalElectron = window.electron;
    let runtime: { supportsDesktopFileSave: boolean };

    function createActions(title: string): PlaylistInfoFileActions {
        const playlist = { _id: 'playlist-1', title } as PlaylistMeta;
        return TestBed.runInInjectionContext(
            () =>
                new PlaylistInfoFileActions(
                    () => playlist,
                    () => undefined
                )
        );
    }

    beforeEach(() => {
        runtime = { supportsDesktopFileSave: false };
        TestBed.configureTestingModule({
            providers: [
                { provide: Clipboard, useValue: { copy: jest.fn() } },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getRawPlaylistById: jest.fn(() => of('#EXTM3U\n')),
                    },
                },
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                {
                    provide: TranslateService,
                    useValue: { instant: jest.fn((key: string) => key) },
                },
            ],
        });
    });

    afterEach(() => {
        jest.restoreAllMocks();
        window.electron = originalElectron;
    });

    it('offers an untitled export under a name in Aurora’s language', async () => {
        runtime.supportsDesktopFileSave = true;
        window.electron = {
            saveFileDialog: jest.fn().mockResolvedValue(undefined),
            writeFile: jest.fn(),
        } as Partial<typeof window.electron> as typeof window.electron;

        await createActions('').exportPlaylist();

        expect(window.electron.saveFileDialog).toHaveBeenCalledWith(
            `${DEFAULT_FILE_NAME}.m3u8`,
            [{ name: EXPORT_FILE_TYPE, extensions: ['m3u8', 'm3u'] }]
        );
        expect(window.electron.writeFile).not.toHaveBeenCalled();
    });

    it('downloads an untitled export under a name in Aurora’s language', async () => {
        let downloadName: string | null = null;
        jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
            function (this: HTMLAnchorElement) {
                downloadName = this.getAttribute('download');
            }
        );

        await createActions('').exportPlaylist();

        expect(downloadName).toBe(`${DEFAULT_FILE_NAME}.m3u`);
    });

    it('keeps a titled playlist’s own name in the browser download', async () => {
        let downloadName: string | null = null;
        jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
            function (this: HTMLAnchorElement) {
                downloadName = this.getAttribute('download');
            }
        );

        await createActions('My Playlist').exportPlaylist();

        // IPTVnator's browser download keeps the bare title (no extension):
        // unchanged, as written in notes/fenetre-5-tache-10.md, point 4.
        expect(downloadName).toBe('My Playlist');
    });
});
