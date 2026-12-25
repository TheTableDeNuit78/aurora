import type Database from 'better-sqlite3';
import {
    HEARD_FRENCH_COPIES_PREFIX,
    HEARD_FRENCH_PREFIX,
    heardAsFrench,
    parseHeardFrench,
    type HeardFrenchCopies,
    type HeardFrenchEntry,
} from '@iptvnator/shared/interfaces';

/**
 * The titles the French-sound listening read (C142 a), one row each
 * (3R-ECOUTE-TOUT, C290 b: « on lit tout films et serie »; C289 a: « garde
 * tout » in Firebase). They were one app-state row per account, written whole
 * every 25 titles: 1.4 MB for Hugo's 14,271, 11.3 MB once every hidden title
 * is read (measured 3 Dec 2026, `mesure-t2-tout.cjs`).
 *
 * The app-state row `aurora:heard-french:<account>` stays, with only the
 * titles shown (`heardAsFrench`, 212 of his 14,271): the worker's filter and
 * the screens read it as before. It is made again from this table after each
 * write, and written only when it changes.
 */
export const HEARD_FRENCH_TABLE = 'heard_french';

export const HEARD_FRENCH_TABLE_SQL = `CREATE TABLE IF NOT EXISTS ${HEARD_FRENCH_TABLE} (
      playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK (type IN ('movie', 'series')),
      xtream_id INTEGER NOT NULL,
      f INTEGER NOT NULL DEFAULT 0,
      v TEXT NOT NULL CHECK (v IN ('french', 'other', 'unknown')),
      n TEXT NOT NULL,
      t INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (playlist_id, type, xtream_id)
  )`;

type Sqlite = Pick<Database.Database, 'prepare' | 'transaction'>;

interface HeardRow {
    readonly type: string;
    readonly xtream_id: number;
    readonly f: number;
    readonly v: string;
    readonly n: string;
    readonly t: number;
}

const COLUMNS = 'type, xtream_id, f, v, n, t';

/** The table's CHECK: one other word would undo the whole batch. */
const VERDICTS: readonly string[] = ['french', 'other', 'unknown'];

/**
 * Only what differs is written: the same verdict saved again moves nothing
 * (no backup mark, `backup-kind-heard.ts`).
 */
const UPSERT =
    `INSERT INTO ${HEARD_FRENCH_TABLE} (playlist_id, ${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?) ` +
    'ON CONFLICT(playlist_id, type, xtream_id) DO UPDATE SET f = excluded.f, v = excluded.v, n = excluded.n, t = excluded.t ' +
    'WHERE f IS NOT excluded.f OR v IS NOT excluded.v OR n IS NOT excluded.n OR t IS NOT excluded.t';

/** `movie:<id>` / `series:<id>` → its type and id; `null` when unreadable. */
export function heardFrenchRef(
    key: string
): { type: 'movie' | 'series'; xtreamId: number } | null {
    const match = /^(movie|series):(\d{1,15})$/.exec(key);
    if (match === null) return null;
    return { type: match[1] as 'movie' | 'series', xtreamId: Number(match[2]) };
}

function entryOf(row: HeardRow): [string, HeardFrenchEntry] {
    return [
        `${row.type}:${row.xtream_id}`,
        {
            f: row.f !== 0,
            v: row.v as HeardFrenchEntry['v'],
            n: row.n,
            t: Number(row.t) || 0,
        },
    ];
}

/** Every title the listening read for this account. */
export function readHeardFrench(
    db: Pick<Database.Database, 'prepare'>,
    playlistId: string
): Record<string, HeardFrenchEntry> {
    const out: Record<string, HeardFrenchEntry> = {};
    const rows = db
        .prepare(
            `SELECT ${COLUMNS} FROM ${HEARD_FRENCH_TABLE} WHERE playlist_id = ?`
        )
        .all(playlistId) as HeardRow[];
    for (const row of rows) {
        const [key, entry] = entryOf(row);
        out[key] = entry;
    }
    return out;
}

/**
 * The account's titles shown by today's rule, as the app-state row keeps
 * them: one JSON text, its keys in a fixed order, so the same titles always
 * give the same text. `'other'` is never shown (`shownAsFrench`).
 */
export function shownHeardFrenchValue(
    db: Pick<Database.Database, 'prepare'>,
    playlistId: string
): string {
    const rows = db
        .prepare(
            `SELECT ${COLUMNS} FROM ${HEARD_FRENCH_TABLE} WHERE playlist_id = ? AND v <> 'other' ORDER BY type, xtream_id`
        )
        .all(playlistId) as HeardRow[];
    const shown: Record<string, HeardFrenchEntry> = {};
    for (const row of rows) {
        const [key, entry] = entryOf(row);
        if (heardAsFrench(entry)) shown[key] = entry;
    }
    return JSON.stringify(shown);
}

/**
 * The app-state row made again from the table: the new text when it changed
 * (the caller tells the worker's filter, `noteHeardFrenchWrite`), else `null`.
 */
export function refreshShownHeardFrench(
    db: Pick<Database.Database, 'prepare'>,
    playlistId: string
): string | null {
    return writeWhenChanged(
        db,
        `${HEARD_FRENCH_PREFIX}${playlistId}`,
        shownHeardFrenchValue(db, playlistId)
    );
}

/** The row written, its new text; `null` when it holds it already. */
function writeWhenChanged(
    db: Pick<Database.Database, 'prepare'>,
    key: string,
    value: string
): string | null {
    const current = db
        .prepare('SELECT value FROM app_state WHERE key = ?')
        .get(key) as { value: unknown } | undefined;
    if (current !== undefined && current.value === value) return null;
    db.prepare(
        'INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    ).run(key, value, new Date().toISOString());
    return value;
}

/**
 * The French copies of the titles heard (`heardFrenchCopies`), in their own
 * app-state row: the new text when it changed (the caller tells the worker's
 * filter, `noteHeardFrenchCopies`), else `null`. No row for an account
 * without one.
 */
export function writeHeardFrenchCopies(
    db: Pick<Database.Database, 'prepare'>,
    playlistId: string,
    copies: Readonly<Record<string, HeardFrenchCopies>>
): string | null {
    const key = `${HEARD_FRENCH_COPIES_PREFIX}${playlistId}`;
    if (
        Object.keys(copies).length === 0 &&
        db.prepare('SELECT 1 FROM app_state WHERE key = ?').get(key) ===
            undefined
    )
        return null;
    return writeWhenChanged(db, key, JSON.stringify(copies));
}

const accountExists = (
    db: Pick<Database.Database, 'prepare'>,
    playlistId: string
): boolean =>
    db.prepare('SELECT 1 FROM playlists WHERE id = ?').get(playlistId) !==
    undefined;

/**
 * The accounts whose row of the titles shown was made again since this
 * connection opened: today's rule wrote it.
 */
const madeAgain = new WeakMap<object, Set<string>>();

/**
 * The listening's batch (25 titles), then the row of the shown titles, in
 * one transaction. The new text of that row when the titles shown changed,
 * else `null`. An account deleted meanwhile: nothing is written.
 *
 * 5-ECOUTE-LOT-RELIT-TOUT-F3: every title of the account is read again only
 * when one of the batch is shown, or was; else the row holds already.
 */
export function writeHeardFrench(
    db: Sqlite,
    playlistId: string,
    entries: readonly (readonly [string, HeardFrenchEntry])[]
): string | null {
    const made = madeAgain.get(db) ?? new Set<string>();
    let written = false;
    const value = db.transaction((): string | null => {
        if (!accountExists(db, playlistId)) return null;
        written = true;
        const upsert = db.prepare(UPSERT);
        const held = db.prepare(
            `SELECT ${COLUMNS} FROM ${HEARD_FRENCH_TABLE} WHERE playlist_id = ? AND type = ? AND xtream_id = ?`
        );
        const isShown = (row: HeardRow | undefined) =>
            row !== undefined && heardAsFrench(entryOf(row)[1]);
        let shownMoves = !made.has(playlistId);
        for (const [key, entry] of entries) {
            const ref = heardFrenchRef(key);
            if (
                ref === null ||
                typeof entry?.n !== 'string' ||
                !VERDICTS.includes(entry.v)
            ) {
                continue;
            }
            const place = [playlistId, ref.type, ref.xtreamId] as const;
            shownMoves ||=
                heardAsFrench(entry) ||
                isShown(held.get(...place) as HeardRow | undefined);
            upsert.run(
                ...place,
                entry.f === true ? 1 : 0,
                entry.v,
                entry.n,
                Number(entry.t) || 0
            );
        }
        return shownMoves ? refreshShownHeardFrench(db, playlistId) : null;
    })();
    // Once written for good: a batch undone leaves the next one to do it.
    if (written) madeAgain.set(db, made.add(playlistId));
    return value;
}

/**
 * Once, for a base an older app wrote: an account with no row here yet takes
 * every title of its app-state row, then that row keeps the shown ones only.
 * An account no longer on this PC: its row is left as it is. A second start
 * finds the rows and does nothing. Before the backup's outbox: its first
 * marks see these titles (`ensureBackupOutbox`).
 */
export function migrateHeardFrenchRows(db: Sqlite): number {
    const rows = db
        .prepare('SELECT key, value FROM app_state WHERE key LIKE ?')
        .all(`${HEARD_FRENCH_PREFIX}%`) as { key: string; value: unknown }[];
    const hasRows = db.prepare(
        `SELECT 1 FROM ${HEARD_FRENCH_TABLE} WHERE playlist_id = ? LIMIT 1`
    );
    let moved = 0;
    for (const row of rows) {
        const playlistId = row.key.slice(HEARD_FRENCH_PREFIX.length);
        if (playlistId === '' || !accountExists(db, playlistId)) continue;
        if (hasRows.get(playlistId) !== undefined) continue;
        const entries = Object.entries(
            parseHeardFrench(typeof row.value === 'string' ? row.value : null)
        );
        if (entries.length === 0) continue;
        writeHeardFrench(db, playlistId, entries);
        moved += entries.length;
    }
    return moved;
}

/** A row as `shownHeardFrenchValue` writes it: every key readable, every title shown. */
function holdsOnlyShown(raw: unknown): boolean {
    if (typeof raw !== 'string') return false;
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch {
        return false;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
    const entries = Object.values(parseHeardFrench(raw));
    return (
        entries.length === Object.keys(value).length &&
        entries.every((entry) => heardAsFrench(entry))
    );
}

/**
 * 3R-HEARD-FRENCH-COMPTE-SUPPRIME: the row of the titles shown of an account
 * no longer on this PC serves nothing — the worker's filter loaded it at each
 * start for no title, and C335 c takes the titles back from
 * `heard_french_kept`, never from it. It now goes with its account (the
 * trigger `heard_french_shown_drop`, `heard-french-kept.ts`); the ones left
 * before go here, at the start. Only such a copy: an older app's row, every
 * verdict of an account deleted before this table, is left as
 * `migrateHeardFrenchRows` leaves it. How many rows went.
 */
export function dropGoneShownHeardFrench(
    db: Pick<Database.Database, 'prepare'>
): number {
    const rows = db
        .prepare('SELECT key, value FROM app_state WHERE key LIKE ?')
        .all(`${HEARD_FRENCH_PREFIX}%`) as { key: string; value: unknown }[];
    const remove = db.prepare('DELETE FROM app_state WHERE key = ?');
    let dropped = 0;
    for (const row of rows) {
        const playlistId = row.key.slice(HEARD_FRENCH_PREFIX.length);
        if (playlistId === '' || accountExists(db, playlistId)) continue;
        if (!holdsOnlyShown(row.value)) continue;
        remove.run(row.key);
        dropped += 1;
    }
    return dropped;
}

/**
 * The move of the older rows, then the rows of the accounts gone. On every
 * start, a base whose schema is whole included (5-LANCEMENT-SCHEMA-REJOUE-F4):
 * an account may come back under the id of an older row.
 */
export function tidyHeardFrenchRows(db: Sqlite): void {
    db.transaction(() => {
        migrateHeardFrenchRows(db);
        dropGoneShownHeardFrench(db);
    })();
}

/** The table, then its rows tidied; a failure leaves the base as it was. */
export function ensureHeardFrenchTable(db: Sqlite): void {
    db.transaction(() => {
        db.prepare(HEARD_FRENCH_TABLE_SQL).run();
        tidyHeardFrenchRows(db);
    })();
}
