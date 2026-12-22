import type Database from 'better-sqlite3';

/**
 * 3R-FIREBASE (Hugo, 30 Nov 2026 at 19:53, 20:04 and 20:09: « la dernière
 * position des films […] des séries […] tous les trucs que j'ai vus, tous les
 * trucs en favori » — « il ne faudrait vraiment pas créer d'erreur et rien
 * oublier »): what Hugo did is marked here by the base itself, as it changes —
 * whoever wrote it (a screen, the worker, an import) —, so the backup sends
 * each change and never misses one, even one made while it was off.
 *
 * One mark per item: a newer change replaces the older one under a bigger
 * `seq` (AUTOINCREMENT: never given twice, even once the table is empty), and
 * the backup reads the item's value when it sends it; it removes a mark only
 * if its `seq` is still the one it sent (`clearBackupMark`). A `put` whose row
 * is gone meanwhile (a cascade, below) is skipped by the sender, never sent as
 * a deletion.
 *
 * Each trigger deletes the item's mark, then inserts the new one: a statement
 * that fires it with `OR IGNORE` (SQLite then applies it to the trigger's
 * statements too) can never keep an older mark in place of the new one.
 *
 * A row that goes with its parent — an account deleted (its favorites,
 * history and positions cascade), a title gone from the catalog (its history
 * cascades, R5-historique) — marks nothing: the backup never deletes what a
 * cascade removed; the account's own mark covers the account.
 */
export const BACKUP_OUTBOX_TABLE = 'backup_outbox';

/** What a mark is about. */
export type BackupKind = 'account' | 'favorite' | 'recent' | 'position';

/** The separator of a mark's key parts (never in an id, a type or a number). */
export const BACKUP_KEY_SEPARATOR = '\u001f';

export interface BackupMark {
    readonly kind: BackupKind;
    /**
     * account: its id; favorite and recent: account, type (live | movie |
     * series), provider id; position: account, vod | episode, provider id.
     */
    readonly key: string;
    readonly op: 'put' | 'delete';
    /** Milliseconds since 1970, by the base's clock. */
    readonly changedAt: number;
    /** Grows with each change; never given twice. */
    readonly seq: number;
}

const OUTBOX_TABLE_SQL = `CREATE TABLE IF NOT EXISTS ${BACKUP_OUTBOX_TABLE} (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('account', 'favorite', 'recent', 'position')),
    item_key TEXT NOT NULL,
    op TEXT NOT NULL CHECK (op IN ('put', 'delete')),
    changed_at INTEGER NOT NULL,
    UNIQUE (kind, item_key)
)`;

const SEP = 'char(31)';
const NOW_MS = `CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)`;

/** The item's mark replaced by this one (`only`: a condition, else always). */
function mark(
    kind: BackupKind,
    key: string,
    op: 'put' | 'delete',
    only = '1'
): string {
    return (
        `DELETE FROM ${BACKUP_OUTBOX_TABLE} WHERE kind = '${kind}' AND item_key = ${key} AND ${only}; ` +
        `INSERT INTO ${BACKUP_OUTBOX_TABLE} (kind, item_key, op, changed_at) SELECT '${kind}', ${key}, '${op}', ${NOW_MS} WHERE ${only};`
    );
}

const accountKey = (row: 'NEW' | 'OLD') => `${row}.id`;
const favoriteKey = (row: 'NEW' | 'OLD') =>
    `${row}.playlist_id || ${SEP} || ${row}.type || ${SEP} || ${row}.xtream_id`;
const positionKey = (row: 'NEW' | 'OLD') =>
    `${row}.playlist_id || ${SEP} || ${row}.content_type || ${SEP} || ${row}.content_xtream_id`;
/** History rows hold a content id: its type and provider id, read in `content`. */
const recentKey = (row: 'NEW' | 'OLD') =>
    `(SELECT ${row}.playlist_id || ${SEP} || c.type || ${SEP} || c.xtream_id FROM content c WHERE c.id = ${row}.content_id)`;
const accountStays = (row: 'OLD') =>
    `EXISTS (SELECT 1 FROM playlists p WHERE p.id = ${row}.playlist_id)`;

/**
 * The account's own columns: a refresh's counters and dates (`count`,
 * `update_date`, `last_usage`…) are not Hugo's doing, and change often.
 */
export const BACKUP_ACCOUNT_COLUMNS: readonly string[] = [
    'name',
    'serverUrl',
    'username',
    'password',
    'type',
    'userAgent',
    'origin',
    'referrer',
    'filePath',
    'epg_urls',
    'manual_epg_urls',
    'disabled_epg_urls',
    'auto_import_epg',
    'autoRefresh',
    'macAddress',
    'url',
    'portal_url',
    'position',
    'payload',
];

const trigger = (name: string, when: string, body: string) =>
    `CREATE TRIGGER backup_outbox_${name} ${when} BEGIN ${body} END`;

/** A trigger statement's name; `null` for the table's. */
const triggerName = (statement: string): string | null =>
    /^CREATE TRIGGER (\w+) /.exec(statement)?.[1] ?? null;

/** An item whose key changed: the old key deleted, the new one put. */
const moved = (kind: BackupKind, key: (row: 'NEW' | 'OLD') => string): string =>
    mark(kind, key('OLD'), 'delete', `${key('OLD')} IS NOT ${key('NEW')}`) +
    ' ' +
    mark(kind, key('NEW'), 'put');

export const BACKUP_OUTBOX_STATEMENTS: readonly string[] = [
    OUTBOX_TABLE_SQL,
    // Accounts.
    trigger(
        'playlists_ai',
        'AFTER INSERT ON playlists',
        mark('account', accountKey('NEW'), 'put')
    ),
    trigger(
        'playlists_au',
        `AFTER UPDATE OF ${BACKUP_ACCOUNT_COLUMNS.join(', ')} ON playlists`,
        mark('account', accountKey('NEW'), 'put')
    ),
    trigger(
        'playlists_ad',
        'AFTER DELETE ON playlists',
        mark('account', accountKey('OLD'), 'delete')
    ),
    // Favorites (their order included).
    trigger(
        'favorites_ai',
        'AFTER INSERT ON favorites',
        mark('favorite', favoriteKey('NEW'), 'put')
    ),
    trigger(
        'favorites_au',
        'AFTER UPDATE OF playlist_id, xtream_id, type, title, position, added_at ON favorites',
        moved('favorite', favoriteKey)
    ),
    trigger(
        'favorites_ad',
        `AFTER DELETE ON favorites WHEN ${accountStays('OLD')}`,
        mark('favorite', favoriteKey('OLD'), 'delete')
    ),
    // History.
    trigger(
        'recently_viewed_ai',
        `AFTER INSERT ON recently_viewed WHEN ${recentKey('NEW')} IS NOT NULL`,
        mark('recent', recentKey('NEW'), 'put')
    ),
    trigger(
        'recently_viewed_au',
        `AFTER UPDATE ON recently_viewed WHEN ${recentKey('NEW')} IS NOT NULL`,
        mark('recent', recentKey('NEW'), 'put')
    ),
    // A title gone from the catalog takes its history row (cascade): kept on
    // the backup, as in the native journal (R5-historique).
    trigger(
        'recently_viewed_ad',
        `AFTER DELETE ON recently_viewed WHEN ${accountStays('OLD')} AND ${recentKey('OLD')} IS NOT NULL`,
        mark('recent', recentKey('OLD'), 'delete')
    ),
    // Positions: the exact one, at each save.
    trigger(
        'playback_positions_ai',
        'AFTER INSERT ON playback_positions',
        mark('position', positionKey('NEW'), 'put')
    ),
    trigger(
        'playback_positions_au',
        'AFTER UPDATE ON playback_positions',
        moved('position', positionKey)
    ),
    trigger(
        'playback_positions_ad',
        `AFTER DELETE ON playback_positions WHEN ${accountStays('OLD')}`,
        mark('position', positionKey('OLD'), 'delete')
    ),
];

/**
 * Made once, with the table: everything Hugo already did is marked, so the
 * first backup sends it all — nothing is left out because it predates them.
 */
const SEED = (kind: BackupKind, key: string, from: string) =>
    `INSERT OR IGNORE INTO ${BACKUP_OUTBOX_TABLE} (kind, item_key, op, changed_at) SELECT '${kind}', ${key}, 'put', ${NOW_MS} FROM ${from}`;
const SEED_STATEMENTS: readonly string[] = [
    SEED('account', 'NEW.id', 'playlists NEW'),
    SEED('favorite', favoriteKey('NEW'), 'favorites NEW'),
    SEED(
        'recent',
        `NEW.playlist_id || ${SEP} || c.type || ${SEP} || c.xtream_id`,
        'recently_viewed NEW JOIN content c ON c.id = NEW.content_id'
    ),
    SEED('position', positionKey('NEW'), 'playback_positions NEW'),
];

/**
 * The table, made once, with the marks of what exists already; its triggers,
 * laid down again at each start, in one transaction: the app's own
 * definition always replaces an older one, and a table rebuilt by a
 * migration (which drops its triggers) gets them back.
 */
export function ensureBackupOutbox(sqliteDb: Database.Database): void {
    sqliteDb.transaction(() => {
        const made = sqliteDb
            .prepare(
                `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`
            )
            .get(BACKUP_OUTBOX_TABLE);
        for (const statement of BACKUP_OUTBOX_STATEMENTS) {
            const name = triggerName(statement);
            if (name) sqliteDb.prepare(`DROP TRIGGER IF EXISTS ${name}`).run();
            sqliteDb.prepare(statement).run();
        }
        if (!made) {
            for (const statement of SEED_STATEMENTS) {
                sqliteDb.prepare(statement).run();
            }
        }
    })();
}

/** The marks to send, the oldest first. */
export function readBackupMarks(
    sqliteDb: Database.Database,
    limit = 500
): BackupMark[] {
    return (
        sqliteDb
            .prepare(
                `SELECT kind, item_key AS key, op, changed_at AS changedAt, seq FROM ${BACKUP_OUTBOX_TABLE} ORDER BY seq LIMIT ?`
            )
            .all(limit) as BackupMark[]
    ).map((row) => ({ ...row }));
}

/**
 * The mark sent: removed, unless the item changed meanwhile (a bigger `seq`:
 * the newer change stays, to be sent). True when it was removed.
 */
export function clearBackupMark(
    sqliteDb: Database.Database,
    sent: Pick<BackupMark, 'kind' | 'key' | 'seq'>
): boolean {
    return (
        sqliteDb
            .prepare(
                `DELETE FROM ${BACKUP_OUTBOX_TABLE} WHERE kind = ? AND item_key = ? AND seq = ?`
            )
            .run(sent.kind, sent.key, sent.seq).changes === 1
    );
}

/** A mark's key, split into its parts. */
export function backupKeyParts(key: string): string[] {
    return key.split(BACKUP_KEY_SEPARATOR);
}
