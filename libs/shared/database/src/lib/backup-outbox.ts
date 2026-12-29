import type Database from 'better-sqlite3';
import { BACKUP_KIND_MODULES } from './backup-kinds';
import { preparedOnce } from './prepared-once';

// The modules' contract and list, for the main process (this file is in the
// lib's index).
export * from './backup-kind';
export { BACKUP_KIND_MODULES, backupKindModule } from './backup-kinds';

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
 * if its `seq` is still the one it sent (`clearBackupMarks`). A `put` whose row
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

/** The first four kinds, written here. */
export type BackupCoreKind = 'account' | 'favorite' | 'recent' | 'position';
/** The kinds of `backup-kinds.ts`, one module each (3R-FIREBASE-TOUT-PETIT). */
export type BackupModuleKind =
    | 'setting'
    | 'category'
    | 'pin'
    | 'epg-link'
    | 'account-lists'
    | 'heard-link'
    | 'heard';
/** What a mark is about. */
export type BackupKind = BackupCoreKind | BackupModuleKind;

const CORE_KINDS: readonly BackupCoreKind[] = [
    'account',
    'favorite',
    'recent',
    'position',
];

/** Every kind the outbox takes (its CHECK): the first four, then the modules'. */
export const BACKUP_KINDS: readonly string[] = ([] as string[]).concat(
    CORE_KINDS,
    BACKUP_KIND_MODULES.map((module) => module.kind)
);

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

const outboxTableSql = (
    table: string
): string => `CREATE TABLE IF NOT EXISTS ${table} (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN (${BACKUP_KINDS.map((kind) => `'${kind}'`).join(', ')})),
    item_key TEXT NOT NULL,
    op TEXT NOT NULL CHECK (op IN ('put', 'delete')),
    changed_at INTEGER NOT NULL,
    UNIQUE (kind, item_key)
)`;
const OUTBOX_TABLE_SQL = outboxTableSql(BACKUP_OUTBOX_TABLE);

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

/**
 * One of them written with another value (3R-FIREBASE-M3U-FAVORI-RENVOIE-
 * LISTE-F4): the app writes the whole document at each favourite or channel
 * watched, and an M3U list's `payload` holds every channel — the same text
 * written again marks nothing. Compared as written: never a JSON parse.
 */
const ACCOUNT_CHANGED = BACKUP_ACCOUNT_COLUMNS.map(
    (column) => `NEW."${column}" IS NOT OLD."${column}"`
).join(' OR ');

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

const CORE_STATEMENTS: readonly string[] = [
    OUTBOX_TABLE_SQL,
    // Accounts.
    trigger(
        'playlists_ai',
        'AFTER INSERT ON playlists',
        mark('account', accountKey('NEW'), 'put')
    ),
    trigger(
        'playlists_au',
        `AFTER UPDATE OF ${BACKUP_ACCOUNT_COLUMNS.join(', ')} ON playlists WHEN ${ACCOUNT_CHANGED}`,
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

/** The table, the first four kinds' triggers, then each module's. */
export const BACKUP_OUTBOX_STATEMENTS: readonly string[] = (
    [] as string[]
).concat(
    CORE_STATEMENTS,
    ...BACKUP_KIND_MODULES.map((module) => [...module.triggers])
);

/**
 * Made once, with the table: everything Hugo already did is marked, so the
 * first backup sends it all — nothing is left out because it predates them.
 */
const SEED = (kind: BackupKind, key: string, from: string) =>
    `INSERT OR IGNORE INTO ${BACKUP_OUTBOX_TABLE} (kind, item_key, op, changed_at) SELECT '${kind}', ${key}, 'put', ${NOW_MS} FROM ${from}`;
type ItemSource = readonly [BackupKind, string, string];
/** Each kind's rows and their keys: the seed's, and the check's at each start. */
const ITEM_SOURCES: readonly ItemSource[] = ([] as ItemSource[]).concat(
    [
        ['account', 'NEW.id', 'playlists NEW'],
        ['favorite', favoriteKey('NEW'), 'favorites NEW'],
        [
            'recent',
            `NEW.playlist_id || ${SEP} || c.type || ${SEP} || c.xtream_id`,
            'recently_viewed NEW JOIN content c ON c.id = NEW.content_id',
        ],
        ['position', positionKey('NEW'), 'playback_positions NEW'],
    ],
    BACKUP_KIND_MODULES.map((module): ItemSource => [
        module.kind as BackupKind,
        module.source[0],
        module.source[1],
    ])
);

/** The kinds the table's CHECK lacks (an older app made it); `null`: no table. */
function kindsMissing(sqliteDb: Database.Database): string[] | null {
    const row = sqliteDb
        .prepare(
            `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`
        )
        .get(BACKUP_OUTBOX_TABLE) as { sql: unknown } | undefined;
    if (row === undefined) return null;
    const sql = typeof row.sql === 'string' ? row.sql : '';
    return BACKUP_KINDS.filter((kind) => sql.indexOf(`'${kind}'`) < 0);
}

/** The outbox's triggers the base has, by name: the text that made each. */
function outboxTriggers(sqliteDb: Database.Database): Map<string, string> {
    const rows = sqliteDb
        .prepare(
            `SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND substr(name, 1, ${BACKUP_OUTBOX_TABLE.length + 1}) = ?`
        )
        .all(`${BACKUP_OUTBOX_TABLE}_`) as { name: string; sql: unknown }[];
    return new Map(
        rows.map((row) => [
            row.name,
            typeof row.sql === 'string' ? row.sql : '',
        ])
    );
}

/**
 * The table made again with every kind in its CHECK (SQLite cannot change a
 * CHECK in place): each mark kept with its `seq`, and the AUTOINCREMENT's
 * count never lowered — a `seq` is never given twice. The triggers that
 * write into it go first (a RENAME checks every trigger of the base); the
 * caller lays them again.
 */
function rebuildOutbox(sqliteDb: Database.Database): void {
    const newTable = `${BACKUP_OUTBOX_TABLE}_new`;
    for (const name of outboxTriggers(sqliteDb).keys()) {
        sqliteDb.prepare(`DROP TRIGGER IF EXISTS "${name}"`).run();
    }
    const counter = `SELECT seq FROM sqlite_sequence WHERE name = ?`;
    const last = sqliteDb.prepare(counter).get(BACKUP_OUTBOX_TABLE) as
        { seq: number } | undefined;
    sqliteDb.prepare(`DROP TABLE IF EXISTS ${newTable}`).run();
    sqliteDb.prepare(outboxTableSql(newTable)).run();
    sqliteDb
        .prepare(
            `INSERT INTO ${newTable} (seq, kind, item_key, op, changed_at) SELECT seq, kind, item_key, op, changed_at FROM ${BACKUP_OUTBOX_TABLE}`
        )
        .run();
    sqliteDb.prepare(`DROP TABLE ${BACKUP_OUTBOX_TABLE}`).run();
    sqliteDb
        .prepare(`ALTER TABLE ${newTable} RENAME TO ${BACKUP_OUTBOX_TABLE}`)
        .run();
    if (last === undefined) return;
    const now = sqliteDb.prepare(counter).get(BACKUP_OUTBOX_TABLE) as
        { seq: number } | undefined;
    if (now === undefined) {
        sqliteDb
            .prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)')
            .run(BACKUP_OUTBOX_TABLE, last.seq);
    } else if (now.seq < last.seq) {
        sqliteDb
            .prepare('UPDATE sqlite_sequence SET seq = ? WHERE name = ?')
            .run(last.seq, BACKUP_OUTBOX_TABLE);
    }
}

/**
 * The table, made once, with the marks of what exists already; its triggers,
 * checked at each start, in one transaction: the app's own definition
 * replaces an older one, a table rebuilt by a migration (which drops its
 * triggers) gets them back, and a trigger the app no longer has is dropped.
 * One already as the app writes it is left alone: dropping and making the
 * 29 again at each start changed the schema 58 times for nothing
 * (3R-SAUVEGARDE-DECLENCHEURS-CHAQUE-LANCEMENT-F5). A table an older app made
 * gets the kinds it lacks, and their items are marked as the first time
 * (3R-FIREBASE-TOUT-PETIT).
 */
export function ensureBackupOutbox(sqliteDb: Database.Database): void {
    sqliteDb.transaction(() => {
        const missing = kindsMissing(sqliteDb);
        if (missing !== null && missing.length > 0) rebuildOutbox(sqliteDb);
        const laid = outboxTriggers(sqliteDb);
        const wanted = new Set<string>();
        for (const statement of BACKUP_OUTBOX_STATEMENTS) {
            const name = triggerName(statement);
            if (name === null) {
                sqliteDb.prepare(statement).run();
                continue;
            }
            wanted.add(name);
            if (laid.get(name) === statement) continue;
            if (laid.has(name)) {
                sqliteDb.prepare(`DROP TRIGGER "${name}"`).run();
            }
            sqliteDb.prepare(statement).run();
        }
        for (const name of laid.keys()) {
            if (!wanted.has(name)) {
                sqliteDb.prepare(`DROP TRIGGER "${name}"`).run();
            }
        }
        for (const [kind, key, from] of ITEM_SOURCES) {
            if (missing === null || missing.indexOf(kind) >= 0) {
                sqliteDb.prepare(SEED(kind, key, from)).run();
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

const CLEAR_SQL = `DELETE FROM ${BACKUP_OUTBOX_TABLE} WHERE kind = ? AND item_key = ? AND seq = ?`;

/**
 * The marks sent: removed in one write, each unless its item changed
 * meanwhile (a bigger `seq`: the newer change stays, to be sent). The number
 * removed. One write each, 500 of them held the process that answers the
 * clicks for 31 ms (5-SAUVEGARDE-ENVOI-UN-PAR-UN-F1).
 */
export function clearBackupMarks(
    sqliteDb: Database.Database,
    sent: readonly Pick<BackupMark, 'kind' | 'key' | 'seq'>[]
): number {
    if (sent.length === 0) return 0;
    const clear = preparedOnce(sqliteDb, CLEAR_SQL);
    return sqliteDb
        .transaction(() => {
            let cleared = 0;
            for (const mark of sent) {
                cleared += clear.run(mark.kind, mark.key, mark.seq).changes;
            }
            return cleared;
        })
        .immediate();
}

/** An item of the base, named as its mark names it. */
export type BackupItemKey = Pick<BackupMark, 'kind' | 'key'>;

const ITEM_KEYS_SQL = ITEM_SOURCES.map(
    ([kind, key, from]) =>
        [kind, `SELECT DISTINCT ${key} AS key FROM ${from}`] as const
);

/**
 * Every item of the base, by the key its mark has — the seed's and the
 * triggers' own expressions, one query per kind, accounts first: what the
 * check at each start compares with Firebase (`backup-verify.ts`).
 */
export function readBackupKeys(
    sqliteDb: Database.Database,
    /** Only these kinds (a sealed kind's deleted traces, `backup-restore.ts`). */
    only?: readonly string[]
): BackupItemKey[] {
    const items: BackupItemKey[] = [];
    for (const [kind, sql] of ITEM_KEYS_SQL) {
        if (only !== undefined && only.indexOf(kind) < 0) continue;
        const rows = sqliteDb.prepare(sql).all() as { key: unknown }[];
        for (const row of rows) {
            if (typeof row.key === 'string') items.push({ kind, key: row.key });
        }
    }
    return items;
}

/**
 * A `put` mark for each item that has none, in one transaction. A mark
 * already waiting keeps its op and its `seq` (`INSERT OR IGNORE`, never the
 * triggers' DELETE then INSERT). The number of marks added.
 */
export function addBackupMarks(
    sqliteDb: Database.Database,
    items: readonly BackupItemKey[]
): number {
    if (items.length === 0) return 0;
    const insert = sqliteDb.prepare(
        `INSERT OR IGNORE INTO ${BACKUP_OUTBOX_TABLE} (kind, item_key, op, changed_at) VALUES (?, ?, 'put', ${NOW_MS})`
    );
    return sqliteDb.transaction(() => {
        let added = 0;
        for (const item of items) {
            added += insert.run(item.kind, item.key).changes;
        }
        return added;
    })();
}

/** A mark's key, split into its parts. */
export function backupKeyParts(key: string): string[] {
    return key.split(BACKUP_KEY_SEPARATOR);
}
