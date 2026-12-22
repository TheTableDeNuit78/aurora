import { BAR_SCREEN_DEFAULT_ORDER } from '@iptvnator/shared/interfaces';

export const LAST_RESTORABLE_ROUTE_STORAGE_KEY =
    'workspace-last-restorable-route-v1';
const STARTUP_BAR_STORAGE_KEY = 'workspace-startup-bar-v1';
const DASHBOARD_PATH = '/workspace/dashboard';

/** What the startup screen draws before the settings are read. */
export interface StartupBar {
    /** The bar's screens, in its order (`WorkspaceBarTabKey`). */
    readonly tabs: readonly string[];
    /** Whether the app opens on « Accueil ». */
    readonly opensHome: boolean;
}

/**
 * 3R-DEMARRAGE-ET-SECOURS-TROP-DE-VIDE-F5 (C588 B; Hugo, 19 Dec 2026 at
 * 20:20: « 57B , 58B »): the startup screen draws the Accueil in grey, with the screens of
 * his own bar, while the settings that say which ones are still being read.
 * The bar keeps them at each change (`WorkspaceBarService`), read here in one
 * go at the next start.
 */
export function keepStartupBar(
    tabs: readonly string[],
    restoresLastView: boolean
): void {
    try {
        localStorage.setItem(
            STARTUP_BAR_STORAGE_KEY,
            JSON.stringify({ tabs, restoresLastView })
        );
    } catch {
        // Storage full or refused: the next start draws the usual screens.
    }
}

/**
 * The bar as last kept; nothing kept (the first start) or nothing readable:
 * the four screens the welcome's bar shows, and « Accueil » opens.
 */
export function readStartupBar(): StartupBar {
    let tabs: string[] = [];
    let restoresLastView = false;
    let lastPath: string | null = null;
    try {
        const kept = JSON.parse(
            localStorage.getItem(STARTUP_BAR_STORAGE_KEY) ?? '{}'
        );
        tabs = kept.tabs.filter(
            (key: never) =>
                key === 'accounts' || BAR_SCREEN_DEFAULT_ORDER.includes(key)
        );
        restoresLastView = kept.restoresLastView === true;
        lastPath = localStorage.getItem(LAST_RESTORABLE_ROUTE_STORAGE_KEY);
    } catch {
        // Nothing kept, or not by us.
    }
    if (tabs.length === 0)
        return { tabs: BAR_SCREEN_DEFAULT_ORDER.slice(0, 4), opensHome: true };
    return {
        tabs,
        opensHome:
            tabs.includes('home') &&
            (!restoresLastView ||
                (lastPath ?? DASHBOARD_PATH) === DASHBOARD_PATH),
    };
}
