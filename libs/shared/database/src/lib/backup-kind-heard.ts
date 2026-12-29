import type Database from 'better-sqlite3';
import {
    BACKUP_SEP_SQL,
    backupAccountStaysSql,
    backupMarkSql,
    backupMovedSql,
    backupTriggerSql,
    type BackupKindModule,
    type BackupModuleItem,
} from './backup-kind';
import { takeHeardThroughLink } from './heard-french-kept';
import {
    HEARD_FRENCH_TABLE,
    refreshShownHeardFrench,
} from './heard-french-store';
import { preparedOnce } from './prepared-once';

/**
 * 3R-FIREBASE-TOUT-PETIT + 3R-ECOUTE-TOUT (Hugo, 3 Dec 2026 at 01:01, C289 a:
 * « donc garde tout »): every title the French-sound listening read, so a
 * new PC or a reinstall does not read the provider's sheets all over again.
 *
 * Its place: `heard/<hashed account>/<movie|series>/<id>`, the value in clear
 * — a title, its verdict and when it was read; never an address, a login or
 * an account id. A title that goes with its account marks nothing.
 */

type Row = 'NEW' | 'OLD';

/** `BACKUP_KEY_SEPARATOR`: the `char(31)` of `BACKUP_SEP_SQL`. */
const SEP = String.fromCharCode(31);
const TYPES: readonly string[] = ['movie', 'series'];
/** The table's CHECK: one other word would make the whole read-back fail. */
const VERDICTS: readonly string[] = ['french', 'other', 'unknown'];
const COLUMNS = ['f', 'v', 'n', 't'];
const WHERE = 'WHERE playlist_id = ? AND type = ? AND xtream_id = ?';

/** `<account> char(31) <type> char(31) <xtream id>`, like a favourite. */
const keySql = (row: Row): string =>
    `${row}.playlist_id || ${BACKUP_SEP_SQL} || ${row}.type || ${BACKUP_SEP_SQL} || ${row}.xtream_id`;

/** A row whose key or verdict changed (the listening's UPSERT already skips the same one). */
const changedSql = ['playlist_id', 'type', 'xtream_id', ...COLUMNS]
    .map((column) => `NEW.${column} IS NOT OLD.${column}`)
    .join(' OR ');

interface HeardRef {
    readonly playlistId: string;
    readonly type: string;
    readonly xtreamId: number;
}

interface HeardValue {
    readonly f: number;
    readonly v: string;
    readonly n: string;
    readonly t: number;
}

function heardRef(key: unknown): HeardRef | null {
    const parts = typeof key === 'string' ? key.split(SEP) : [];
    if (
        parts.length !== 3 ||
        parts[0] === '' ||
        TYPES.indexOf(parts[1]) < 0 ||
        !/^\d{1,15}$/.test(parts[2])
    )
        return null;
    return {
        playlistId: parts[0],
        type: parts[1],
        xtreamId: Number(parts[2]),
    };
}

const HERE_SQL = `SELECT f, v, n, t FROM ${HEARD_FRENCH_TABLE} ${WHERE}`;
const ACCOUNT_SQL = 'SELECT 1 FROM playlists WHERE id = ?';
const DELETE_SQL = `DELETE FROM ${HEARD_FRENCH_TABLE} ${WHERE}`;
const WRITE_SQL =
    `INSERT INTO ${HEARD_FRENCH_TABLE} (playlist_id, type, xtream_id, f, v, n, t) VALUES (?, ?, ?, ?, ?, ?, ?) ` +
    'ON CONFLICT(playlist_id, type, xtream_id) DO UPDATE SET f = excluded.f, v = excluded.v, n = excluded.n, t = excluded.t';

function heardHere(db: Database.Database, ref: HeardRef): HeardValue | null {
    const row = preparedOnce(db, HERE_SQL).get(
        ref.playlistId,
        ref.type,
        ref.xtreamId
    ) as HeardValue | undefined;
    if (row === undefined) return null;
    return { f: row.f !== 0 ? 1 : 0, v: row.v, n: row.n, t: Number(row.t) };
}

/** The verdict a remote item carries; `null` when it cannot be read. */
function heardAsked(value: BackupModuleItem['value']): HeardValue | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return null;
    const { f, v, n, t } = value;
    const shown = f === 1 || f === true ? 1 : f === 0 || f === false ? 0 : null;
    if (
        shown === null ||
        typeof v !== 'string' ||
        VERDICTS.indexOf(v) < 0 ||
        typeof n !== 'string' ||
        typeof t !== 'number' ||
        !Number.isSafeInteger(t) ||
        t < 0
    )
        return null;
    return { f: shown, v, n, t };
}

const accountHere = (db: Database.Database, playlistId: string): boolean =>
    preparedOnce(db, ACCOUNT_SQL).get(playlistId) !== undefined;

const same = (a: HeardValue, b: HeardValue): boolean =>
    a.f === b.f && a.v === b.v && a.n === b.n && a.t === b.t;

/**
 * A title read later on this PC keeps its verdict: the newest reading of the
 * provider's sheet wins, whichever PC made it.
 */
const staysHere = (here: HeardValue, asked: HeardValue): boolean =>
    here.t > asked.t || same(here, asked);

/** A title of this PC, as `read` gives it. */
export interface HeardTitleHere extends HeardValue {
    readonly type: string;
    readonly xtream_id: number;
}

/** Every title of this PC in one read, each by its key in the outbox. */
export function readHeardTitles(
    db: Database.Database
): Map<string, HeardTitleHere> {
    const titles = new Map<string, HeardTitleHere>();
    const rows = db
        .prepare(
            `SELECT ${keySql('NEW')} AS key, type, xtream_id, f <> 0 AS f, v, n, t FROM ${HEARD_FRENCH_TABLE} NEW`
        )
        .all() as (HeardTitleHere & { readonly key: string })[];
    for (const { key, ...title } of rows) titles.set(key, title);
    return titles;
}

/** Whether `apply` would leave this title of `readHeardTitles` as it is. */
export function heardStaysHere(
    here: HeardTitleHere | undefined,
    item: BackupModuleItem
): boolean {
    if (here === undefined || item.deleted === true) return false;
    const asked = heardAsked(item.value);
    return asked !== null && staysHere(here, asked);
}

export const BACKUP_HEARD_MODULE: BackupKindModule = {
    kind: 'heard',
    branch: 'heard',
    shape: 'account',
    keyFields: ['type', 'xtream_id'],
    triggers: [
        backupTriggerSql(
            'heard_ins',
            `AFTER INSERT ON ${HEARD_FRENCH_TABLE}`,
            backupMarkSql('heard', keySql('NEW'), 'put')
        ),
        backupTriggerSql(
            'heard_upd',
            `AFTER UPDATE ON ${HEARD_FRENCH_TABLE} WHEN ${changedSql}`,
            backupMovedSql('heard', keySql)
        ),
        backupTriggerSql(
            'heard_del',
            `AFTER DELETE ON ${HEARD_FRENCH_TABLE} WHEN ${backupAccountStaysSql('OLD')}`,
            backupMarkSql('heard', keySql('OLD'), 'delete')
        ),
    ],
    source: [keySql('NEW'), `${HEARD_FRENCH_TABLE} NEW`],
    // C298 b: its branch (every title of every account) read back when this
    // PC has none, or once a week — never at each start.
    readBackEveryMs: 7 * 24 * 60 * 60 * 1000,
    read(db, key) {
        const ref = heardRef(key);
        const here = ref === null ? null : heardHere(db, ref);
        if (ref === null || here === null) return null;
        return { type: ref.type, xtream_id: ref.xtreamId, ...here };
    },
    apply(db, item) {
        const ref = heardRef(item.key);
        if (ref === null) return 'failed';
        if (item.deleted === true) {
            const gone = preparedOnce(db, DELETE_SQL).run(
                ref.playlistId,
                ref.type,
                ref.xtreamId
            ).changes;
            return gone > 0 ? 'applied' : 'unchanged';
        }
        const asked = heardAsked(item.value);
        if (asked === null) return 'failed';
        // C347 b: an account deleted with a provider: its titles follow its
        // link to an account of that provider; else they wait, as before.
        if (!accountHere(db, ref.playlistId))
            return takeHeardThroughLink(db, ref.playlistId, {
                type: ref.type,
                xtreamId: ref.xtreamId,
                ...asked,
            });
        const here = heardHere(db, ref);
        if (here !== null && staysHere(here, asked)) return 'unchanged';
        preparedOnce(db, WRITE_SQL).run(
            ref.playlistId,
            ref.type,
            ref.xtreamId,
            asked.f,
            asked.v,
            asked.n,
            asked.t
        );
        return 'applied';
    },
    // The row of each account's titles shown, made again from the table in
    // the read-back's transaction, as after a listening batch: the filter
    // reads it at each start (and the worker at once, DB_RELOAD_HEARD_FRENCH).
    // A title taken through a link (an account not here) lists its accounts
    // in `heard_french_taken`: their rows are made after the read-back.
    afterApply(db, keys) {
        const accounts = new Set<string>();
        for (const key of keys) {
            const ref = heardRef(key);
            if (ref !== null) accounts.add(ref.playlistId);
        }
        accounts.forEach((playlistId) => {
            if (accountHere(db, playlistId))
                refreshShownHeardFrench(db, playlistId);
        });
    },
};
