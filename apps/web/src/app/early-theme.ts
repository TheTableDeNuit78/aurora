/** Aurora's typeface, declared in `styles.scss`. */
export const AURORA_FONT_REQUEST = '400 16px "Familjen Grotesk"';

/**
 * Puts Aurora, the app's only theme (C99 A, Hugo, 20 Nov 2026 at 20:49:
 * « c99 A »), on `<body>` before Angular boots, and asks for its typeface's
 * file at once, while the bundles start (fenêtre 1, 17 Nov 2026). The theme
 * used to land only once the saved settings had been read: the first frames
 * were drawn in IPTVnator's typeface, then the font switched and moved the top
 * bar's labels (launch journey layout shift 0.001, IPTVnator 0). Nothing else
 * puts a theme, and nothing is read: neither a theme an older version saved
 * nor the preset it left in storage (`aurora:theme-preset`). Nothing is
 * replaced when a theme is already there.
 */
export function applyEarlyTheme(win: Window): void {
    const body = win.document.body;
    if (body && body.dataset['appTheme'] === undefined) {
        body.dataset['appTheme'] = 'aurora';
        body.classList.add('dark-theme');
    }
    win.document.fonts?.load(AURORA_FONT_REQUEST).catch(() => undefined);
}
