/**
 * 3R-POSITION-ARRET (Hugo, 30 Nov 2026 at 20:04: « au moment où je quitte la
 * série ou le film, ça doit bien enregistrer la dernière position […] il ne
 * faudrait vraiment pas créer d'erreur et rien oublier »).
 *
 * Closing Aurora's window quits the app on Windows. The page writes the last
 * second of the film or episode as its window goes (`pagehide`), and that
 * write still travels to the database worker when 'will-quit' comes — then
 * the worker shuts down and the write would be lost. The quit waits for the
 * writes held here, never longer than `HELD_WRITES_LIMIT_MS`.
 */
import {
    DB_WRITE_LOCK_WAIT_MS,
    type DbWorkerOperation,
} from '../workers/database-worker.types';

/**
 * What the quit waits for: every short write of something of his.
 * DEFAUT-FAVORI-PERDU-EN-QUITTANT-F8: only the resume points were held; a
 * star, a history row or an account written while the guide or the catalog
 * held the base was lost, without a word, if Aurora closed then. Never a long
 * one (an import, an account deleted): the quit would wait for nothing.
 */
export const HELD_AT_QUIT: ReadonlySet<DbWorkerOperation> =
    new Set<DbWorkerOperation>([
        // The resume points and the watched marks.
        'DB_SAVE_PLAYBACK_POSITION',
        'DB_CLEAR_PLAYBACK_POSITION',
        'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
        'DB_CLEAR_PLAYBACK_POSITIONS_BATCH',
        // The favourites and their order.
        'DB_ADD_FAVORITE',
        'DB_REMOVE_FAVORITE',
        'DB_REORDER_GLOBAL_FAVORITES',
        // One row of kept state: the order of all his favourites, the foreign
        // categories he shows.
        'DB_SET_APP_STATE',
        // The history.
        'DB_ADD_RECENT_ITEM',
        'DB_REMOVE_RECENT_ITEM',
        'DB_REMOVE_RECENT_ITEMS_BATCH',
        'DB_CLEAR_RECENTLY_VIEWED',
        'DB_CLEAR_PLAYLIST_RECENT_ITEMS',
        // The categories he hides or shows, the version he chose for a film.
        'DB_UPDATE_CATEGORY_VISIBILITY',
        'DB_SET_VOD_SOURCE_PIN',
        'DB_CLEAR_VOD_SOURCE_PIN',
        // His accounts (their own favourites too), one taking over another.
        'DB_CREATE_PLAYLIST',
        'DB_UPSERT_APP_PLAYLIST',
        'DB_UPSERT_APP_PLAYLISTS',
        'DB_UPDATE_PLAYLIST',
        'DB_APPLY_ACCOUNT_TAKEOVER',
    ]);

/**
 * The quit never waits longer than this for the held writes: past the whole
 * wait the base may give one while another worker writes (1.5 s before: such a
 * write was still lost). His window is closed already, and opening Aurora
 * again meanwhile comes back at once (`quit-hold.ts`).
 */
export const HELD_WRITES_LIMIT_MS = DB_WRITE_LOCK_WAIT_MS + 500;

const inFlight = new Set<Promise<unknown>>();

/** Returns `write` itself; the quit waits for it while it runs. */
export function holdUntilWritten<T>(write: Promise<T>): Promise<T> {
    inFlight.add(write);
    const settled = () => {
        inFlight.delete(write);
    };
    // Both branches handled: a failed write is the caller's to report.
    write.then(settled, settled);
    return write;
}

/**
 * For the quit (`beforeQuitDeferredServices`): null when nothing is held,
 * else settles once every write held now has (failed ones included), or
 * after `limitMs`.
 */
export function settleHeldWrites(
    limitMs: number = HELD_WRITES_LIMIT_MS
): Promise<void> | null {
    if (inFlight.size === 0) return null;
    const writes = [...inFlight];
    return new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, limitMs);
        void Promise.allSettled(writes).then(() => {
            clearTimeout(timer);
            resolve();
        });
    });
}
