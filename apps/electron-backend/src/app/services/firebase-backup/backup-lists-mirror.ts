/**
 * 3R-FIREBASE-TOUT-PETIT: the titles taken off the window's Home page, kept in
 * the base (`backup-lists.ts` of the database lib) where the backup's outbox
 * marks them — whether a backup is configured or not, so one connected later
 * finds them there. Never throws: a list not kept never stops the window.
 */
import {
    forgetRetiredBackupLists,
    keepBackupLists,
    readBackupLists,
    type BackupLists,
} from '@iptvnator/shared/database';
import {
    sqliteOfDrizzle,
    type BackupSettingsMirrorDeps,
} from './backup-settings-mirror';

/** The window's lists, kept for the backup; the rows changed. */
export async function keepListsForBackup(
    deps: BackupSettingsMirrorDeps,
    lists: unknown
): Promise<number> {
    try {
        const sqlite = sqliteOfDrizzle(await deps.database());
        if (sqlite === null) return 0;
        return keepBackupLists(sqlite, lists);
    } catch (error) {
        deps.log('the lists were not kept for the backup', error);
        return 0;
    }
}

/**
 * The lists kept in the base, for a window that has none of its own (a new
 * PC); `{}` when there are none or the base cannot be read. Never throws.
 * Asked at each launch and after each read-back of the backup: what an Aurora
 * of before kept there leaves then.
 */
export async function readKeptLists(
    deps: BackupSettingsMirrorDeps
): Promise<BackupLists> {
    try {
        const sqlite = sqliteOfDrizzle(await deps.database());
        if (sqlite === null) return {};
        const lists = readBackupLists(sqlite);
        try {
            forgetRetiredBackupLists(sqlite);
        } catch (error) {
            deps.log('the retired lists were not forgotten', error);
        }
        return lists;
    } catch (error) {
        deps.log('the kept lists could not be read', error);
        return {};
    }
}
