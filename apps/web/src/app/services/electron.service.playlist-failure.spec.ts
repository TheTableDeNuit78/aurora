import { TestBed } from '@angular/core/testing';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import {
    PLAYLIST_PARSE_BY_URL,
    PLAYLIST_UPDATE,
} from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { ElectronService } from './electron.service';

/**
 * 3R-TEL-BANDEAU-LISTE-CODE-F4 (C481 C, Hugo, 10 Dec 2026 at 14:14: « C »;
 * his go at 14:55): a list by address that could not be fetched, said in
 * plain words — the same as the phone. The texts are the main's own through
 * Electron's IPC (read on 10 Dec 2026: notes/fenetre-4-travail/
 * apres-nuit-10dec/liste-code/preuve-texte-pc.cjs).
 */
describe('ElectronService — a list by address that could not be fetched', () => {
    const electronBridge = {
        fetchPlaylistByUrl: jest.fn(),
        updatePlaylistFromFilePath: jest.fn(),
    };
    const store = { dispatch: jest.fn() };
    const snackBar = { open: jest.fn() };
    let service: ElectronService;

    const ipc = (error: string) =>
        new Error(
            `Error invoking remote method 'fetch-playlist-by-url': ${error}`
        );
    const notFound = () =>
        ipc('Error: getaddrinfo ENOTFOUND liste-introuvable.invalid');
    const refused = () => ipc('Error: connect ECONNREFUSED 127.0.0.1:1');
    const missing = () => ipc('Error: Request failed with status code 404');

    beforeEach(() => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: electronBridge,
        });
        electronBridge.fetchPlaylistByUrl.mockReset();
        electronBridge.updatePlaylistFromFilePath.mockReset();
        store.dispatch.mockReset();
        snackBar.open.mockReset().mockResolvedValue(null);

        TestBed.configureTestingModule({
            providers: [
                ElectronService,
                {
                    provide: DialogService,
                    useValue: { openConfirmDialog: jest.fn() },
                },
                { provide: LazySnackBar, useValue: snackBar },
                {
                    provide: SettingsStore,
                    useValue: {
                        getTrustOptions: jest.fn(() => ({
                            trustedInsecureTlsHosts: [],
                            trustedPrivateNetworkEpgUrls: [],
                        })),
                    },
                },
                { provide: Store, useValue: store },
                {
                    provide: TranslateService,
                    useValue: { instant: jest.fn((key: string) => key) },
                },
            ],
        });
        service = TestBed.inject(ElectronService);
    });

    afterEach(() => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: undefined,
        });
        jest.restoreAllMocks();
    });

    const add = async (failure: Error) => {
        electronBridge.fetchPlaylistByUrl.mockRejectedValueOnce(failure);
        await service.sendIpcEvent(PLAYLIST_PARSE_BY_URL, {
            url: 'http://liste-introuvable.invalid/liste.m3u',
        });
        await new Promise((resolve) => setTimeout(resolve));
    };
    const refresh = (failure: Error) => {
        electronBridge.fetchPlaylistByUrl.mockRejectedValueOnce(failure);
        return service.sendIpcEvent(PLAYLIST_UPDATE, {
            id: 'playlist-1',
            url: 'http://liste-introuvable.invalid/liste.m3u',
            title: 'Ma liste',
        });
    };
    const cases: [string, () => Error, string][] = [
        [
            'its name is not found',
            notFound,
            'HOME.URL_UPLOAD.ERROR_HOST_NOT_FOUND',
        ],
        [
            'its provider let no connection in',
            refused,
            'PORTALS.REQUEST_ERRORS.PROVIDER_UNREACHABLE',
        ],
        ['it is missing', missing, 'HOME.URL_UPLOAD.ERROR_404'],
    ];

    it.each(cases)(
        'says on adding it that %s',
        async (_label, failure, sentence) => {
            await add(failure());

            expect(snackBar.open).toHaveBeenCalledTimes(1);
            expect(snackBar.open).toHaveBeenCalledWith(sentence, 'CLOSE', {
                duration: 5000,
            });
        }
    );

    it.each(cases)(
        'says on refreshing it that %s, once the toast is asked for',
        async (_label, failure, sentence) => {
            await refresh(failure());

            expect(snackBar.open).toHaveBeenCalledTimes(1);
            expect(snackBar.open).toHaveBeenCalledWith(sentence, 'CLOSE', {
                duration: 5000,
            });
            expect(store.dispatch).not.toHaveBeenCalled();
        }
    );

    it('keeps the detailed sentence when the helper does not load', async () => {
        service.loadRequestFailureToasts = () =>
            Promise.reject(new Error('chunk not loaded'));

        await add(notFound());
        await refresh(refused());

        expect(snackBar.open.mock.calls).toEqual([
            ['HOME.URL_UPLOAD.ERROR_FETCH_FAILED', 'CLOSE', { duration: 5000 }],
            ['HOME.URL_UPLOAD.ERROR_FETCH_FAILED', 'CLOSE', { duration: 5000 }],
        ]);
    });

    it("keeps a local file's own sentence, whatever its text", async () => {
        electronBridge.updatePlaylistFromFilePath.mockRejectedValue(
            new Error('read ETIMEDOUT')
        );
        const load = jest.spyOn(service, 'loadRequestFailureToasts');

        await service.sendIpcEvent(PLAYLIST_UPDATE, {
            id: 'playlist-1',
            filePath: 'C:/listes/ma-liste.m3u',
            title: 'Ma liste',
        });

        expect(electronBridge.updatePlaylistFromFilePath).toHaveBeenCalledTimes(
            1
        );
        expect(load).not.toHaveBeenCalled();
        expect(snackBar.open).toHaveBeenCalledWith(
            'HOME.PLAYLISTS.PLAYLIST_UPDATE_ERROR',
            'CLOSE',
            { duration: 5000 }
        );
    });
});
