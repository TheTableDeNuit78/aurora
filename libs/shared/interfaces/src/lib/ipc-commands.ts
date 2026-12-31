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
 * launch). This is the only channel requests leave the main-process queue
 * through.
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

// Auto-update
export const AUTO_UPDATE_PLAYLISTS = 'AUTO_UPDATE';

// Xtream
export const XTREAM_REQUEST = 'XTREAM_REQUEST';
export const XTREAM_RESPONSE = 'XTREAM_RESPONSE';
export const XTREAM_CANCEL_SESSION = 'XTREAM_CANCEL_SESSION';

// Stalker
export const STALKER_REQUEST = 'STALKER_REQUEST';
export const PORTAL_DEBUG_EVENT = 'PORTAL_DEBUG_EVENT';

/**
 * Forgets the main process' recorded connection failures for a portal host, so
 * the next request contacts it for real. Sent whenever the user asks for a
 * fresh attempt (portal retry, "test connection") or hands over a possibly
 * different portal (endpoint discovery on import, edit, or lazy repair).
 */
export const CONNECTIVITY_GUARD_RESET = 'CONNECTIVITY_GUARD_RESET';

// IDEE-199: the errors kept on this PC, put in the clipboard
export const ERROR_REPORT_COPY = 'ERROR_REPORT:COPY';

// « Lire dans un autre lecteur » (Hugo, 29 Dec 2026): the players this PC has,
// and one of them opened on a film
export const OTHER_PLAYER_LIST = 'OTHER_PLAYER:LIST';
export const OTHER_PLAYER_OPEN = 'OTHER_PLAYER:OPEN';
// Where that film is over there, said to the page: Aurora takes its place again
// (Hugo, 29 Dec 2026 at 19:31)
export const OTHER_PLAYER_PLACE = 'OTHER_PLAYER:PLACE';
// Whether it is read there, said to the page: its downloads leave it its place
export const OTHER_PLAYER_READS = 'OTHER_PLAYER:READS';

// Display sleep: while a built-in video player is playing, the renderer asks
// the main process to hold a powerSaveBlocker so the screen stays awake
export const PLAYBACK_SET_KEEP_AWAKE = 'PLAYBACK:SET_KEEP_AWAKE';

// C647 B: a film its provider cut, for the main process to keep
// (`coupures.jsonl`)
export const PLAYBACK_NOTE_CUT = 'PLAYBACK:NOTE_CUT';

// 3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1: Chromium asks by itself for the rest
// of a film whose connection was cut, or closed long ago in a pause; the main
// process holds that request and asks the page whether it may leave (a number,
// the film's address, cut or not), the page answers (the same number, yes or
// no)
export const PLAYBACK_REDEMAND_ASKED = 'PLAYBACK:REDEMAND_ASKED';
export const PLAYBACK_REDEMAND_ANSWERED = 'PLAYBACK:REDEMAND_ANSWERED';
// IDEE-160: a film asleep in a long pause gave its place back (its addresses):
// its next request asks too, however soon
export const PLAYBACK_FILMS_RESTED = 'PLAYBACK:FILMS_RESTED';

// OS-level window fullscreen toggle (F11). The exit path from a fullscreen
// launch, where the title bar is hidden.
export const WINDOW_TOGGLE_FULLSCREEN = 'WINDOW:TOGGLE_FULLSCREEN';
// The app theme's light or dark mode (or `system`), for Windows' own title
// bar (Hugo's choice C50 A).
export const WINDOW_SET_NATIVE_THEME = 'WINDOW:SET_NATIVE_THEME';
// Main → renderer only: the window received a Back command (`app-command`
// `browser-backward`), carrying an `ElectronBridgeBackGestureSource`. The
// renderer decides whether Back runs; nothing flows the other way.
export const WINDOW_BACK_REQUESTED = 'WINDOW:BACK_REQUESTED';
// 4b-1 b — the PC's mini out of the app, over the other windows
// (`notes/maquettes-validees/mini.html`, frame 2): its little window is the
// one `window.open` the main process lets through (this name, about:blank);
// « Ouvrir Aurora » brings the sender's window back to the front, and the
// pin keeps the little window on top or lets it go behind.
export const MINI_FLOAT_FRAME_NAME = 'aurora-mini-float';
// mini.html:154, 171-183 — 400 wide; 38 + 220 + 56 high, inside its 1 px
// border: the window the main process makes, the page the renderer draws.
export const MINI_FLOAT_WIDTH = 400;
export const MINI_FLOAT_HEIGHT = 316;
// Idea 2 — its top (38), its row (56) and its border (2) keep their height when
// it is pulled bigger: the picture alone grows.
export const MINI_FLOAT_CHROME = 96;
export const WINDOW_FOCUS_APP = 'WINDOW:FOCUS_APP';
export const WINDOW_MINI_FLOAT_ON_TOP = 'WINDOW:MINI_FLOAT_ON_TOP';
// To Aurora's page: whether the mouse is over the little window, whose own page
// never sees it where the window is dragged by (idea 2).
export const WINDOW_MINI_FLOAT_POINTER = 'WINDOW:MINI_FLOAT_POINTER';
// Idea 3: a photo of the film's picture, to measure its black bars.
export const WINDOW_PHOTOGRAPH_PICTURE = 'WINDOW:PHOTOGRAPH_PICTURE';

// Close guard: while active, closing/quitting the app is intercepted in the
// main process and handed to the renderer for a save/discard/stay decision
export const WINDOW_SET_CLOSE_GUARD = 'WINDOW:SET_CLOSE_GUARD';
export const WINDOW_CONFIRM_CLOSE = 'WINDOW:CONFIRM_CLOSE';
export const WINDOW_CANCEL_CLOSE = 'WINDOW:CANCEL_CLOSE';
export const WINDOW_CLOSE_REQUESTED = 'WINDOW:CLOSE_REQUESTED';
// Aurora: the close button hid the window in the notification area (Windows),
// or the PC locked or went to sleep; the renderer pauses what was playing so
// it resumes where it was left.
export const WINDOW_HIDDEN_TO_TRAY = 'WINDOW:HIDDEN_TO_TRAY';
// Aurora (idea 15, 4-15-B): Windows' notification for the titles he was
// waiting for, shown by the main process only when the window is not in
// front of him; its click brings the window back and tells the renderer,
// which answers the arrivals' toast as « Voir » would.
export const WAITED_ARRIVAL_NOTICE_SHOW = 'WAITED_ARRIVAL:NOTICE_SHOW';
export const WAITED_ARRIVAL_NOTICE_CLOSE = 'WAITED_ARRIVAL:NOTICE_CLOSE';
export const WAITED_ARRIVAL_NOTICE_CLICKED = 'WAITED_ARRIVAL:NOTICE_CLICKED';
// Idea 150: the same for the end of the downloads, with buttons; the click
// says which one.
export const DOWNLOAD_NOTICE_SHOW = 'DOWNLOADS:NOTICE_SHOW';
export const DOWNLOAD_NOTICE_CLICKED = 'DOWNLOADS:NOTICE_CLICKED';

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
// « Mot de passe oublié ? »: Firebase's e-mail; the new password then goes
// through FIREBASE_BACKUP_CONNECT.
export const FIREBASE_BACKUP_FORGOT_PASSWORD =
    'FIREBASE_BACKUP:FORGOT_PASSWORD';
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
// 3R-FIREBASE-TOUT-PETIT: the titles taken off the window's Home page (its
// `localStorage`), kept in the base for the backup; and those kept there,
// read by a window that has none of its own (a new PC).
export const FIREBASE_BACKUP_KEEP_LISTS = 'FIREBASE_BACKUP:KEEP_LISTS';
export const FIREBASE_BACKUP_READ_LISTS = 'FIREBASE_BACKUP:READ_LISTS';

// 4-24C-MESURE-RECONSTRUCTION-F4: whether a base marked damaged is being
// checked (and rebuilt if it must), asked by the startup screen that waits
// for it; answered without the base.
export const DATABASE_CHECK_RUNNING = 'DATABASE:CHECK_RUNNING';

// Idea 148: answered once no game runs (`game-mode.ts`).
export const GAME_WHEN_OVER = 'GAME:WHEN_OVER';
