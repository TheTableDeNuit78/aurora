import type Database from 'better-sqlite3';
import { BACKUP_SETTING_PREFIX } from './backup-settings';

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:25: « tout les trucs qui
 * prend tres peu part dans firebase a part telechargement »): the titles taken
 * off the window's Home page live in its `localStorage`, out of the base's
 * reach. The window hands them here; the list is kept as one `app_state` row
 * under `BACKUP_SETTING_PREFIX`, where the backup's outbox marks it — written
 * only when its text changed, so nothing is sent again for a list that did not
 * move.
 */
export const BACKUP_LISTS_SCOPE = 'lists.';
/** The text of the Home page's key (`aurora:dashboard-hidden-from-home`). */
export const BACKUP_HOME_HIDDEN_LIST_KEY = `${BACKUP_SETTING_PREFIX}${BACKUP_LISTS_SCOPE}homeHidden`;
/**
 * The ⚠ titles of an Aurora of before: they left the app with
 * 3R-ENLEVER-NE-REPONDENT-PAS-F4 (Hugo, 18 Dec 2026 at 23:29).
 */
export const RETIRED_MUTED_LIST_KEY = `${BACKUP_SETTING_PREFIX}${BACKUP_LISTS_SCOPE}muted`;

/** What the window gives and reads back; a list it does not have is absent. */
export interface BackupLists {
    homeHidden?: string;
}

const UPSERT_SQL =
    `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, datetime('now')) ` +
    `ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at ` +
    `WHERE app_state.value IS NOT excluded.value`;

/**
 * The window's list, kept: rewritten only when its text changed; one absent is
 * neither written nor removed. The number of rows changed.
 */
export function keepBackupLists(
    sqliteDb: Database.Database,
    lists: unknown
): number {
    if (typeof lists !== 'object' || lists === null) return 0;
    const { homeHidden } = lists as BackupLists;
    if (typeof homeHidden !== 'string') return 0;
    return sqliteDb
        .prepare(UPSERT_SQL)
        .run(BACKUP_HOME_HIDDEN_LIST_KEY, JSON.stringify(homeHidden)).changes;
}

/** The kept list (read back on a new PC); a row it cannot read is left out. */
export function readBackupLists(sqliteDb: Database.Database): BackupLists {
    const row = sqliteDb
        .prepare('SELECT value FROM app_state WHERE key = ?')
        .get(BACKUP_HOME_HIDDEN_LIST_KEY) as { value: string } | undefined;
    if (row === undefined) return {};
    try {
        const homeHidden: unknown = JSON.parse(row.value);
        return typeof homeHidden === 'string' ? { homeHidden } : {};
    } catch {
        return {}; // A row this version cannot read stays, unused.
    }
}

/**
 * Deletes the ⚠ titles' row of an Aurora of before. The backup's outbox marks
 * it, so Firebase forgets it too. True when there was one.
 */
export function forgetRetiredBackupLists(sqliteDb: Database.Database): boolean {
    return (
        sqliteDb
            .prepare('DELETE FROM app_state WHERE key = ?')
            .run(RETIRED_MUTED_LIST_KEY).changes > 0
    );
}
