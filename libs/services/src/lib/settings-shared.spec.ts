import { Settings } from '@iptvnator/shared/interfaces';
import {
    SharedSettingsStore,
    sharedSettingsPatch,
    takeSharedSettings,
} from './settings-shared';
import { DEFAULT_SETTINGS } from './settings-store.defaults';

/**
 * C426 B, 3R-FIREBASE-TITRES-ETRANGERS-F5 (Hugo, 9 Dec 2026 at 02:30: « les
 * titres etrangers ne sont pas envoye vers l'autre pc »): the settings both
 * PCs share, taken from settings read back — and only those.
 */
describe('settings-shared (C426 B)', () => {
    const mine: Settings = {
        ...DEFAULT_SETTINGS,
        showFrenchContentOnly: true,
        showCaptions: false,
    };

    it('takes « Français seul » when it differs, never another setting', () => {
        expect(
            sharedSettingsPatch(mine, {
                showFrenchContentOnly: false,
                showCaptions: true,
            })
        ).toEqual({ showFrenchContentOnly: false });
    });

    it('takes nothing: the same value, another type, nothing, not settings', () => {
        expect(
            sharedSettingsPatch(mine, { showFrenchContentOnly: true })
        ).toBeNull();
        expect(
            sharedSettingsPatch(mine, { showFrenchContentOnly: 'false' })
        ).toBeNull();
        expect(sharedSettingsPatch(mine, { showCaptions: true })).toBeNull();
        expect(sharedSettingsPatch(mine, {})).toBeNull();
        expect(sharedSettingsPatch(mine, null)).toBeNull();
        expect(sharedSettingsPatch(mine, 'x')).toBeNull();
        expect(sharedSettingsPatch(mine, undefined)).toBeNull();
    });

    describe('takeSharedSettings', () => {
        let originalBridge: typeof window.electron;
        let updateMain: jest.Mock;
        let store: SharedSettingsStore & { updateSettings: jest.Mock };

        beforeEach(() => {
            originalBridge = window.electron;
            updateMain = jest.fn(() => Promise.resolve());
            window.electron = {
                ...originalBridge,
                updateSettings: updateMain,
            } as typeof window.electron;
            store = {
                getSettings: () => mine,
                updateSettings: jest.fn(() => Promise.resolve()),
            };
        });

        afterEach(() => {
            window.electron = originalBridge;
        });

        it('saves the patch here and hands the main process the patch alone', async () => {
            await expect(
                takeSharedSettings(store, {
                    showFrenchContentOnly: false,
                    theme: 'x',
                })
            ).resolves.toBe(true);
            expect(store.updateSettings).toHaveBeenCalledTimes(1);
            expect(store.updateSettings).toHaveBeenCalledWith({
                showFrenchContentOnly: false,
            });
            expect(updateMain).toHaveBeenCalledTimes(1);
            expect(updateMain).toHaveBeenCalledWith({
                showFrenchContentOnly: false,
            });
        });

        it('does nothing when nothing differs', async () => {
            await expect(
                takeSharedSettings(store, { showFrenchContentOnly: true })
            ).resolves.toBe(false);
            expect(store.updateSettings).not.toHaveBeenCalled();
            expect(updateMain).not.toHaveBeenCalled();
        });

        it('a main process that refuses never undoes what was taken', async () => {
            updateMain.mockImplementation(() =>
                Promise.reject(new Error('closed'))
            );
            await expect(
                takeSharedSettings(store, { showFrenchContentOnly: false })
            ).resolves.toBe(true);
            expect(store.updateSettings).toHaveBeenCalledTimes(1);
        });

        it('takes it here too without a main process: the web, an older bridge, one that answers nothing', async () => {
            const bridges = [
                undefined,
                { ...originalBridge, updateSettings: undefined },
                {
                    ...originalBridge,
                    updateSettings: jest.fn(() => undefined),
                },
            ] as unknown as (typeof window.electron)[];
            for (const bridge of bridges) {
                window.electron = bridge;
                store.updateSettings.mockClear();
                await expect(
                    takeSharedSettings(store, { showFrenchContentOnly: false })
                ).resolves.toBe(true);
                expect(store.updateSettings).toHaveBeenCalledTimes(1);
            }
        });
    });
});
