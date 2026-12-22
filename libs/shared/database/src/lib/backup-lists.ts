import type Database from 'better-sqlite3';
import { BACKUP_SETTING_PREFIX } from './backup-settings';

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:25: « tout les trucs qui
 * prend tres peu part dans firebase a part telechargement »): the window's ⚠
 * titles and the titles taken off its Home page live in its `localStorage`,
 * out of the base's reach. The window hands them here; each list is kept as
 * one `app_state` row under `BACKUP_SETTING_PREFIX`, where the backup's outbox
 * marks it — written only when its text changed, so nothing is sent again for
 * a list that did not move.
 */
export const BACKUP_LISTS_SCOPE = 'lists.';
/** Every `aurora-muted-titles-…` key of the window → its text. */
export const BACKUP_MUTED_LIST_KEY = `${BACKUP_SETTING_PREFIX}${BACKUP_LISTS_SCOPE}muted`;
/** The text of the Home page's key (`aurora:dashboard-hidden-from-home`). */
export const BACKUP_HOME_HIDDEN_LIST_KEY = `${BACKUP_SETTING_PREFIX}${BACKUP_LISTS_SCOPE}homeHidden`;
/** The checker's keys (`AURORA_MUTED_PREFIX`; the spec proves them equal). */
export const BACKUP_MUTED_KEY_PREFIX = 'aurora-muted-titles-';

/** What the window gives and reads back; a list it does not have is absent. */
export interface BackupLists {
    muted?: Record<string, string>;
    homeHidden?: string;
}

const UPSERT_SQL =
    `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, datetime('now')) ` +
    `ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at ` +
    `WHERE app_state.value IS NOT excluded.value`;

/**
 * The checker's keys and their texts, the keys in order (the same text
 * whatever order a window lists them in); null when there are none.
 */
function mutedLists(value: unknown): Record<string, string> | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return null;
    }
    const kept: Record<string, string> = {};
    let any = false;
    for (const key of Object.keys(value).sort()) {
        const text = (value as Record<string, unknown>)[key];
        if (!key.startsWith(BACKUP_MUTED_KEY_PREFIX)) continue;
        if (typeof text !== 'string') continue;
        kept[key] = text;
        any = true;
    }
    return any ? kept : null;
}

/**
 * The window's lists, kept: each present list rewritten only when its text
 * changed, one absent neither written nor removed — one transaction. The
 * number of rows changed.
 */
export function keepBackupLists(
    sqliteDb: Database.Database,
    lists: unknown
): number {
    if (typeof lists !== 'object' || lists === null) return 0;
    const { muted, homeHidden } = lists as BackupLists;
    const rows: [string, string][] = [];
    const kept = mutedLists(muted);
    if (kept !== null) rows.push([BACKUP_MUTED_LIST_KEY, JSON.stringify(kept)]);
    if (typeof homeHidden === 'string') {
        rows.push([BACKUP_HOME_HIDDEN_LIST_KEY, JSON.stringify(homeHidden)]);
    }
    if (rows.length === 0) return 0;
    const upsert = sqliteDb.prepare(UPSERT_SQL);
    return sqliteDb.transaction(() => {
        let changed = 0;
        for (const [key, value] of rows) {
            changed += upsert.run(key, value).changes;
        }
        return changed;
    })();
}

/** The kept lists (read back on a new PC); a row it cannot read is left out. */
export function readBackupLists(sqliteDb: Database.Database): BackupLists {
    const lists: BackupLists = {};
    const rows = sqliteDb
        .prepare('SELECT key, value FROM app_state WHERE key IN (?, ?)')
        .all(BACKUP_MUTED_LIST_KEY, BACKUP_HOME_HIDDEN_LIST_KEY) as {
        key: string;
        value: string;
    }[];
    for (const row of rows) {
        let parsed: unknown;
        try {
            parsed = JSON.parse(row.value);
        } catch {
            continue; // A row this version cannot read stays, unused.
        }
        if (row.key === BACKUP_HOME_HIDDEN_LIST_KEY) {
            if (typeof parsed === 'string') lists.homeHidden = parsed;
            continue;
        }
        const muted = mutedLists(parsed);
        if (muted !== null) lists.muted = muted;
    }
    return lists;
}
