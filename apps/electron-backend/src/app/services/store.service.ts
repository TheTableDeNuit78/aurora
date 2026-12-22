import { Conf } from 'electron-conf/main';
import { getElectronConfigDirectory } from '@iptvnator/shared/database';
import type {
    AppUpdateChannel,
    StartupWindowMode,
} from '@iptvnator/shared/interfaces';
import type { NativeThemeMode } from './native-title-bar';

export const WINDOW_BOUNDS = 'WINDOW_BOUNDS';
/** App-wide zoom, as the raw Electron zoom level (0 is default). */
export const ZOOM_LEVEL = 'ZOOM_LEVEL';
export const MPV_PLAYER_PATH = 'MPV_PLAYER_PATH';
export const MPV_PLAYER_ARGUMENTS = 'MPV_PLAYER_ARGUMENTS';
export const VLC_PLAYER_PATH = 'VLC_PLAYER_PATH';
export const VLC_PLAYER_ARGUMENTS = 'VLC_PLAYER_ARGUMENTS';
export const MPV_REUSE_INSTANCE = 'MPV_REUSE_INSTANCE';
export const VLC_REUSE_INSTANCE = 'VLC_REUSE_INSTANCE';

/**
 * Embedded MPV frame-copy engine opt-in (macOS arm64, Linux x64). Lives in the
 * main process config file because it must be readable synchronously before
 * the BrowserWindow is created — the engine relaxes the window sandbox for
 * its preload frame pump, which cannot change after window creation.
 */
export const EMBEDDED_MPV_FRAME_COPY = 'EMBEDDED_MPV_FRAME_COPY';
/**
 * Window presentation at launch (`normal` / `maximized` / `fullscreen`).
 * Mirrored here from the renderer's settings by the SETTINGS_UPDATE handler
 * for the same reason as the frame-copy flag: `initMainWindow` needs it
 * synchronously, before any renderer exists to ask.
 */
export const STARTUP_WINDOW_MODE = 'STARTUP_WINDOW_MODE';

/** Desktop portal request cooldown; absent means enabled. */
export const PORTAL_CONNECTIVITY_GUARD = 'PORTAL_CONNECTIVITY_GUARD';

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
 * Update channel (`stable` / `nightly`). Mirrored here from the renderer's
 * settings by the SETTINGS_UPDATE handler because the startup update check
 * runs before the renderer's IndexedDB settings are reachable; absent means
 * `stable`. Read and written only through `app-update-channel.ts`.
 */
export const APP_UPDATE_CHANNEL = 'APP_UPDATE_CHANNEL';

/**
 * Local XMLTV files the EPG importer may read: every path the native picker
 * returned plus every hand-typed path the user allowed in the main-process
 * confirmation (`epg-local-source-authorizer.ts`). Owned by main, never by
 * the renderer, because the renderer is what this list defends against.
 */
export const TRUSTED_LOCAL_EPG_SOURCES = 'TRUSTED_LOCAL_EPG_SOURCES';

/**
 * Extra libmpv options for embedded sessions, one "key=value" per line, as
 * typed in Settings > Playback. Mirrored here by the SETTINGS_UPDATE handler
 * because sessions are created in the main process, where the renderer's
 * IndexedDB settings are unreachable. Turned into addon arguments by
 * `readEmbeddedMpvSessionOptions()`.
 */
export const EMBEDDED_MPV_EXTRA_OPTIONS = 'EMBEDDED_MPV_EXTRA_OPTIONS';

/**
 * Whether a dropped embedded MPV stream is reloaded automatically. Same
 * mirror as above; absent means enabled.
 */
export const EMBEDDED_MPV_AUTO_RECONNECT = 'EMBEDDED_MPV_AUTO_RECONNECT';

export const HOSTED_SERVER_ENABLED = 'HOSTED_SERVER_ENABLED';

export const HOSTED_SERVER_LAN_ADDRESS = 'HOSTED_SERVER_LAN_ADDRESS';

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
/** C246 a: what the PC and its server last agreed on for the ⚠ titles. */
export const HOSTED_MIRROR_MUTED = 'HOSTED_MIRROR_MUTED';
/** C277 b1: what the PC and its server last agreed on for « Retirer de ton accueil ». */
export const HOSTED_MIRROR_HOME_HIDDEN = 'HOSTED_MIRROR_HOME_HIDDEN';

export type StoreType = {
    [HOSTED_SERVER_LAN_ADDRESS]: string;
    [HOSTED_MIRROR_LINKS]: Record<string, { remoteId: string; digest: string }>;
    [HOSTED_MIRROR_ACTIVITY]: import('./hosted-server-activity-mirror').ActivityMirrorState;
    [HOSTED_MIRROR_DEVICE]: string;
    [HOSTED_MIRROR_MUTED]: import('./hosted-mirror-muted').MutedMirrorMemory;
    [HOSTED_MIRROR_HOME_HIDDEN]: import('./hosted-mirror-home-hidden').HomeHiddenMirrorMemory;
    [HOSTED_SERVER_ENABLED]: boolean;
    [WINDOW_BOUNDS]: Electron.Rectangle;
    [ZOOM_LEVEL]: number;
    [MPV_PLAYER_PATH]: string;
    [MPV_PLAYER_ARGUMENTS]: string;
    [VLC_PLAYER_PATH]: string;
    [VLC_PLAYER_ARGUMENTS]: string;
    [MPV_REUSE_INSTANCE]: boolean;
    [VLC_REUSE_INSTANCE]: boolean;
    [EMBEDDED_MPV_FRAME_COPY]: boolean;
    [EMBEDDED_MPV_EXTRA_OPTIONS]: string;
    [EMBEDDED_MPV_AUTO_RECONNECT]: boolean;
    [STARTUP_WINDOW_MODE]: StartupWindowMode;
    [PORTAL_CONNECTIVITY_GUARD]: boolean;
    [FRENCH_CONTENT_ONLY]: boolean;
    [NATIVE_THEME_MODE]: NativeThemeMode;
    [APP_UPDATE_CHANNEL]: AppUpdateChannel;
    [TRUSTED_LOCAL_EPG_SOURCES]: string[];
};

// Export singleton store instance
const electronConfigDirectory = getElectronConfigDirectory();
const storeOptions = electronConfigDirectory
    ? { dir: electronConfigDirectory }
    : {};

export const store = new Conf<StoreType>(storeOptions);
