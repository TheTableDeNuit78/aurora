import { Theme } from './theme.enum';

export const THEME_PRESETS = [
    { value: Theme.LightTheme, id: 'light', mode: 'light' },
    { value: Theme.DarkTheme, id: 'dark', mode: 'dark' },
    { value: Theme.CreamTheme, id: 'cream', mode: 'light' },
    { value: Theme.MochaTheme, id: 'mocha', mode: 'dark' },
    { value: Theme.NightOwlTheme, id: 'night-owl', mode: 'dark' },
    { value: Theme.BlackOledTheme, id: 'black-oled', mode: 'dark' },
    // Last on purpose: resolveThemePreset falls back to indexes 0 and 1.
    { value: Theme.AuroraTheme, id: 'aurora', mode: 'dark' },
] as const;

export interface ThemePreset {
    readonly value: (typeof THEME_PRESETS)[number]['value'];
    readonly id: (typeof THEME_PRESETS)[number]['id'];
    readonly mode: (typeof THEME_PRESETS)[number]['mode'];
}

/**
 * The app's only theme: Aurora's own look (Hugo, 17 Nov 2026 at 04:03, the
 * night's go: Aurora's look brought into the app; C99 A, 20 Nov 2026 at
 * 20:49: « c99 A », Aurora alone — C38 point 8, « il faut enlever » the other
 * themes). The other presets stay listed for the values saved before, which
 * {@link normalizeTheme} turns into Aurora; nothing picks them any more.
 */
export const DEFAULT_THEME = Theme.AuroraTheme;

/**
 * Set once the app has started with the Aurora preset available. Settings
 * saved before then hold IPTVnator's previous default, System, which nobody
 * picked: `adoptAuroraTheme` switches that value to Aurora on the first start
 * only, so a System chosen afterwards is kept.
 */
export const AURORA_THEME_ADOPTED_KEY = 'aurora:theme-adopted';

/**
 * The id of the preset last put on `<body>`, once written each time one was
 * applied and read before Angular boots (fenêtre 1, 17 Nov 2026). Since C99 A
 * (Aurora alone, 20 Nov 2026) nothing writes or reads it: `early-theme.ts`
 * puts Aurora straight away. The key stays named for the values written
 * before, left in storage untouched.
 */
export const LAST_THEME_PRESET_KEY = 'aurora:theme-preset';

/** The preset with this id, or undefined for anything else. */
export function findThemePresetById(id: unknown): ThemePreset | undefined {
    return THEME_PRESETS.find((preset) => preset.id === id);
}

export function adoptAuroraTheme(saved: Theme, alreadyAdopted: boolean): Theme {
    return !alreadyAdopted && saved === Theme.SystemTheme
        ? Theme.AuroraTheme
        : saved;
}

/**
 * The theme any saved value opens in: Aurora, always (C99 A). Every reader
 * goes through here — the settings read at start, an imported backup,
 * `SettingsService.changeTheme` —, so a Light, Mocha or System picked before
 * opens in Aurora, and System no longer follows Windows.
 */
export function normalizeTheme(_value: unknown): Theme {
    return DEFAULT_THEME;
}

export function resolveThemePreset(
    value: unknown,
    systemDark = false
): ThemePreset {
    return (
        THEME_PRESETS.find((preset) => preset.value === value) ??
        THEME_PRESETS[systemDark ? 1 : 0]
    );
}
