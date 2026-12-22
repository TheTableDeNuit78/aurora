import { EpgPreferencesService } from './epg-preferences.service';
import { EpgSourceSettingsService } from './epg-source-settings.service';
import { type DestroyableInjector, Injector } from '@angular/core';
import { getState } from '@ngrx/signals';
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
 * VLC plays everything in the HTML5 player. C514 A (Hugo, 11 Dec 2026 at
 * 18:26: « 514A »): IPTVnator's hidden double-click to start a channel left
 * the app — a value saved before, here, in a restore or in a backup file,
 * is dropped, so a live channel starts on one click everywhere.
 */
describe('SettingsStore — a kept MPV or VLC, a kept double-click', () => {
    let storedSettings: Partial<Settings> | null;
    let injector: DestroyableInjector;
    let storage: {
        get: jest.Mock;
        set: jest.Mock;
    };
    let originalBridge: typeof window.electron;
    let mirror: jest.Mock;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const RETIRED = 'openStreamOnDoubleClick';
    /** A setting saved before C514 A, which `Settings` no longer has. */
    const saved = (values: Record<string, unknown>) =>
        values as Partial<Settings>;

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
        jest.restoreAllMocks();
        window.electron = originalBridge;
        localStorage.removeItem(HTML5_PLAYER_MOVE_MARK);
    });

    it.each([
        ['VLC', 'vlc', null],
        ['VLC', 'vlc', '1'],
        ['MPV', 'mpv', null],
        ['MPV', 'mpv', '1'],
    ] as const)(
        'a saved %s loads as HTML5, its double-click dropped, saved once (%s, mark %s)',
        async (_label, player, markBefore) => {
            if (markBefore)
                localStorage.setItem(HTML5_PLAYER_MOVE_MARK, markBefore);
            storedSettings = saved({
                player,
                [RETIRED]: true,
                seriesAutoplay: false,
            });
            const store = injector.get(SettingsStore);
            await store.loadSettings();
            await settle();

            expect(store.player()).toBe(VideoPlayer.Html5Player);
            expect(store.getSettings()).not.toHaveProperty(RETIRED);
            expect(storage.set).toHaveBeenCalledTimes(1);
            expect(storage.set).toHaveBeenLastCalledWith(
                STORE_KEY.Settings,
                expect.objectContaining({
                    player: VideoPlayer.Html5Player,
                    seriesAutoplay: false,
                })
            );
            expect(storage.set.mock.calls[0][1]).not.toHaveProperty(RETIRED);
            expect(localStorage.getItem(HTML5_PLAYER_MOVE_MARK)).toBe('1');
            // Already so at load, before the save writes it again: the first
            // copy handed to the Firebase backup.
            expect(mirror.mock.calls[0][0]).toMatchObject({
                player: VideoPlayer.Html5Player,
            });
            expect(mirror.mock.calls[0][0]).not.toHaveProperty(RETIRED);
        }
    );

    it('a restored MPV comes back as HTML5, its double-click left behind', async () => {
        const store = injector.get(SettingsStore);
        await expect(
            store.applyRestoredSettings({
                player: 'mpv',
                [RETIRED]: true,
            })
        ).resolves.toBe(true);

        expect(store.getSettings()).toEqual(
            expect.objectContaining({ player: VideoPlayer.Html5Player })
        );
        expect(store.getSettings()).not.toHaveProperty(RETIRED);
    });

    it('a restore that holds only the double-click changes and writes nothing', async () => {
        const store = injector.get(SettingsStore);
        const before = store.getSettings();
        await expect(
            store.applyRestoredSettings({ [RETIRED]: true })
        ).resolves.toBe(false);

        expect(store.getSettings()).toEqual(before);
        expect(store.getSettings()).not.toHaveProperty(RETIRED);
        expect(storage.set).not.toHaveBeenCalled();
    });

    // 3R-THEMES-RESTE-MORT-F4: the theme (Aurora alone, C99 A) and the fill
    // behind the player (C181 a) left the app as the double-click did.
    it('a restore that holds only a theme and an ambient fill writes nothing', async () => {
        const store = injector.get(SettingsStore);
        const before = store.getSettings();
        await expect(
            store.applyRestoredSettings({
                theme: 'LIGHT_THEME',
                playerAmbientMode: true,
            })
        ).resolves.toBe(false);

        expect(store.getSettings()).toEqual(before);
        expect(storage.set).not.toHaveBeenCalled();
    });

    it('a backup file that kept VLC and the double-click comes back as HTML5 alone', async () => {
        const patch = await restorableSettings(
            { player: 'vlc', [RETIRED]: true },
            DEFAULT_SETTINGS
        );

        expect(patch).toEqual({ player: VideoPlayer.Html5Player });
    });

    it('a saved HTML5 player loses its double-click at load, nothing written', async () => {
        storedSettings = saved({
            player: VideoPlayer.Html5Player,
            [RETIRED]: true,
        });
        // @ngrx/signals' patchState already ignores a field the state does
        // not declare, but warns about it in development at every start:
        // the load drops the old value before, so nothing is said.
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        await settle();

        expect(store.player()).toBe(VideoPlayer.Html5Player);
        expect(store.getSettings()).not.toHaveProperty(RETIRED);
        expect(getState(store)).not.toHaveProperty(RETIRED);
        expect(RETIRED in store).toBe(false);
        expect(
            warn.mock.calls.filter((call) =>
                String(call[0]).includes(`unknown state slice '${RETIRED}'`)
            )
        ).toEqual([]);
        expect(storage.set).not.toHaveBeenCalled();
    });

    it('the next save writes the settings without the double-click', async () => {
        storedSettings = saved({
            player: VideoPlayer.Html5Player,
            [RETIRED]: true,
        });
        const store = injector.get(SettingsStore);
        await store.loadSettings();
        await settle();
        await store.updateSettings({ seriesAutoplay: false });

        expect(storage.set).toHaveBeenLastCalledWith(
            STORE_KEY.Settings,
            expect.objectContaining({ seriesAutoplay: false })
        );
        expect(storage.set.mock.lastCall?.[1]).not.toHaveProperty(RETIRED);
    });
});
