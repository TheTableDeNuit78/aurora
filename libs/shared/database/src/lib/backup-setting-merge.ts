import type Database from 'better-sqlite3';
import {
    AURORA_HOME_HIDDEN_CAP,
    auroraHomeHiddenAdd,
    auroraHomeHiddenMarksOf,
    parseAuroraHomeHiddenStore,
    type AuroraHomeHiddenMarks,
} from '@iptvnator/shared/interfaces/aurora-sync';
import type { BackupModuleItem } from './backup-kind';
import { BACKUP_NOW_MS_SQL } from './backup-kind';
import { BACKUP_OUTBOX_TABLE } from './backup-outbox';
import { BACKUP_SETTING_PREFIX } from './backup-settings';

/**
 * 3R-FIREBASE-VIDER-ACCUEIL-F5 (Hugo, 8 Dec 2026: « sur accueil j'aivide sur
 * l'un mais sur l'autre j'ai encore un film l'epreuve du feu faudrait faire
 * gaffe si ca prend bientout les films , serie direct ect dans accueil quand
 * je vide »): the titles taken off the Home page are one list per PC, and the
 * backup holds the list of the PC that sent last. A PC with a list of its own
 * kept it whole (T3), so « Vider » on one PC never reached the other.
 *
 * Now the list read back merges into this PC's own: each shared mark
 * (`aurora-home-hidden-sync.ts`) the other PC holds newer comes in — the
 * newest view wins, as between the PC and the phone —, and the marks of this
 * device alone stay. When this PC holds a mark the read-back lacks, its list
 * leaves again, so both PCs end with both; never at the cap, where each side
 * drops its own oldest marks and the two could send for ever.
 */
export const BACKUP_MERGED_SETTINGS: readonly string[] = ['lists.homeHidden'];

export interface BackupSettingMerge {
    readonly outcome: 'applied' | 'unchanged' | 'failed';
    /** This PC holds a mark the read-back lacks: its list leaves again. */
    readonly resend: boolean;
}

/** The list an `app_state` value holds (the JSON of the page's text), or null. */
function storedList(json: unknown): string[] | null {
    if (typeof json !== 'string') return null;
    try {
        const text: unknown = JSON.parse(json);
        if (typeof text !== 'string') return null;
        const list: unknown = JSON.parse(text);
        return Array.isArray(list) ? parseAuroraHomeHiddenStore(text) : null;
    } catch {
        return null;
    }
}

/** Whether `mine` holds a shared mark newer than the one `theirs` holds. */
function holdsMore(
    mine: AuroraHomeHiddenMarks,
    theirs: AuroraHomeHiddenMarks
): boolean {
    for (const account of Object.keys(mine)) {
        const titles = mine[account];
        for (const title of Object.keys(titles)) {
            if (!((theirs[account]?.[title] ?? 0) >= titles[title])) return true;
        }
    }
    return false;
}

/**
 * A merged setting read back on a PC that has a list of its own. Null when
 * the name is not merged, when this PC has no list (a new PC takes the
 * read-back whole, as any setting), when its own cannot be read, or for a
 * deleted trace: the rules of any setting decide (T3: it keeps its own).
 */
export function mergeBackupSetting(
    sqliteDb: Database.Database,
    item: BackupModuleItem
): BackupSettingMerge | null {
    if (BACKUP_MERGED_SETTINGS.indexOf(item.key) < 0) return null;
    if (item.deleted === true) return null;
    const key = BACKUP_SETTING_PREFIX + item.key;
    const row = sqliteDb
        .prepare('SELECT value FROM app_state WHERE key = ?')
        .get(key) as { value: unknown } | undefined;
    if (row === undefined) return null;
    const local = storedList(row.value);
    if (local === null) return null;
    const remote = storedList(
        item.value === undefined || item.value === null
            ? undefined
            : item.value['json']
    );
    if (remote === null) return { outcome: 'failed', resend: false };
    const theirs = auroraHomeHiddenMarksOf(remote);
    const { store, added } = auroraHomeHiddenAdd(
        local,
        theirs,
        AURORA_HOME_HIDDEN_CAP
    );
    if (added > 0) {
        sqliteDb
            .prepare(
                `UPDATE app_state SET value = ?, updated_at = datetime('now') WHERE key = ?`
            )
            .run(JSON.stringify(JSON.stringify(store)), key);
    }
    const resend =
        store.length < AURORA_HOME_HIDDEN_CAP &&
        holdsMore(auroraHomeHiddenMarksOf(store), theirs);
    return { outcome: added > 0 ? 'applied' : 'unchanged', resend };
}

/**
 * Marks again, after a read-back took its own marks back, the settings whose
 * merged list must leave again (dated now: newer than what was read back).
 */
export function markBackupSettingsAgain(
    sqliteDb: Database.Database,
    names: readonly string[]
): void {
    for (const name of names) {
        sqliteDb
            .prepare(
                `DELETE FROM ${BACKUP_OUTBOX_TABLE} WHERE kind = 'setting' AND item_key = ?`
            )
            .run(name);
        sqliteDb
            .prepare(
                `INSERT INTO ${BACKUP_OUTBOX_TABLE} (kind, item_key, op, changed_at) VALUES ('setting', ?, 'put', ${BACKUP_NOW_MS_SQL})`
            )
            .run(name);
    }
}
