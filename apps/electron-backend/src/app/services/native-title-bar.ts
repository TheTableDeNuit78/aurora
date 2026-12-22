/**
 * The window's title bar. On Windows, the system's own bar again (Hugo's
 * choice C50 A, 17 Nov 2026 at 17:40): dark, « Aurora » and its icon on the
 * left, Windows' three buttons on the right, above Aurora's bar — as the old
 * Aurora's window, framed by Windows and coloured by `nativeTheme`. macOS
 * keeps its traffic lights over the page and Linux IPTVnator's hidden bar
 * with the buttons the renderer draws: Aurora runs on Windows only (Hugo,
 * 17 Nov 2026 at 02:30), the rest is left as IPTVnator made it.
 */
import { nativeTheme } from 'electron';
import { MACOS_TRAFFIC_LIGHTS_POSITION } from '@iptvnator/shared/interfaces';

export type NativeThemeMode = 'light' | 'dark' | 'system';

/** True where the system draws the title bar and its buttons. */
export function usesNativeTitleBar(
    platform: NodeJS.Platform = process.platform
): boolean {
    return platform === 'win32';
}

/**
 * The title bar options of the main window. `frame` stays untouched
 * everywhere, so native resize borders and snapping keep working.
 */
export function platformTitleBarOptions(
    platform: NodeJS.Platform = process.platform
): Electron.BrowserWindowConstructorOptions {
    if (platform === 'darwin') {
        return {
            titleBarStyle: 'hidden',
            titleBarOverlay: true,
            trafficLightPosition: { ...MACOS_TRAFFIC_LIGHTS_POSITION },
        };
    }
    if (usesNativeTitleBar(platform)) {
        return {};
    }
    return { titleBarStyle: 'hidden' };
}

/**
 * Windows draws a window's menu as a bar under its title bar (File, Edit,
 * View, Window). The old Aurora hid it (`hideMenuBar`, true by default) and
 * Hugo does not want it (17 Nov 2026 at 20:23: « en haut il ya fichier
 * edition affichae fenetre le sup je le veux pas »). The menu stays set, so
 * its shortcuts keep working and « ⋯ » › « Open the menu » still opens it;
 * Alt does not bring the bar back. Called once the menu is set: setting a
 * menu on a window that has none yet draws its bar again.
 */
export function hideNativeMenuBar(
    window: Pick<
        Electron.BrowserWindow,
        'setAutoHideMenuBar' | 'setMenuBarVisibility'
    >,
    platform: NodeJS.Platform = process.platform
): boolean {
    if (!usesNativeTitleBar(platform)) {
        return false;
    }
    window.setAutoHideMenuBar(false);
    window.setMenuBarVisibility(false);
    return true;
}

/** Aurora's own theme is dark: a missing or unknown mode reads as dark. */
export function normalizeNativeThemeMode(value: unknown): NativeThemeMode {
    return value === 'light' || value === 'system' ? value : 'dark';
}

/**
 * Colours the system title bar (and the native menus) like the app's theme.
 * Windows only; elsewhere nothing changes and it returns false.
 */
export function applyNativeThemeMode(
    value: unknown,
    platform: NodeJS.Platform = process.platform
): boolean {
    if (!usesNativeTitleBar(platform)) {
        return false;
    }
    nativeTheme.themeSource = normalizeNativeThemeMode(value);
    return true;
}
