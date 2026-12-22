import type BetterSqlite3 from 'better-sqlite3';
import type { AppDatabase } from '../database.types';
import { deletePlaylist } from './playlist.operations';

/** The name IPTVnator's playback-position save gave a source it created. */
export const PLACEHOLDER_PLAYLIST_NAME = 'Imported Playlist';

/**
 * A row made of an id, that name and a type, and nothing a real source
 * fills: no server, user, address, portal, MAC, file or payload. A source
 * the user named so keeps at least one of them, so it is never taken.
 */
const PLACEHOLDER_PLAYLIST_IDS_SQL = `SELECT id FROM playlists
    WHERE name = ?
      AND COALESCE(serverUrl, '') = '' AND COALESCE(username, '') = ''
      AND COALESCE(url, '') = '' AND COALESCE(portal_url, '') = ''
      AND COALESCE(macAddress, '') = '' AND COALESCE(filePath, '') = ''
      AND payload IS NULL`;

export interface PlaceholderPlaylistCleanup {
    /**
     * Finds the placeholder rows the first time it is called, hides them
     * at once, and deletes them one after the other in the background. The
     * connection is read inside its guard: a base that cannot be read
     * leaves the lists as they are and says so.
     */
    scanOnce(db: AppDatabase, sqlite: () => BetterSqlite3.Database): void;
    /** A source list (rows keyed `_id`) without the rows being deleted. */
    visible<T extends object>(rows: T[]): T[];
    /** Settles when the deletions `scanOnce` started are over. */
    settled(): Promise<void>;
}

/**
 * 3B-SUPPR-COMPTE-BLOQUE (Hugo, 3 Dec 2026 at 19:25: « quand je fais sup le
 * compte sur aurora je peux entre voir des films ect mais apres je peux
 * plus »). IPTVnator's position save created an « Imported Playlist » row
 * for any source it did not find: a title still playing when its account
 * was deleted brought the account back as a nameless source, and the next
 * catalog read imported the whole catalog again under it (his base, read
 * on a copy: 608 categories and 154 117 titles under it). Positions no
 * longer create sources (`savePlaybackPosition`); the rows already made are
 * hidden from the source lists as the worker opens the base, then deleted
 * as an account is — the backup outbox records the delete, so a synced copy
 * goes too. A delete that fails keeps its row hidden until the next start,
 * which tries again.
 */
export function createPlaceholderPlaylistCleanup(
    remove: (db: AppDatabase, id: string) => Promise<unknown> = deletePlaylist,
    warn: (message: string, error: unknown) => void = (message, error) =>
        console.warn(message, error)
): PlaceholderPlaylistCleanup {
    const hidden = new Set<string>();
    let scanned = false;
    let queue: Promise<void> = Promise.resolve();

    return {
        scanOnce(db, sqlite) {
            if (scanned) return;
            scanned = true;
            let ids: string[];
            try {
                ids = (
                    sqlite()
                        .prepare(PLACEHOLDER_PLAYLIST_IDS_SQL)
                        .all(PLACEHOLDER_PLAYLIST_NAME) as { id: string }[]
                ).map((row) => row.id);
            } catch (error) {
                warn('[placeholder sources] Could not look for them:', error);
                return;
            }
            for (const id of ids) {
                hidden.add(id);
                queue = queue
                    .then(() => remove(db, id))
                    .then(
                        () => {
                            hidden.delete(id);
                        },
                        (error) =>
                            warn(
                                `[placeholder sources] Could not delete ${id}:`,
                                error
                            )
                    );
            }
        },
        visible(rows) {
            return hidden.size === 0
                ? rows
                : rows.filter(
                      (row) =>
                          !hidden.has(String((row as { _id?: unknown })._id))
                  );
        },
        settled() {
            return queue;
        },
    };
}
