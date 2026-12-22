// EPG related commands
export const EPG_FETCH = 'EPG:FETCH';
export const EPG_FETCH_DONE = 'EPG:FETCH_DONE';
export const EPG_ERROR = 'EPG:ERROR';
export const EPG_GET_CHANNELS = 'EPG:GET_CHANNELS';
export const EPG_GET_CHANNELS_DONE = 'EPG:GET_CHANNELS_DONE';
export const EPG_FORCE_FETCH = 'EPG:EPG_FORCE_FETCH';

// Playlist related commands
export const PLAYLIST_PARSE_BY_URL = 'PLAYLIST:PARSE_PLAYLIST_BY_URL';
export const PLAYLIST_UPDATE = 'PLAYLIST:UPDATE';
export const PLAYLIST_REFRESH = 'PLAYLIST:REFRESH';
export const PLAYLIST_REFRESH_EVENT = 'PLAYLIST:REFRESH_EVENT';
export const PLAYLIST_CANCEL_REFRESH = 'PLAYLIST:CANCEL_REFRESH';

/**
 * Main → renderer: the background listening changed which films and series
 * show as French (C142 a); the screens reload as when the option is ticked.
 */
export const HEARD_FRENCH_CHANGED_EVENT = 'CONTENT:HEARD_FRENCH_CHANGED';

/**
 * Main → renderer: a film or series import just ended; the cards' French
 * names are asked of TMDB soon, not an hour later (C144 a).
 */
export const TMDB_CARD_TITLES_KICK_EVENT = 'TMDB:CARD_TITLES_KICK';

// General
export const APP_MENU_ACTION = 'APP:MENU_ACTION';
export const APP_MENU_OPEN = 'APP:MENU_OPEN';
export const ERROR = 'ERROR';
/**
 * Main -> renderer push carrying an `ElectronBridgePlaylistOpenRequest`: a
 * playlist file the OS asked the app to open, either before the window existed
 * (first launch with a path argument) or while it was already running (second
 * launch, macOS `open-file`). This is the only channel requests leave the
 * main-process queue through.
 */
export const OPEN_FILE = 'OPEN_FILE';
/**
 * Renderer -> main invoke announcing that an `OPEN_FILE` listener is attached.
 * Carries no payload: it only tells the queue where to push.
 */
export const ANNOUNCE_PLAYLIST_OPEN_LISTENER =
    'announce-playlist-open-listener';
/**
 * Renderer -> main invoke confirming a pushed request was received. Until it
 * arrives the request stays in the queue, so a renderer that reloads or dies
 * mid-delivery gets it replayed instead of losing it.
 */
export const ACKNOWLEDGE_PLAYLIST_OPEN_REQUEST =
    'acknowledge-playlist-open-request';

// Views
export const VIEW_SETTINGS = 'VIEW:SETTINGS';
export const VIEW_ADD_PLAYLIST = 'VIEW:PLAYLISTS';

// Auto-update
export const AUTO_UPDATE_PLAYLISTS = 'AUTO_UPDATE';
export const AUTO_UPDATE_PLAYLISTS_RESPONSE = 'AUTO_UPDATE_RESPONSE';

// Application updates
export const APP_UPDATE_GET_STATUS = 'APP_UPDATE:GET_STATUS';
export const APP_UPDATE_CHECK = 'APP_UPDATE:CHECK';
export const APP_UPDATE_DOWNLOAD = 'APP_UPDATE:DOWNLOAD';
export const APP_UPDATE_INSTALL = 'APP_UPDATE:INSTALL';
export const APP_UPDATE_GET_RELEASE_NOTES = 'APP_UPDATE:GET_RELEASE_NOTES';
export const APP_UPDATE_STATUS_CHANGED = 'APP_UPDATE:STATUS_CHANGED';

// Experimental
export const OPEN_MPV_PLAYER = 'OPEN_MPV_PLAYER';
export const SET_MPV_PLAYER_PATH = 'SET_MPV_PLAYER_PATH';
export const SET_MPV_REUSE_INSTANCE = 'SET_MPV_REUSE_INSTANCE';
export const OPEN_VLC_PLAYER = 'OPEN_VLC_PLAYER';
export const SET_VLC_PLAYER_PATH = 'SET_VLC_PLAYER_PATH';
export const SET_VLC_REUSE_INSTANCE = 'SET_VLC_REUSE_INSTANCE';
export const CLOSE_EXTERNAL_PLAYER_SESSION = 'CLOSE_EXTERNAL_PLAYER_SESSION';
export const EXTERNAL_PLAYER_SESSION_UPDATE = 'EXTERNAL_PLAYER_SESSION_UPDATE';

// Xtream
export const XTREAM_REQUEST = 'XTREAM_REQUEST';
export const XTREAM_RESPONSE = 'XTREAM_RESPONSE';
export const XTREAM_CANCEL_SESSION = 'XTREAM_CANCEL_SESSION';

// Stalker
export const STALKER_REQUEST = 'STALKER_REQUEST';
export const STALKER_RESPONSE = 'STALKER_RESPONSE';
export const PORTAL_DEBUG_EVENT = 'PORTAL_DEBUG_EVENT';

/**
 * Forgets the main process' recorded connection failures for a portal host, so
 * the next request contacts it for real. Sent whenever the user asks for a
 * fresh attempt (portal retry, "test connection") or hands over a possibly
 * different portal (endpoint discovery on import, edit, or lazy repair).
 */
export const CONNECTIVITY_GUARD_RESET = 'CONNECTIVITY_GUARD_RESET';

// Settings
export const SETTINGS_UPDATE = 'SETTINGS_UPDATE';
export const DELETE_ALL_PLAYLISTS = 'DELETE_ALL_PLAYLISTS';

// Remote Control
export const REMOTE_CONTROL_CHANGE_CHANNEL = 'REMOTE_CONTROL_CHANGE_CHANNEL';

// Display sleep: while a built-in video player is playing, the renderer asks
// the main process to hold a powerSaveBlocker so the screen stays awake
export const PLAYBACK_SET_KEEP_AWAKE = 'PLAYBACK:SET_KEEP_AWAKE';

// Window controls (custom title bar on Windows/Linux)
export const WINDOW_MINIMIZE = 'WINDOW:MINIMIZE';
export const WINDOW_TOGGLE_MAXIMIZE = 'WINDOW:TOGGLE_MAXIMIZE';
// OS-level window fullscreen toggle (F11). The exit path from a fullscreen
// launch on Windows/Linux, where the title bar is hidden and the custom
// window controls hide themselves while fullscreen.
export const WINDOW_TOGGLE_FULLSCREEN = 'WINDOW:TOGGLE_FULLSCREEN';
export const WINDOW_CLOSE = 'WINDOW:CLOSE';
export const WINDOW_GET_STATE = 'WINDOW:GET_STATE';
export const WINDOW_STATE_CHANGED = 'WINDOW:STATE_CHANGED';
// The app theme's light or dark mode (or `system`), for Windows' own title
// bar (Hugo's choice C50 A); ignored on macOS and Linux.
export const WINDOW_SET_NATIVE_THEME = 'WINDOW:SET_NATIVE_THEME';
// Main → renderer only: the window received a platform Back gesture (Windows
// and Linux `app-command` `browser-backward`, macOS trackpad `swipe` left),
// carrying an `ElectronBridgeBackGestureSource`. The renderer decides
// whether Back runs; nothing flows the other way.
export const WINDOW_BACK_REQUESTED = 'WINDOW:BACK_REQUESTED';
// Synchronous preload request for the persisted app zoom level (answered
// with `event.returnValue`), and the preload's acknowledgement once it has
// applied that level with webFrame.setZoomLevel at DOMContentLoaded
export const WINDOW_GET_ZOOM_LEVEL = 'WINDOW:GET_ZOOM_LEVEL';
export const WINDOW_ZOOM_LEVEL_APPLIED = 'WINDOW:ZOOM_LEVEL_APPLIED';

// Close guard: while active, closing/quitting the app is intercepted in the
// main process and handed to the renderer for a save/discard/stay decision
export const WINDOW_SET_CLOSE_GUARD = 'WINDOW:SET_CLOSE_GUARD';
export const WINDOW_CONFIRM_CLOSE = 'WINDOW:CONFIRM_CLOSE';
export const WINDOW_CANCEL_CLOSE = 'WINDOW:CANCEL_CLOSE';
export const WINDOW_CLOSE_REQUESTED = 'WINDOW:CLOSE_REQUESTED';
// Aurora: the close button hid the window in the notification area (Windows);
// the renderer pauses what was playing so it resumes where it was left.
export const WINDOW_HIDDEN_TO_TRAY = 'WINDOW:HIDDEN_TO_TRAY';

export const SOURCE_SYNC_CONNECTION = 'SOURCE_SYNC:CONNECTION';
export const SOURCE_SYNC_SAVED_CONNECTION = 'SOURCE_SYNC:SAVED_CONNECTION';
export const SOURCE_SYNC_CONFIGURE = 'SOURCE_SYNC:CONFIGURE';
export const SOURCE_SYNC_DISCONNECT = 'SOURCE_SYNC:DISCONNECT';
export const SOURCE_SYNC_FORGET = 'SOURCE_SYNC:FORGET';
export const SOURCE_SYNC_REQUEST = 'SOURCE_SYNC:REQUEST';
export const SOURCE_SYNC_LOCAL_SOURCES = 'DB_GET_STANDALONE_SOURCES';
export const SOURCE_SYNC_RESUME = 'SOURCE_SYNC:RESUME';

// Hugo's Firebase backup (3R-FIREBASE), Settings → Backup: its state, sign
// in (or make the account), sign out, send now; and each change of its
// state, pushed to the windows. No « restore » command: every start reads
// Firebase back, and the other PCs are heard live.
export const FIREBASE_BACKUP_STATUS = 'FIREBASE_BACKUP:STATUS';
export const FIREBASE_BACKUP_CONNECT = 'FIREBASE_BACKUP:CONNECT';
export const FIREBASE_BACKUP_DISCONNECT = 'FIREBASE_BACKUP:DISCONNECT';
export const FIREBASE_BACKUP_SEND_NOW = 'FIREBASE_BACKUP:SEND_NOW';
// 3R-FIREBASE-ANNULER-ENVOI-F5: « Annuler » the send under way.
export const FIREBASE_BACKUP_CANCEL_SEND = 'FIREBASE_BACKUP:CANCEL_SEND';
// 3R-FIREBASE-CHANGER-MDP: « Changer le mot de passe », everything sealed
// again with the new one.
export const FIREBASE_BACKUP_CHANGE_PASSWORD =
    'FIREBASE_BACKUP:CHANGE_PASSWORD';
// 3R-SAUVEGARDE-FICHIER-FIREBASE (C384 b): the connection the backup file
// carries, given to the export and taken back by « Reprends ta sauvegarde ».
export const FIREBASE_BACKUP_EXPORT_CONNECTION =
    'FIREBASE_BACKUP:EXPORT_CONNECTION';
export const FIREBASE_BACKUP_IMPORT_CONNECTION =
    'FIREBASE_BACKUP:IMPORT_CONNECTION';
export const FIREBASE_BACKUP_STATUS_CHANGED = 'FIREBASE_BACKUP:STATUS_CHANGED';
// 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:43: « Tout ce qui prend peu
// de place dans Firebase […] en commençant par les réglages »): the app's
// settings, kept by the window, mirrored into the base at each save, where
// the backup marks and sends them; and those read back on a new PC, pushed
// to the windows.
export const FIREBASE_BACKUP_APP_SETTINGS = 'FIREBASE_BACKUP:APP_SETTINGS';
export const FIREBASE_BACKUP_SETTINGS_RESTORED =
    'FIREBASE_BACKUP:SETTINGS_RESTORED';
// 3R-FIREBASE-PAGE-PREVENUE: the kinds the backup just wrote in the base
// (another PC's change heard live, a read-back), for the windows to read
// again what they show.
export const FIREBASE_BACKUP_APPLIED = 'FIREBASE_BACKUP:APPLIED';
/** Asked by a window with no settings of its own: those a backup read back. */
export const FIREBASE_BACKUP_READ_SETTINGS = 'FIREBASE_BACKUP:READ_SETTINGS';
// 3R-FIREBASE-TOUT-PETIT: the window's ⚠ titles and the titles taken off its
// Home page (its `localStorage`), kept in the base for the backup; and those
// kept there, read by a window that has none of its own (a new PC).
export const FIREBASE_BACKUP_KEEP_LISTS = 'FIREBASE_BACKUP:KEEP_LISTS';
export const FIREBASE_BACKUP_READ_LISTS = 'FIREBASE_BACKUP:READ_LISTS';
