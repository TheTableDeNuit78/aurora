import type Database from 'better-sqlite3';
import type { AuroraBackupLists } from '@iptvnator/shared/interfaces';
import {
    AURORA_OWN_LIST_NAMES,
    auroraTitleListsText,
    mergeAuroraOwnList,
    mergeAuroraTitleLists,
    parseAuroraTitleLists,
} from '@iptvnator/shared/interfaces/aurora-sync';
import { BACKUP_SETTING_PREFIX } from './backup-settings';

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:25: « tout les trucs qui
 * prend tres peu part dans firebase a part telechargement »): the titles taken
 * off the window's Home page live in its `localStorage`, out of the base's
 * reach. The window hands them here; the list is kept as one `app_state` row
 * under `BACKUP_SETTING_PREFIX`, where the backup's outbox marks it — written
 * only when its text changed, so nothing is sent again for a list that did not
 * move.
 *
 * Idea 44 (23 Dec 2026): the versions chosen for a channel are such a row too.
 *
 * 3R-SAUVEGARDE-TITRES-CACHES-RECHERCHES-F1 (22 Dec 2026): the titles hidden
 * one by one and the searches he waits for live there too, and were in no
 * backup: a row each, the same way. The TMDB sheets chosen by hand joined them
 * the same day (3R-SAUVEGARDE-FICHES-CHOISIES-F1).
 *
 * Idea 122 (22 Dec 2026): his own lists of films and series too. Those the
 * window gives merge into the ones kept, never over them: a window that hands
 * its lists before it read another PC's back loses none of them. The titles
 * hidden, the versions chosen and the searches waited for merge the same way
 * since DEFAUT-TELEPHONE-CHAINE-MASQUEE-AU-PC-RESTE-F1 (`aurora-own-lists.ts`).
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
export type BackupLists = AuroraBackupLists;

const listKey = (name: keyof BackupLists): string =>
    `${BACKUP_SETTING_PREFIX}${BACKUP_LISTS_SCOPE}${name}`;
const LIST_NAMES: readonly (keyof BackupLists)[] = [
    'homeHidden',
    'hiddenTitles',
    'liveVersions',
    'waitedSearches',
    'sheetChoices',
    'titleLists',
];

const UPSERT_SQL =
    `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, datetime('now')) ` +
    `ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at ` +
    `WHERE app_state.value IS NOT excluded.value`;

/** One kept list; undefined for none, or a row this version cannot read. */
function readList(
    sqliteDb: Database.Database,
    name: keyof BackupLists
): string | undefined {
    const row = sqliteDb
        .prepare('SELECT value FROM app_state WHERE key = ?')
        .get(listKey(name)) as { value: string } | undefined;
    if (row === undefined) return undefined;
    try {
        const text: unknown = JSON.parse(row.value);
        return typeof text === 'string' ? text : undefined;
    } catch {
        return undefined; // The row stays, unused.
    }
}

/**
 * The window's lists, kept: each rewritten only when its text changed; one
 * absent is neither written nor removed. The number of rows changed.
 */
export function keepBackupLists(
    sqliteDb: Database.Database,
    lists: unknown
): number {
    if (typeof lists !== 'object' || lists === null) return 0;
    let changed = 0;
    for (const name of LIST_NAMES) {
        let text: unknown = (lists as BackupLists)[name];
        if (typeof text !== 'string') continue;
        if (name === 'titleLists') {
            text = auroraTitleListsText(
                mergeAuroraTitleLists(
                    parseAuroraTitleLists(readList(sqliteDb, name)),
                    parseAuroraTitleLists(text as string)
                )
            );
        }
        const own = AURORA_OWN_LIST_NAMES.find((one) => one === name);
        const kept = own && readList(sqliteDb, own);
        if (own && kept !== undefined)
            text = mergeAuroraOwnList(own, kept, text as string).text ?? kept;
        changed += sqliteDb
            .prepare(UPSERT_SQL)
            .run(listKey(name), JSON.stringify(text)).changes;
    }
    return changed;
}

/** The kept lists (read back on a new PC); a row it cannot read is left out. */
export function readBackupLists(sqliteDb: Database.Database): BackupLists {
    const lists: BackupLists = {};
    for (const name of LIST_NAMES) {
        const text = readList(sqliteDb, name);
        if (text !== undefined) lists[name] = text;
    }
    return lists;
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
