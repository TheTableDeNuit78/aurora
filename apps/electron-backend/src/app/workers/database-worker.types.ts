import type { WorkerPerformanceCaptureResult } from './worker-performance-capture';
import type { DbWorkerSqlStatementsMessage } from './database-worker-sql-statement-count';

export const DB_WORKER_OPERATIONS = [
    'DB_HAS_CATEGORIES',
    'DB_GET_CATEGORIES',
    'DB_SAVE_CATEGORIES',
    'DB_GET_ALL_CATEGORIES',
    'DB_UPDATE_CATEGORY_VISIBILITY',
    'DB_HAS_CONTENT',
    'DB_COUNT_CONTENT_BY_TYPE',
    'DB_GET_CATALOG_REVISION',
    'DB_TITLES_TOLD_APART_BY_COUNTRY',
    'DB_SEARCH_PROGRAMMES',
    'DB_GET_CONTENT',
    'DB_GET_GLOBAL_RECENTLY_ADDED',
    'DB_SAVE_CONTENT',
    'DB_CLEAR_XTREAM_IMPORT_CACHE',
    'DB_GET_CONTENT_BY_XTREAM_ID',
    'DB_GET_CONTENT_BY_XTREAM_IDS',
    'DB_SET_CONTENT_METADATA_IF_MISSING',
    'DB_SEARCH_CONTENT',
    'DB_CREATE_PLAYLIST',
    'DB_UPSERT_APP_PLAYLIST',
    'DB_UPSERT_APP_PLAYLISTS',
    'DB_MIGRATE_APP_PLAYLISTS',
    'DB_GET_APP_PLAYLISTS',
    'DB_GET_APP_PLAYLIST_METAS',
    'DB_GET_APP_PLAYLIST',
    'DB_GET_APP_PLAYLIST_FAVORITE_CHANNELS',
    'DB_GET_PLAYLIST',
    'DB_UPDATE_PLAYLIST',
    'DB_SET_PLAYLIST_SERVER_TIMEZONE',
    'DB_DELETE_PLAYLIST',
    'DB_GET_APP_STATE',
    'DB_SET_APP_STATE',
    'DB_CHECK_XTREAM_CATALOG_CONNECTION',
    'DB_DELETE_ALL_PLAYLISTS',
    'DB_DELETE_XTREAM_CONTENT',
    'DB_RESTORE_XTREAM_USER_DATA',
    'DB_RESTORE_XTREAM_FAVORITES',
    'DB_ADD_FAVORITE',
    'DB_REMOVE_FAVORITE',
    'DB_IS_FAVORITE',
    'DB_GET_FAVORITES',
    'DB_GET_FAVORITES_FOR_BACKUP',
    'DB_GET_ALL_GLOBAL_FAVORITES',
    'DB_REORDER_GLOBAL_FAVORITES',
    'DB_GET_RECENTLY_VIEWED',
    'DB_CLEAR_RECENTLY_VIEWED',
    'DB_GET_RECENT_ITEMS',
    'DB_ADD_RECENT_ITEM',
    'DB_CLEAR_PLAYLIST_RECENT_ITEMS',
    'DB_REMOVE_RECENT_ITEM',
    'DB_REMOVE_RECENT_ITEMS_BATCH',
    'DB_SAVE_PLAYBACK_POSITION',
    'DB_GET_PLAYBACK_POSITION',
    'DB_GET_SERIES_PLAYBACK_POSITIONS',
    'DB_GET_RECENT_PLAYBACK_POSITIONS',
    'DB_GET_ALL_PLAYBACK_POSITIONS',
    'DB_REPLACE_ALL_PLAYBACK_POSITIONS',
    'DB_CLEAR_PLAYBACK_POSITION',
    'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
    'DB_CLEAR_PLAYBACK_POSITIONS_BATCH',
    'DB_GET_TMDB_METADATA',
    'DB_SET_TMDB_METADATA',
    'DB_GET_TMDB_CACHE_STATS',
    'DB_CLEAR_TMDB_METADATA',
    'DB_GET_HEARD_FRENCH_TITLES',
    'DB_NOTE_SOUND_TRACKS',
    'DB_GET_TMDB_CARD_TITLES',
    'DB_GET_TMDB_CARD_TITLE_CANDIDATES',
    'DB_SET_TMDB_CARD_TITLES',
    'DB_GET_TMDB_CARD_POSTERS',
    'DB_GET_TMDB_CARD_TITLES_UNNAMED',
    'DB_GET_TMDB_CARD_TITLES_OF_MATCH',
    'DB_GET_TMDB_CARD_PROVIDER_POSTERS',
    'DB_GET_TMDB_CARD_PROVIDER_SHEET',
    'DB_MATCH_TITLES',
    'DB_FIND_TITLE_SOURCES',
    'DB_PREVIEW_ACCOUNT_TAKEOVER',
    'DB_APPLY_ACCOUNT_TAKEOVER',
    'DB_GET_VOD_SOURCE_PIN',
    'DB_LIST_VOD_SOURCE_PINS',
    'DB_CLEAR_VOD_SOURCE_PINS_FOR_PLAYLIST',
    'DB_SET_VOD_SOURCE_PIN',
    'DB_CLEAR_VOD_SOURCE_PIN',
    'DB_REPLACE_VOD_SOURCE_PINS',
    'DB_GET_XTREAM_DETAIL_ANSWERS',
    'DB_KEEP_XTREAM_DETAIL_ANSWER',
] as const;

export type DbWorkerOperation = (typeof DB_WORKER_OPERATIONS)[number];

/**
 * How long a write of the database worker waits for another worker's to end
 * (its `busy_timeout`) before it fails; the quit waits past it for what is his
 * (`held-writes.ts`).
 */
export const DB_WRITE_LOCK_WAIT_MS = 5_000;

/**
 * Worker operations only the main process asks for, with no renderer channel:
 * the French-sound listening's candidates carry each source's credentials,
 * which never travel to the renderer (C142 a); so do the titles whose sound
 * tracks are read in their files (Hugo, 20 Dec 2026); so do the accounts whose
 * series wait for their list's backdrops, and the list itself (C158 a); so do
 * the provider's lists of a catalog update by difference (R5, C207 b), and the
 * marks around one written apart (5-ACTUALISER-CATALOGUE-A-PART-F3); so does
 * the Firebase read-back that wrote titles heard (3R-ECOUTE-TOUT), and that
 * read-back itself (5-RELECTURE-TITRES-ECOUTES-F3); so does the catalog the PC
 * puts on its server for the phone (3R-TEL-CATALOGUE); so do the sites the
 * pictures come from (idea 55, `moved-pictures.ts`); so do the two checks of
 * the base (4-24 c, `DB_CHECK_OPERATIONS`).
 */
export const DB_MAIN_PROCESS_WORKER_OPERATIONS = [
    'DB_FRENCH_AUDIO_CANDIDATES',
    'DB_SOUND_TRACKS_TO_READ',
    'DB_WRITE_HEARD_FRENCH',
    'DB_RELOAD_HEARD_FRENCH',
    'DB_READ_BACK_HEARD',
    'DB_SERIES_BACKDROP_FILL_ACCOUNTS',
    'DB_FILL_SERIES_BACKDROPS',
    'DB_SYNC_XTREAM_CATALOG',
    'DB_SYNC_XTREAM_CATALOG_APART',
    'DB_BEGIN_CATALOG_SYNC_APART',
    'DB_END_CATALOG_SYNC_APART',
    'DB_PHONE_CATALOG',
    'DB_PICTURE_SITES',
    'DB_CHECK_MARKED_DATABASE',
    'DB_QUICK_CHECK',
] as const;

/**
 * 4-24 c: the checks of the base, answered by the worker BEFORE it opens its
 * own connection (`database-check.worker-ops.ts`).
 */
export const DB_CHECK_OPERATIONS = [
    'DB_CHECK_MARKED_DATABASE',
    'DB_QUICK_CHECK',
] as const satisfies readonly DbMainProcessWorkerOperation[];

export type DbCheckOperation = (typeof DB_CHECK_OPERATIONS)[number];

/**
 * The long reads asked of a database worker of their own, gone once it
 * answers (`database-worker-of-its-own.ts`): in the app's worker, the clicks
 * waited for their end; in the main process, every window did
 * (`DB_READ_BACK_HEARD`). That one and `DB_SYNC_XTREAM_CATALOG_APART` write
 * too, by short transactions. One has a renderer channel: the titles the
 * cards' names are asked for, chosen by the background pass
 * (5-NOMS-TMDB-CHOIX-BLOQUE-LA-BASE-F6).
 */
export const DB_LONG_READ_OPERATIONS = [
    'DB_FRENCH_AUDIO_CANDIDATES',
    'DB_SOUND_TRACKS_TO_READ',
    'DB_PHONE_CATALOG',
    'DB_READ_BACK_HEARD',
    'DB_PICTURE_SITES',
    'DB_GET_TMDB_CARD_TITLE_CANDIDATES',
    'DB_SYNC_XTREAM_CATALOG_APART',
] as const satisfies readonly (
    DbMainProcessWorkerOperation | DbWorkerOperation
)[];

export type DbOwnWorkerOperation =
    DbCheckOperation | (typeof DB_LONG_READ_OPERATIONS)[number];

export type DbMainProcessWorkerOperation =
    (typeof DB_MAIN_PROCESS_WORKER_OPERATIONS)[number];

export const DB_OPERATION_NAMES = {
    SAVE_CONTENT: 'save-content',
    /** R5: the daily update by difference, never taken for an import. */
    SYNC_XTREAM_CATALOG: 'sync-xtream-catalog',
    DELETE_XTREAM_CONTENT: 'delete-xtream-content',
    RESTORE_XTREAM_USER_DATA: 'restore-xtream-user-data',
    DELETE_PLAYLIST: 'delete-playlist',
    DELETE_ALL_PLAYLISTS: 'delete-all-playlists',
} as const;

export type DbOperationName =
    (typeof DB_OPERATION_NAMES)[keyof typeof DB_OPERATION_NAMES];

export const DB_OPERATION_PHASES = {
    PREPARING_CONTENT: 'preparing-content',
    SAVING_CONTENT: 'saving-content',
    COLLECTING_USER_DATA: 'collecting-user-data',
    DELETING_FAVORITES: 'deleting-favorites',
    DELETING_RECENTLY_VIEWED: 'deleting-recently-viewed',
    DELETING_PLAYBACK_POSITIONS: 'deleting-playback-positions',
    DELETING_DOWNLOADS: 'deleting-downloads',
    DELETING_CONTENT: 'deleting-content',
    DELETING_CATEGORIES: 'deleting-categories',
    DELETING_PLAYLIST: 'deleting-playlist',
    DELETING_PLAYLISTS: 'deleting-playlists',
    RESTORING_FAVORITES: 'restoring-favorites',
    RESTORING_RECENTLY_VIEWED: 'restoring-recently-viewed',
} as const;

export type DbOperationStatus =
    'started' | 'progress' | 'completed' | 'cancelled' | 'error';

export interface DbOperationEvent {
    operationId?: string;
    operation: DbOperationName | string;
    playlistId?: string;
    status: DbOperationStatus;
    phase?: string;
    current?: number;
    total?: number;
    increment?: number;
    error?: string;
}

export interface SerializedWorkerError {
    name?: string;
    message: string;
    stack?: string;
    /** 4-24 c: SQLite's error code, when the error had one. */
    code?: string;
}

export interface DbWorkerRequestMessage<TPayload = unknown> {
    type: 'request';
    requestId: string;
    operation: DbWorkerOperation | DbMainProcessWorkerOperation;
    payload: TPayload;
}

export interface DbWorkerCancelMessage {
    type: 'cancel';
    operationId: string;
}

/**
 * Main-process control message, not a renderer request: turns the worker's
 * "Show French content only" filter on or off. Ordered with the requests on
 * the same port, so a read posted after it observes the new state.
 */
export interface DbWorkerFrenchContentOnlyMessage {
    type: 'french-content-only';
    active: boolean;
}

export interface DbWorkerReadyMessage {
    type: 'ready';
}

export interface DbWorkerEventMessage {
    type: 'event';
    requestId: string;
    event: DbOperationEvent;
}

export interface DbWorkerPerformanceCancelReceivedMessage {
    type: 'performance-cancel-received';
    operationId: string;
    requestId: string;
    epochMs: number;
}

export interface DbWorkerResponseMessage<TResult = unknown> {
    type: 'response';
    requestId: string;
    success: boolean;
    result?: TResult;
    error?: SerializedWorkerError;
    performance?: WorkerPerformanceCaptureResult;
}

export type DbWorkerIncomingMessage =
    | DbWorkerRequestMessage
    | DbWorkerCancelMessage
    | DbWorkerFrenchContentOnlyMessage;

export type DbWorkerMessage =
    | DbWorkerReadyMessage
    | DbWorkerEventMessage
    | DbWorkerPerformanceCancelReceivedMessage
    | DbWorkerSqlStatementsMessage
    | DbWorkerResponseMessage;
