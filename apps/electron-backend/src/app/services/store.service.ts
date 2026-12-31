import { Conf } from 'electron-conf/main';
import { getElectronConfigDirectory } from '@iptvnator/shared/database/path-utils';
import type { StartupWindowMode } from '@iptvnator/shared/interfaces';
import type { NativeThemeMode } from './native-title-bar';

export const WINDOW_BOUNDS = 'WINDOW_BOUNDS';

/**
 * Idea 2: the width the user gave the mini out of the app, its height
 * following (`mini-float-window.ts`); absent means the mock-up's.
 */
export const MINI_FLOAT_KEPT_WIDTH = 'MINI_FLOAT_KEPT_WIDTH';

/**
 * Window presentation at launch (`normal` / `maximized` / `fullscreen`).
 * Mirrored here from the renderer's settings by the SETTINGS_UPDATE handler
 * because `initMainWindow` needs it synchronously, before any renderer
 * exists to ask.
 */
export const STARTUP_WINDOW_MODE = 'STARTUP_WINDOW_MODE';

/** Desktop portal request cooldown; absent means enabled. */
export const PORTAL_CONNECTIVITY_GUARD = 'PORTAL_CONNECTIVITY_GUARD';

/** Idea 148: downloads and updates wait while he plays; absent means on. */
export const WAIT_DURING_GAMES = 'WAIT_DURING_GAMES';

/**
 * "Show French content only"; absent means on (Hugo, 17 Nov 2026: « coché
 * d'office »). Mirrored from the renderer's settings because the database
 * worker can start before the renderer's IndexedDB settings are reachable.
 */
export const FRENCH_CONTENT_ONLY = 'FRENCH_CONTENT_ONLY';

/**
 * The light or dark mode of the app's theme, for Windows' own title bar
 * (Hugo's choice C50 A). Mirrored by the WINDOW:SET_NATIVE_THEME handler
 * because the bar is drawn before any renderer exists; absent means dark,
 * Aurora's own theme.
 */
export const NATIVE_THEME_MODE = 'NATIVE_THEME_MODE';

/**
 * Local XMLTV files the EPG importer may read: every path the native picker
 * returned plus every hand-typed path the user allowed in the main-process
 * confirmation (`epg-local-source-authorizer.ts`). Owned by main, never by
 * the renderer, because the renderer is what this list defends against.
 */
export const TRUSTED_LOCAL_EPG_SOURCES = 'TRUSTED_LOCAL_EPG_SOURCES';

export const HOSTED_SERVER_ENABLED = 'HOSTED_SERVER_ENABLED';

export const HOSTED_SERVER_LAN_ADDRESS = 'HOSTED_SERVER_LAN_ADDRESS';

/**
 * 3R-TEL-ADRESSE-CHANGE: the address the phone knew before the server was
 * shared on another one ('': none), until « C’est fait » or until the box
 * gives that address back (`previousLanAddressAfterStart`).
 */
export const HOSTED_SERVER_PREVIOUS_LAN_ADDRESS =
    'HOSTED_SERVER_PREVIOUS_LAN_ADDRESS';

/**
 * T3 (C245 b): each PC account's pair on the PC's own server and the
 * fingerprint both last agreed on (`hosted-server-mirror.ts`) — no password.
 */
export const HOSTED_MIRROR_LINKS = 'HOSTED_MIRROR_LINKS';

/**
 * T3 step 3: what the PC and its server last agreed on for favourites,
 * history and resume points (`hosted-server-activity-mirror.ts`), and the
 * PC's own device id there.
 */
export const HOSTED_MIRROR_ACTIVITY = 'HOSTED_MIRROR_ACTIVITY';
export const HOSTED_MIRROR_DEVICE = 'HOSTED_MIRROR_DEVICE';
/** C277 b1: what the PC and its server last agreed on for « Retirer de ton accueil ». */
export const HOSTED_MIRROR_HOME_HIDDEN = 'HOSTED_MIRROR_HOME_HIDDEN';

/** Idea 55: the picture sites that moved, each with its new one (`moved-pictures.ts`). */
export const MOVED_PICTURE_SITES = 'MOVED_PICTURE_SITES';

export type StoreType = {
    [MOVED_PICTURE_SITES]: import('./moved-pictures').MovedSites;
    [HOSTED_SERVER_LAN_ADDRESS]: string;
    [HOSTED_SERVER_PREVIOUS_LAN_ADDRESS]: string;
    [HOSTED_MIRROR_LINKS]: Record<string, { remoteId: string; digest: string }>;
    [HOSTED_MIRROR_ACTIVITY]: import('./hosted-server-activity-mirror').ActivityMirrorState;
    [HOSTED_MIRROR_DEVICE]: string;
    [HOSTED_MIRROR_HOME_HIDDEN]: import('./hosted-mirror-home-hidden').HomeHiddenMirrorMemory;
    [HOSTED_SERVER_ENABLED]: boolean;
    [WINDOW_BOUNDS]: Electron.Rectangle;
    [MINI_FLOAT_KEPT_WIDTH]: number;
    [STARTUP_WINDOW_MODE]: StartupWindowMode;
    [PORTAL_CONNECTIVITY_GUARD]: boolean;
    [WAIT_DURING_GAMES]: boolean;
    [FRENCH_CONTENT_ONLY]: boolean;
    [NATIVE_THEME_MODE]: NativeThemeMode;
    [TRUSTED_LOCAL_EPG_SOURCES]: string[];
};

// Export singleton store instance
const electronConfigDirectory = getElectronConfigDirectory();
const storeOptions = electronConfigDirectory
    ? { dir: electronConfigDirectory }
    : {};

export const store = new Conf<StoreType>(storeOptions);
