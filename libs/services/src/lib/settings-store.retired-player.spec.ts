import { EpgPreferencesService } from './epg-preferences.service';
import { EpgSourceSettingsService } from './epg-source-settings.service';
import { type DestroyableInjector, Injector } from '@angular/core';
import { StorageMap } from '@ngx-pwa/local-storage';
import { of } from 'rxjs';
import { Settings, STORE_KEY, VideoPlayer } from '@iptvnator/shared/interfaces';
import { SettingsStore } from './settings-store.service';
import {
    DEFAULT_SETTINGS,
    HTML5_PLAYER_MOVE_MARK,
} from './settings-store.defaults';
import { restorableSettings } from './playlist-backup-settings';

/**
 * 3R-LECTEURS-HTML5-SEUL-F5 (Hugo, 3 Dec 2026 at 14:18: « garde HTML5 seul,
 * par défaut, et supprime les autres »): a PC, or a backup, that kept MPV or
 * VLC plays everything in the HTML5 player; the double-click, shown with
 * them only, turns off so a live channel starts on one click.
 */
describe('SettingsStore — a kept MPV or VLC', () => {
    let storedSettings: Partial<Settings> | null;
    let injector: DestroyableInjector;
    let storage: {
        get: jest.Mock;
        set: jest.Mock;
    };
    let originalBridge: typeof window.electron;
    let mirror: jest.Mock;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    beforeEach(() => {
        localStorage.removeItem(HTML5_PLAYER_MOVE_MARK);
        originalBridge = window.electron;
        mirror = jest.fn(() => Promise.resolve());
        window.electron = {
            ...originalBridge,
            firebaseBackupMirrorSettings: mirror,
        } as typeof window.electron;
        storedSettings = null;
        storage = {
            get: jest.fn(() => of(storedSettings)),
            set: jest.fn(() => of(undefined)),
        };
        injector = Injector.create({
            providers: [
                EpgPreferencesService,
                SettingsStore,
                EpgSourceSettingsService,
                { provide: StorageMap, useValue: storage },
            ],
        });
    });

    afterEach(() => {
        injector.destroy();
        window.electron = originalBridge;
        localStorage.removeItem(HTML5_PLAYER_MOVE_MARK);
    });

    it.each([
        ['VLC', 'vlc', null],
        ['VLC', 'vlc', '1'],
        ['MPV', 'mpv', null],
        ['MPV', 'mpv', '1'],
    ] as const)(
        'a saved %s loads as HTML5, the double-click off, saved once (%s, mark %s)',
        async (_label, saved, markBefore) => {
            if (markBefore)
                localStorage.setItem(HTML5_PLAYER_MOVE_MARK, markBefore);
            storedSettings = {
                player: saved as unknown as VideoPlayer,
                openStreamOnDoubleClick: true,
                seriesAutoplay: false,
            };
            const store = injector.get(SettingsStore);
            await store.loadSettings();
            await settle();

            expect(store.player()).toBe(VideoPlayer.Html5Player);
            expect(store.openStreamOnDoubleClick()).toBe(false);
            expect(storage.set).toHaveBeenCalledTimes(1);
            expect(storage.set).toHaveBeenLastCalledWith(
                STORE_KEY.Settings,
                expect.objectContaining({
                    player: VideoPlayer.Html5Player,
                    openStreamOnDoubleClick: false,
                    seriesAutoplay: false,
                })
            );
            expect(localStorage.getItem(HTML5_PLAYER_MOVE_MARK)).toBe('1');
            // Already so at load, before the save writes both again: the
            // first copy handed to the Firebase backup.
            expect(mirror.mock.calls[0][0]).toMatchObject({
                player: VideoPlayer.Html5Player,
                openStreamOnDoubleClick: false,
            });
        }
    );

    it('a restored MPV comes back as HTML5, the double-click off', async () => {
        const store = injector.get(SettingsStore);
        await expect(
            store.applyRestoredSettings({
                player: 'mpv',
                openStreamOnDoubleClick: true,
            })
        ).resolves.toBe(true);

        expect(store.getSettings()).toEqual(
            expect.objectContaining({
                player: VideoPlayer.Html5Player,
                openStreamOnDoubleClick: false,
            })
        );
    });

    it('a backup file that kept VLC comes back as HTML5, the double-click off', async () => {
        const patch = await restorableSettings(
            { player: 'vlc', openStreamOnDoubleClick: true },
            DEFAULT_SETTINGS
        );

        expect(patch).toEqual(
            expect.objectContaining({
                player: VideoPlayer.Html5Player,
                openStreamOnDoubleClick: false,
            })
        );
    });

    it('a saved HTML5 player keeps its double-click, nothing written', async () => {
        storedSettings = {
            player: VideoPlayer.Html5Player,
            openStreamOnDoubleClick: true,
        };
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        await settle();

        expect(store.player()).toBe(VideoPlayer.Html5Player);
        expect(store.openStreamOnDoubleClick()).toBe(true);
        expect(storage.set).not.toHaveBeenCalled();
    });
});
