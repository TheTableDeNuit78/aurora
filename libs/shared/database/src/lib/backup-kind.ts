import type Database from 'better-sqlite3';

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:43: « tout ce qui prend peu
 * de place dans Firebase, sauf les téléchargements »): one more kind of item
 * the backup keeps, written in its own file and listed in `backup-kinds.ts`.
 * The outbox, the sender, the read-back and the check at each start handle
 * every module the same way as their own kinds (`backup-outbox.ts`).
 *
 * Two shapes:
 * - `account`: the key is the account id, then two parts, joined by
 *   `char(31)` (`BACKUP_KEY_SEPARATOR`) — like a favourite. Its place is
 *   `<branch>/<hashed account>/<part 2>/<part 3>`, its value sent in clear:
 *   never put a password, an address or an account id in it.
 * - `sealed`: the key is one text. Its place is `<branch>/<hash of the key>`,
 *   its value sealed with the backup key (as an account): for what may hold
 *   an account id, an address or a key.
 */
export type BackupKindShape = 'account' | 'sealed';

/** What applying one remote item did. */
export type BackupApplyOutcome = 'applied' | 'unchanged' | 'waiting' | 'failed';

/** One item read back from Firebase, for `BackupKindModule.apply`. */
export interface BackupModuleItem {
    readonly kind: string;
    /** The outbox key (see `BackupKindShape`). */
    readonly key: string;
    /** When it changed, ms since 1970, as the sender stamped it. */
    readonly at: number;
    readonly deleted?: boolean;
    /**
     * The value `read` gave on the PC that sent it; a field Firebase dropped
     * (a `null`) is missing. Absent for a deletion.
     */
    readonly value?: Record<string, unknown> | null;
}

export interface BackupKindModule {
    /** Its name in the outbox (`backup_outbox.kind`): `[a-z-]+`, unique. */
    readonly kind: string;
    /** Its branch under `users/<uid>` in Firebase: `[a-z-]+`, unique. */
    readonly branch: string;
    readonly shape: BackupKindShape;
    /**
     * `account` shape: the value's own fields equal to key parts 2 and 3 —
     * how a part that was hashed (over 768 bytes) is read back.
     */
    readonly keyFields?: readonly [string, string];
    /**
     * Its triggers, each `backupTriggerSql(...)`: dropped and laid again at
     * each start. A trigger name must be unique in the whole base.
     */
    readonly triggers: readonly string[];
    /**
     * Its items and their keys: [the key, as an SQL expression over the alias
     * `NEW`; the FROM clause that names its table `NEW`]. Marks everything at
     * the first start, and the check at each start lists the items with it.
     */
    readonly source: readonly [string, string];
    /**
     * A big branch read back only now and then (`backup-read-back.ts`): when
     * its table is empty on this PC, or its last read-back is this old (ms).
     * Absent: read back, and checked, at each start.
     */
    readonly readBackEveryMs?: number;
    /**
     * The item's current value — plain JSON (text, numbers, booleans,
     * objects; never a Buffer: the web compiles this lib) — or `null` when its
     * row is gone or its key cannot be read: then nothing is sent.
     */
    read(db: Database.Database, key: string): Record<string, unknown> | null;
    /**
     * Writes one remote item (its value, or its deletion), inside its own
     * savepoint. Called only after the common checks: a newer change of the
     * PC not sent yet is kept, and an `account` item older than its account's
     * deletion is ignored. `waiting`: what it needs is not on this PC yet (an
     * account, a title): the next start tries again. Never throws on an
     * item it cannot read: `failed`.
     */
    apply(db: Database.Database, item: BackupModuleItem): BackupApplyOutcome;
    /**
     * Once per read-back, inside its transaction, after all its items: the
     * keys of this kind it wrote (`applied` only), for what the app keeps
     * beside the rows (the titles shown). A failure undoes the whole
     * read-back, tried again at the next start.
     */
    afterApply?(db: Database.Database, keys: readonly string[]): void;
}

/** The outbox table (`BACKUP_OUTBOX_TABLE` of `backup-outbox.ts`). */
const OUTBOX = 'backup_outbox';

/** The separator of a key's parts, in SQL (`BACKUP_KEY_SEPARATOR`). */
export const BACKUP_SEP_SQL = 'char(31)';

/** Now, in ms since 1970, by the base's clock. */
export const BACKUP_NOW_MS_SQL = `CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)`;

/**
 * The item's mark replaced by this one (`only`: an SQL condition, else
 * always): deleted, then inserted — never an older mark left in place.
 */
export function backupMarkSql(
    kind: string,
    key: string,
    op: 'put' | 'delete',
    only = '1'
): string {
    return (
        `DELETE FROM ${OUTBOX} WHERE kind = '${kind}' AND item_key = ${key} AND ${only}; ` +
        `INSERT INTO ${OUTBOX} (kind, item_key, op, changed_at) SELECT '${kind}', ${key}, '${op}', ${BACKUP_NOW_MS_SQL} WHERE ${only};`
    );
}

/** `CREATE TRIGGER backup_outbox_<name> <when> BEGIN <body> END`. */
export function backupTriggerSql(
    name: string,
    when: string,
    body: string
): string {
    return `CREATE TRIGGER backup_outbox_${name} ${when} BEGIN ${body} END`;
}

/** An item whose key changed in an UPDATE: the old key deleted, the new one put. */
export function backupMovedSql(
    kind: string,
    key: (row: 'NEW' | 'OLD') => string
): string {
    return (
        backupMarkSql(kind, key('OLD'), 'delete', `${key('OLD')} IS NOT ${key('NEW')}`) +
        ' ' +
        backupMarkSql(kind, key('NEW'), 'put')
    );
}

/**
 * True while the row's account is still there: a row that goes with its
 * account (a cascade) marks nothing — the account's own mark covers it.
 */
export function backupAccountStaysSql(row: 'OLD', column = 'playlist_id'): string {
    return `EXISTS (SELECT 1 FROM playlists p WHERE p.id = ${row}.${column})`;
}
