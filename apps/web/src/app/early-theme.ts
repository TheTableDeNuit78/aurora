import {
    DEFAULT_THEME,
    resolveThemePreset,
    type ThemePreset,
} from '@iptvnator/shared/interfaces';

/** The Aurora preset's typeface, declared in `styles.scss`. */
export const AURORA_FONT_REQUEST = '400 16px "Familjen Grotesk"';

/**
 * Puts Aurora, the app's only theme (C99 A, Hugo, 20 Nov 2026 at 20:49:
 * « c99 A »), on `<body>` before Angular boots, and asks for its typeface's
 * file at once, while the bundles start (fenêtre 1, 17 Nov 2026). The preset
 * used to land only once the saved settings had been read: the first frames
 * were drawn in IPTVnator's typeface, then the font switched and moved the top
 * bar's labels (launch journey layout shift 0.001, IPTVnator 0).
 * `SettingsService` applies the saved theme afterwards as before, which
 * `normalizeTheme` also makes Aurora. The preset another theme left in
 * storage (`aurora:theme-preset`) is no longer read: it would draw the first
 * frame in a theme the app no longer has. Nothing is replaced when a preset
 * is already there.
 */
export function applyEarlyThemePreset(win: Window): ThemePreset {
    const preset = resolveThemePreset(DEFAULT_THEME);
    const body = win.document.body;
    if (body && body.dataset['appTheme'] === undefined) {
        body.dataset['appTheme'] = preset.id;
        body.classList.add(
            preset.mode === 'dark' ? 'dark-theme' : 'light-theme'
        );
    }
    if (preset.id === 'aurora') {
        win.document.fonts
            ?.load(AURORA_FONT_REQUEST)
            .catch(() => undefined);
    }
    return preset;
}
