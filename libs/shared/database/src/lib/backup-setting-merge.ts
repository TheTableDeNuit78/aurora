import type Database from 'better-sqlite3';
import {
    AURORA_HOME_HIDDEN_CAP,
    AURORA_OWN_LIST_NAMES,
    auroraHomeHiddenAdd,
    auroraHomeHiddenMarksOf,
    auroraTitleListsHoldMore,
    auroraTitleListsText,
    mergeAuroraOwnList,
    mergeAuroraTitleLists,
    parseAuroraHomeHiddenStore,
    parseAuroraTitleLists,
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
 *
 * Idea 122 (22 Dec 2026): his own lists of films and series merge the same
 * way, the latest gesture on each title winning (`aurora-title-lists.ts`).
 *
 * DEFAUT-TELEPHONE-CHAINE-MASQUEE-AU-PC-RESTE-F1 (29 Dec 2026): so do the
 * titles hidden by hand, the version chosen for a channel and the searches he
 * waits for (`aurora-own-lists.ts`).
 */
interface ListMerge {
    /** The page's text to keep; null: this PC's says it all already. */
    readonly text: string | null;
    /** This PC holds what the read-back lacks. */
    readonly more: boolean;
}

type Merge = (mine: string, theirs: string) => ListMerge;

const MERGES: ReadonlyMap<string, Merge> = new Map<string, Merge>([
    ['lists.homeHidden', mergeHomeHidden],
    ['lists.titleLists', mergeTitleLists],
    ...AURORA_OWN_LIST_NAMES.map((name): [string, Merge] => [
        `lists.${name}`,
        (mine, theirs) => mergeAuroraOwnList(name, mine, theirs),
    ]),
]);

export interface BackupSettingMerge {
    readonly outcome: 'applied' | 'unchanged' | 'failed';
    /** This PC holds a mark the read-back lacks: its list leaves again. */
    readonly resend: boolean;
}

/** The page's text an `app_state` value holds (its JSON), a list, or null. */
function storedList(json: unknown): string | null {
    if (typeof json !== 'string') return null;
    try {
        const text: unknown = JSON.parse(json);
        if (typeof text !== 'string') return null;
        return Array.isArray(JSON.parse(text)) ? text : null;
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
            if (!((theirs[account]?.[title] ?? 0) >= titles[title]))
                return true;
        }
    }
    return false;
}

function mergeHomeHidden(mine: string, theirs: string): ListMerge {
    const their = auroraHomeHiddenMarksOf(parseAuroraHomeHiddenStore(theirs));
    const { store, added } = auroraHomeHiddenAdd(
        parseAuroraHomeHiddenStore(mine),
        their,
        AURORA_HOME_HIDDEN_CAP
    );
    return {
        text: added > 0 ? JSON.stringify(store) : null,
        more:
            store.length < AURORA_HOME_HIDDEN_CAP &&
            holdsMore(auroraHomeHiddenMarksOf(store), their),
    };
}

function mergeTitleLists(mine: string, theirs: string): ListMerge {
    const own = parseAuroraTitleLists(mine);
    const their = parseAuroraTitleLists(theirs);
    const text = auroraTitleListsText(mergeAuroraTitleLists(own, their));
    return {
        text: text === auroraTitleListsText(own) ? null : text,
        more: auroraTitleListsHoldMore(own, their),
    };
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
    const merge = MERGES.get(item.key);
    if (merge === undefined || item.deleted === true) return null;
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
    const { text, more } = merge(local, remote);
    if (text !== null) {
        sqliteDb
            .prepare(
                `UPDATE app_state SET value = ?, updated_at = datetime('now') WHERE key = ?`
            )
            .run(JSON.stringify(text), key);
    }
    return { outcome: text === null ? 'unchanged' : 'applied', resend: more };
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
