import type { DbWorkerRequestMessage } from './database-worker.types';

/** The renderer's operations and the main process's own. */
type WorkerOperation = DbWorkerRequestMessage['operation'];

/**
 * The operations that never change a row of `getContent` or `getCategories`.
 * Any other one, added later included, counts as a change: forgetting it here
 * only costs a read, it never shows a stale catalog.
 *
 * Not here on purpose, though they write neither `content` nor `categories`:
 * the titles heard in French, the app state (« que le français », the
 * languages shown by hand) and the playlists (their chosen content types) —
 * `getContent` filters its rows by all three.
 */
const LEAVES_CATALOG_ALONE: ReadonlySet<WorkerOperation> =
    new Set<WorkerOperation>([
        'DB_ADD_FAVORITE',
        'DB_ADD_RECENT_ITEM',
        'DB_CHECK_XTREAM_CATALOG_CONNECTION',
        'DB_CLEAR_PLAYBACK_POSITION',
        'DB_CLEAR_PLAYBACK_POSITIONS_BATCH',
        'DB_CLEAR_PLAYLIST_RECENT_ITEMS',
        'DB_CLEAR_RECENTLY_VIEWED',
        'DB_CLEAR_TMDB_METADATA',
        'DB_CLEAR_VOD_SOURCE_PIN',
        'DB_CLEAR_VOD_SOURCE_PINS_FOR_PLAYLIST',
        'DB_COUNT_CONTENT_BY_TYPE',
        'DB_FIND_TITLE_SOURCES',
        'DB_FRENCH_AUDIO_CANDIDATES',
        'DB_GET_ALL_CATEGORIES',
        'DB_GET_ALL_GLOBAL_FAVORITES',
        'DB_GET_ALL_PLAYBACK_POSITIONS',
        'DB_GET_APP_PLAYLIST',
        'DB_GET_APP_PLAYLISTS',
        'DB_GET_APP_PLAYLIST_FAVORITE_CHANNELS',
        'DB_GET_APP_PLAYLIST_METAS',
        'DB_GET_APP_STATE',
        'DB_GET_CATALOG_REVISION',
        'DB_GET_CATEGORIES',
        'DB_GET_CONTENT',
        'DB_GET_CONTENT_BY_XTREAM_ID',
        'DB_GET_FAVORITES',
        'DB_GET_FAVORITES_FOR_BACKUP',
        'DB_GET_GLOBAL_RECENTLY_ADDED',
        'DB_GET_HEARD_FRENCH_TITLES',
        'DB_GET_PLAYBACK_POSITION',
        'DB_GET_PLAYLIST',
        'DB_GET_RECENTLY_VIEWED',
        'DB_GET_RECENT_ITEMS',
        'DB_GET_RECENT_PLAYBACK_POSITIONS',
        'DB_GET_SERIES_PLAYBACK_POSITIONS',
        'DB_GET_TMDB_CACHE_STATS',
        'DB_GET_TMDB_CARD_POSTERS',
        'DB_GET_TMDB_CARD_PROVIDER_POSTERS',
        'DB_GET_TMDB_CARD_PROVIDER_SHEET',
        'DB_GET_TMDB_CARD_TITLES',
        'DB_GET_TMDB_CARD_TITLES_OF_MATCH',
        'DB_GET_TMDB_CARD_TITLES_UNNAMED',
        'DB_GET_TMDB_CARD_TITLE_CANDIDATES',
        'DB_GET_TMDB_METADATA',
        'DB_GET_VOD_SOURCE_PIN',
        'DB_GET_XTREAM_DETAIL_ANSWERS',
        'DB_HAS_CATEGORIES',
        'DB_HAS_CONTENT',
        'DB_IS_FAVORITE',
        'DB_KEEP_XTREAM_DETAIL_ANSWER',
        'DB_LIST_VOD_SOURCE_PINS',
        'DB_MATCH_TITLES',
        'DB_PHONE_CATALOG',
        'DB_PICTURE_SITES',
        'DB_REMOVE_FAVORITE',
        'DB_REMOVE_RECENT_ITEM',
        'DB_REMOVE_RECENT_ITEMS_BATCH',
        'DB_REORDER_GLOBAL_FAVORITES',
        'DB_REPLACE_ALL_PLAYBACK_POSITIONS',
        'DB_REPLACE_VOD_SOURCE_PINS',
        'DB_SAVE_PLAYBACK_POSITION',
        'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
        'DB_SEARCH_CONTENT',
        'DB_SEARCH_PROGRAMMES',
        'DB_SERIES_BACKDROP_FILL_ACCOUNTS',
        'DB_SET_TMDB_CARD_TITLES',
        'DB_SET_TMDB_METADATA',
        'DB_SET_VOD_SOURCE_PIN',
        'DB_SOUND_TRACKS_TO_READ',
        'DB_TITLES_TOLD_APART_BY_COUNTRY',
    ]);

// From the clock, never 0: a worker started again after a crash must not
// give the number of the one before it.
let revision = Date.now();
let changesUnderWay = 0;

/**
 * The saved catalogs' revision, null while one may be changing: rows read in
 * the middle of an import belong to no revision. Two equal numbers around a
 * read mean its rows are still the ones the database would give.
 */
export function catalogRevision(): number | null {
    return changesUnderWay > 0 ? null : revision;
}

/** A change with no operation of its own (the French filter, a swapped base). */
export function noteCatalogChange(): void {
    revision += 1;
}

/**
 * The listening writes every 25 sheets, for hours on a first pass, the
 * reading of the sound tracks 30 times a pass while nothing plays. Both say
 * themselves whether a title shown changed: `false`, the lists stay true.
 */
const SAYS_WHETHER_ROWS_CHANGED: ReadonlySet<WorkerOperation> =
    new Set<WorkerOperation>(['DB_WRITE_HEARD_FRENCH', 'DB_NOTE_SOUND_TRACKS']);

function leftRowsAlone(operation: WorkerOperation, result: unknown): boolean {
    return SAYS_WHETHER_ROWS_CHANGED.has(operation) && result === false;
}

/** Runs one operation; a possible change counts from its start to its end. */
export async function trackCatalogRevision<T>(
    operation: WorkerOperation,
    run: () => Promise<T>
): Promise<T> {
    if (LEAVES_CATALOG_ALONE.has(operation)) {
        return run();
    }
    changesUnderWay += 1;
    // A failed or cancelled import keeps the chunks it committed.
    let changed = true;
    try {
        const result = await run();
        changed = !leftRowsAlone(operation, result);
        return result;
    } finally {
        changesUnderWay -= 1;
        if (changed) {
            revision += 1;
        }
    }
}
