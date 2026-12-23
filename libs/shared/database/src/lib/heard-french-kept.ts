import type Database from 'better-sqlite3';
import {
    HEARD_FRENCH_COPIES_PREFIX,
    HEARD_FRENCH_PREFIX,
} from '@iptvnator/shared/interfaces';
import {
    HEARD_FRENCH_TABLE,
    refreshShownHeardFrench,
} from './heard-french-store';

/**
 * C335 c (Hugo, 3 Dec 2026 at 23:51: « Le but c'est que même si je supprime
 * et que c'est le même fournisseur, il reprend les titres déjà lus »): the
 * titles the French-sound listening read follow the provider, not the
 * account's id. Before, an account deleted took them with it (the cascade of
 * `heard_french`), and one added again started from nothing: the listening
 * read every sheet again — 40,396 for his account « s ».
 *
 * An account deleted now leaves them here, under its provider: its server
 * (lower case, without `http://` or the last `/`) and its user name, as
 * `playlists` already keeps both on this PC. An account of the same provider
 * added later — or edited to it — takes them back at once; the newest reading
 * of a title wins, as in `backup-kind-heard.ts`. The listening then skips them,
 * and the backup sends them under the new account (`heard_ins`). This table
 * is never sent anywhere.
 *
 * Both moves are SQLite triggers: every way an account goes (one, all, a
 * restore) or comes (created, imported, restored, edited) is covered. The row
 * of the titles shown (`refreshShownHeardFrench`) is JavaScript: the trigger
 * lists the account in `heard_french_taken`, and
 * `refreshTakenBackHeardFrench` makes its row again — after each account
 * write in the worker, and at each start.
 */
export const HEARD_FRENCH_KEPT_TABLE = 'heard_french_kept';
export const HEARD_FRENCH_TAKEN_TABLE = 'heard_french_taken';

/**
 * C347 b: the same, through Firebase. An account deleted with a provider
 * leaves a link here — its id, its provider — sent sealed at a hashed place
 * by its id (`backup-kind-heard-link.ts`): never the provider in a place.
 * Another PC that reads it back makes the titles Firebase keeps under that
 * account follow the provider (`takeHeardThroughLink`). In
 * `createTableStatements`, so the backup's triggers on it never miss it.
 */
export const HEARD_FRENCH_LINK_TABLE = 'heard_french_link';
export const HEARD_FRENCH_LINK_TABLE_SQL = `CREATE TABLE IF NOT EXISTS ${HEARD_FRENCH_LINK_TABLE} (
      account_id TEXT PRIMARY KEY,
      provider TEXT NOT NULL
  )`;

type Sqlite = Pick<Database.Database, 'prepare' | 'transaction'>;

/** The provider of an account row: `http://Mon.Fournisseur.example/` = `https://mon.fournisseur.example`. */
export const heardProviderSql = (row: string): string =>
    `rtrim(replace(replace(lower(trim(coalesce(${row}.serverUrl, ''))), 'https://', ''), 'http://', ''), '/') || char(31) || trim(coalesce(${row}.username, ''))`;

/** Only an account with a server and a user name has a provider. */
const hasProviderSql = (row: string): string =>
    `trim(coalesce(${row}.serverUrl, '')) <> '' AND trim(coalesce(${row}.username, '')) <> ''`;

const COLUMNS = 'type, xtream_id, f, v, n, t';
const NEWEST = 'f = excluded.f, v = excluded.v, n = excluded.n, t = excluded.t';

/** An account of a kept provider takes its titles back, then they leave the kept table. */
const takeBackSql = (): string =>
    `INSERT INTO ${HEARD_FRENCH_TABLE} (playlist_id, ${COLUMNS}) ` +
    `SELECT NEW.id, ${COLUMNS} FROM ${HEARD_FRENCH_KEPT_TABLE} WHERE provider = ${heardProviderSql('NEW')} ` +
    `ON CONFLICT (playlist_id, type, xtream_id) DO UPDATE SET ${NEWEST} WHERE excluded.t > ${HEARD_FRENCH_TABLE}.t; ` +
    `DELETE FROM ${HEARD_FRENCH_KEPT_TABLE} WHERE provider = ${heardProviderSql('NEW')}; ` +
    `INSERT OR IGNORE INTO ${HEARD_FRENCH_TAKEN_TABLE} (playlist_id) VALUES (NEW.id);`;

const keptExistsSql = (): string =>
    `${hasProviderSql('NEW')} AND EXISTS (SELECT 1 FROM ${HEARD_FRENCH_KEPT_TABLE} WHERE provider = ${heardProviderSql('NEW')})`;

export const HEARD_FRENCH_KEPT_STATEMENTS: readonly string[] = [
    `CREATE TABLE IF NOT EXISTS ${HEARD_FRENCH_KEPT_TABLE} (
      provider TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('movie', 'series')),
      xtream_id INTEGER NOT NULL,
      f INTEGER NOT NULL DEFAULT 0,
      v TEXT NOT NULL CHECK (v IN ('french', 'other', 'unknown')),
      n TEXT NOT NULL,
      t INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (provider, type, xtream_id)
  )`,
    `CREATE TABLE IF NOT EXISTS ${HEARD_FRENCH_TAKEN_TABLE} (playlist_id TEXT PRIMARY KEY)`,
    // Before the delete: the cascade has not taken the titles yet.
    `CREATE TRIGGER IF NOT EXISTS heard_french_keep BEFORE DELETE ON playlists WHEN ${hasProviderSql('OLD')} BEGIN ` +
        `INSERT INTO ${HEARD_FRENCH_KEPT_TABLE} (provider, ${COLUMNS}) ` +
        `SELECT ${heardProviderSql('OLD')}, ${COLUMNS} FROM ${HEARD_FRENCH_TABLE} WHERE playlist_id = OLD.id ` +
        `ON CONFLICT (provider, type, xtream_id) DO UPDATE SET ${NEWEST} WHERE excluded.t >= ${HEARD_FRENCH_KEPT_TABLE}.t; ` +
        `DELETE FROM ${HEARD_FRENCH_TAKEN_TABLE} WHERE playlist_id = OLD.id; END`,
    `CREATE TRIGGER IF NOT EXISTS heard_french_take_ins AFTER INSERT ON playlists WHEN ${keptExistsSql()} BEGIN ${takeBackSql()} END`,
    `CREATE TRIGGER IF NOT EXISTS heard_french_take_upd AFTER UPDATE OF serverUrl, username ON playlists WHEN ${keptExistsSql()} BEGIN ${takeBackSql()} END`,
    // 3R-HEARD-FRENCH-COMPTE-SUPPRIME: its row of the titles shown goes with
    // it, with a provider or not — its titles are kept above, and the account
    // that takes them back gets its own row, made from them.
    `CREATE TRIGGER IF NOT EXISTS heard_french_shown_drop AFTER DELETE ON playlists BEGIN ` +
        `DELETE FROM app_state WHERE key = '${HEARD_FRENCH_PREFIX}' || OLD.id; END`,
    // The French copies of its titles heard go the same way.
    `CREATE TRIGGER IF NOT EXISTS heard_french_copies_drop AFTER DELETE ON playlists BEGIN ` +
        `DELETE FROM app_state WHERE key = '${HEARD_FRENCH_COPIES_PREFIX}' || OLD.id; END`,
    // C347 b: its link, for another PC. One per account id: deleted again
    // (a restore with the same id), it changes only if its provider did.
    HEARD_FRENCH_LINK_TABLE_SQL,
    `CREATE TRIGGER IF NOT EXISTS heard_french_link_post BEFORE DELETE ON playlists WHEN ${hasProviderSql('OLD')} BEGIN ` +
        `INSERT INTO ${HEARD_FRENCH_LINK_TABLE} (account_id, provider) VALUES (OLD.id, ${heardProviderSql('OLD')}) ` +
        `ON CONFLICT (account_id) DO UPDATE SET provider = excluded.provider WHERE ${HEARD_FRENCH_LINK_TABLE}.provider IS NOT excluded.provider; END`,
];

/** The kept table and its triggers (`ensureHeardFrenchTable`, in its transaction). */
export function ensureHeardFrenchKept(
    db: Pick<Database.Database, 'prepare'>
): void {
    for (const statement of HEARD_FRENCH_KEPT_STATEMENTS)
        db.prepare(statement).run();
}

/**
 * Each account that took titles back: its row of the titles shown made again.
 * The rows that changed, `[app-state key, value]`, for the worker's filter
 * (`noteHeardFrenchWrite`); nothing to do costs one read.
 */
export function refreshTakenBackHeardFrench(
    db: Sqlite
): (readonly [string, string])[] {
    const taken = db
        .prepare(`SELECT playlist_id AS id FROM ${HEARD_FRENCH_TAKEN_TABLE}`)
        .all() as { id: string }[];
    if (taken.length === 0) return [];
    return db.transaction(() => {
        const changed: (readonly [string, string])[] = [];
        const done = db.prepare(
            `DELETE FROM ${HEARD_FRENCH_TAKEN_TABLE} WHERE playlist_id = ?`
        );
        for (const { id } of taken) {
            const value = refreshShownHeardFrench(db, id);
            if (value !== null)
                changed.push([`${HEARD_FRENCH_PREFIX}${id}`, value]);
            done.run(id);
        }
        return changed;
    })();
}

/** A title Firebase keeps under an account this PC does not have. */
export interface HeardTitleBack {
    readonly type: string;
    readonly xtreamId: number;
    readonly f: number;
    readonly v: string;
    readonly n: string;
    readonly t: number;
}

/** The newest reading wins, as in `backup-kind-heard.ts`: an older one, or the same, writes nothing. */
const newerSql = (table: string): string =>
    `DO UPDATE SET ${NEWEST} WHERE excluded.t >= ${table}.t AND (` +
    ['f', 'v', 'n', 't']
        .map((column) => `${table}.${column} IS NOT excluded.${column}`)
        .join(' OR ') +
    ')';

const LINK_SQL = `SELECT provider FROM ${HEARD_FRENCH_LINK_TABLE} WHERE account_id = ?`;
const ACCOUNTS_SQL = `SELECT id FROM playlists p WHERE ${hasProviderSql('p')} AND ${heardProviderSql('p')} = ?`;
const TO_ACCOUNT_SQL =
    `INSERT INTO ${HEARD_FRENCH_TABLE} (playlist_id, ${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?) ` +
    `ON CONFLICT (playlist_id, type, xtream_id) ${newerSql(HEARD_FRENCH_TABLE)}`;
const TO_KEPT_SQL =
    `INSERT INTO ${HEARD_FRENCH_KEPT_TABLE} (provider, ${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?) ` +
    `ON CONFLICT (provider, type, xtream_id) ${newerSql(HEARD_FRENCH_KEPT_TABLE)}`;
const TAKEN_SQL = `INSERT OR IGNORE INTO ${HEARD_FRENCH_TAKEN_TABLE} (playlist_id) VALUES (?)`;

/** Each base's statements, prepared once: a read-back brings 40,000 titles. */
const prepared = new WeakMap<object, Map<string, Database.Statement>>();

function statement(
    db: Pick<Database.Database, 'prepare'>,
    sql: string
): Database.Statement {
    let mine = prepared.get(db);
    if (mine === undefined) {
        mine = new Map<string, Database.Statement>();
        prepared.set(db, mine);
    }
    let found = mine.get(sql);
    if (found === undefined) {
        found = db.prepare(sql);
        mine.set(sql, found);
    }
    return found;
}

/**
 * C347 b: a title read back under an account this PC does not have. Its link
 * known (the account was deleted, on any PC): each account of its provider
 * takes it — the newest reading wins — and its row of the titles shown is
 * made again after the read-back (`heard_french_taken`); no account of that
 * provider: it waits here, under the provider, for the one added later (the
 * triggers above). No link: `waiting`, as before.
 */
export function takeHeardThroughLink(
    db: Pick<Database.Database, 'prepare'>,
    accountId: string,
    title: HeardTitleBack
): 'applied' | 'unchanged' | 'waiting' {
    const link = statement(db, LINK_SQL).get(accountId) as
        { provider: string } | undefined;
    if (link === undefined) return 'waiting';
    const values = [
        title.type,
        title.xtreamId,
        title.f,
        title.v,
        title.n,
        title.t,
    ];
    const accounts = statement(db, ACCOUNTS_SQL).all(link.provider) as {
        id: string;
    }[];
    if (accounts.length === 0) {
        const kept = statement(db, TO_KEPT_SQL).run(link.provider, ...values);
        return kept.changes > 0 ? 'applied' : 'unchanged';
    }
    let wrote = false;
    for (const { id } of accounts) {
        if (statement(db, TO_ACCOUNT_SQL).run(id, ...values).changes === 0)
            continue;
        statement(db, TAKEN_SQL).run(id);
        wrote = true;
    }
    return wrote ? 'applied' : 'unchanged';
}
