import { DEFAULT_SETTINGS, SettingsStore } from '@iptvnator/services';
import { Language } from '@iptvnator/shared/interfaces';

export type SettingsStoreFake = Pick<
    InstanceType<typeof SettingsStore>,
    'getSettings'
>;

/**
 * A fake settings store, getSettings only: the app's defaults, with the
 * language the getter gives at each read over them.
 */
export const settingsHolding = (
    language: () => Language
): SettingsStoreFake => ({
    getSettings: () => ({ ...DEFAULT_SETTINGS, language: language() }),
});
