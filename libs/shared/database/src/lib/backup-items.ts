import type Database from 'better-sqlite3';
import { backupKindModule } from './backup-kinds';
import {
    BACKUP_ACCOUNT_COLUMNS,
    backupKeyParts,
    type BackupMark,
} from './backup-outbox';
import { preparedOnce } from './prepared-once';

/**
 * 3R-FIREBASE: the value a `put` mark of the outbox stands for, read from the
 * base at the moment it is sent — so the newest value always leaves, never
 * an older one (a change made meanwhile has a bigger `seq` and is sent again).
 *
 * Each value is a plain JSON object keyed by the base's own column names,
 * with SQLite's raw values (booleans as 0/1): the restore writes them back
 * with no mapping to keep right. Left out:
 * - the auto ids (`id`, `content_id`): they differ from one PC to the next;
 * - the account id (`playlist_id`): the sender puts it in the path, hashed,
 *   and seals it inside the account — an address taken as an id may carry a
 *   provider user name and password.
 *
 * `null` when the row is gone (a cascade after the mark: an account deleted,
 * a title gone from the catalog) or the key cannot be read: the sender skips
 * the mark, never sends it as a deletion (see `backup-outbox.ts`).
 */
export type BackupItemValue = Record<string, unknown>;

const FAVORITE_COLUMNS = [
    'type',
    'xtream_id',
    'title',
    'poster_url',
    'backdrop_url',
    'tmdb_id',
    'release_year',
    'original_title',
    'identity_conflict',
    'added_at',
    'position',
] as const;

const POSITION_COLUMNS = [
    'content_type',
    'content_xtream_id',
    'series_xtream_id',
    'season_number',
    'episode_number',
    'position_seconds',
    'duration_seconds',
    'updated_at',
] as const;

/** The title's own columns: enough to find it again on another PC. */
const RECENT_CONTENT_COLUMNS = [
    'type',
    'xtream_id',
    'title',
    'original_title',
    'release_year',
    'tmdb_id',
] as const;

const quoted = (columns: readonly string[], table = ''): string =>
    columns.map((column) => `${table}"${column}"`).join(', ');

const ACCOUNT_SQL = `SELECT ${quoted(BACKUP_ACCOUNT_COLUMNS)} FROM playlists WHERE id = ?`;

const FAVORITE_SQL =
    `SELECT ${quoted(FAVORITE_COLUMNS)} FROM favorites ` +
    'WHERE playlist_id = ? AND type = ? AND xtream_id = ?';

const POSITION_SQL =
    `SELECT ${quoted(POSITION_COLUMNS)} FROM playback_positions ` +
    'WHERE playlist_id = ? AND content_type = ? AND content_xtream_id = ?';

/**
 * A title can sit in two categories of the same account (one `content` row
 * each), so one key can hold two history rows: the latest one stands for it.
 */
const RECENT_SQL =
    `SELECT ${quoted(RECENT_CONTENT_COLUMNS, 'c.')}, rv."viewed_at" ` +
    'FROM recently_viewed rv JOIN content c ON c.id = rv.content_id ' +
    'WHERE rv.playlist_id = ? AND c.type = ? AND c.xtream_id = ? ' +
    'ORDER BY rv.viewed_at DESC, rv.id DESC LIMIT 1';

const SQL_BY_KIND: Readonly<Record<string, string>> = {
    favorite: FAVORITE_SQL,
    recent: RECENT_SQL,
    position: POSITION_SQL,
};

/**
 * The current value of a mark's item; `null` when its row is gone or its
 * key has not the parts of its kind. The provider id is bound as the text of
 * the key: the column's INTEGER affinity compares it as a number.
 */
export function readBackupItem(
    sqliteDb: Database.Database,
    mark: Pick<BackupMark, 'kind' | 'key'>
): BackupItemValue | null {
    if (mark.kind === 'account') {
        return plain(preparedOnce(sqliteDb, ACCOUNT_SQL).get(mark.key));
    }
    // 3R-FIREBASE-TOUT-PETIT: a kind of `backup-kinds.ts` reads its own.
    const module = backupKindModule(mark.kind);
    if (module !== undefined) return module.read(sqliteDb, mark.key);
    const sql = Object.prototype.hasOwnProperty.call(SQL_BY_KIND, mark.kind)
        ? SQL_BY_KIND[mark.kind]
        : undefined;
    const parts = backupKeyParts(mark.key);
    if (sql === undefined || parts.length !== 3) return null;
    return plain(preparedOnce(sqliteDb, sql).get(...parts));
}

/** A row as a plain object of its own columns; `null` for no row. */
function plain(row: unknown): BackupItemValue | null {
    if (typeof row !== 'object' || row === null) return null;
    return { ...(row as BackupItemValue) };
}
