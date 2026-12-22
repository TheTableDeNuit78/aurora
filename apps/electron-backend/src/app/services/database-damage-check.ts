import * as fs from 'node:fs';
import { dialog, ipcMain } from 'electron';
import {
    getDatabasePath,
    isDatabaseMarkedForCheck,
    markDatabaseForCheck,
    setDatabaseCheckBeforeOpen,
    type DatabaseCheckOutcome,
} from '@iptvnator/shared/database';
import { DATABASE_CHECK_RUNNING } from '@iptvnator/shared/interfaces/ipc-commands';
import type { DbCheckOperation } from '../workers/database-worker.types';
import { DatabaseWorkerClient } from './database-worker-client';
import { nativeStrings, type NativeStrings } from './native-strings';

/**
 * 4-24 c (idea 32, Hugo, 9 Dec 2026 at 20:32: « 32 oui » — « une base abîmée
 * est rebâtie table par table »): the main process's side of the check.
 *
 * Each check runs in a database worker of its own, gone once it answers: off
 * the main process (the window stays alive through 3 s of `quick_check` on a
 * 938 MB base, and the rows of a rebuild), and off the app's worker (its
 * queue of reads never waits behind it). Same bundle, already packaged: no
 * new worker file.
 */
async function askAWorkerOfItsOwn<T>(operation: DbCheckOperation): Promise<T> {
    const client = new DatabaseWorkerClient();
    try {
        return await client.request<T>(operation, null);
    } finally {
        await client.shutdown();
    }
}

let outcome: DatabaseCheckOutcome | null = null;
let running = false;

/**
 * Before any handler can open the base (with the question of 4-24 b): a
 * marked base is checked, and rebuilt if it must, before `initDatabase`
 * opens it — every database call waits. An unmarked base costs one `stat`.
 *
 * 4-24C-MESURE-RECONSTRUCTION-F4: the startup screen, up meanwhile, asks
 * whether that is what it waits for, and says so (`AppStartupStatusComponent`).
 * The answer reads no base: it comes while every other call waits.
 */
export function installDatabaseCheckBeforeOpen(): void {
    ipcMain.handle(DATABASE_CHECK_RUNNING, () => running);
    setDatabaseCheckBeforeOpen(async (filePath) => {
        if (!isDatabaseMarkedForCheck(filePath)) return;
        running = true;
        try {
            outcome = await askAWorkerOfItsOwn<DatabaseCheckOutcome>(
                'DB_CHECK_MARKED_DATABASE'
            );
        } catch (error) {
            // No worker: the base opens as it is, its mark kept for the next
            // start (4-24 a still sets an unreadable base aside).
            console.error('[DB] The marked base was not checked:', error);
        } finally {
            running = false;
        }
    });
}

/** His tables, as the box names them (never a count: CLAUDE.md, « Les écrans »). */
const OWN_GROUPS: ReadonlyArray<
    [test: RegExp, label: (strings: NativeStrings) => string]
> = [
    [/^favorite/, (strings) => strings.databaseOwnFavorites],
    [
        /^(recently_viewed|playback_positions|history_)/,
        (strings) => strings.databaseOwnHistory,
    ],
    [/^(playlists|vod_source_pins)$/, (strings) => strings.databaseOwnSources],
    [
        /^(downloads|download_archive_finalizations|recordings)$/,
        (strings) => strings.databaseOwnDownloads,
    ],
];

export function ownTablesLabel(
    tables: readonly string[],
    strings: NativeStrings
): string {
    const labels = new Set<string>();
    for (const table of tables) {
        const group = OWN_GROUPS.find(([test]) => test.test(table));
        labels.add(group ? group[1](strings) : strings.databaseOwnSettings);
    }
    return [...labels].join(', ');
}

/**
 * The base was rebuilt at this start: said once, with what a damaged page
 * took of his (never the catalogue: it re-downloads) and where the damaged
 * base is kept. Not awaited: the app goes on behind the box.
 */
export function announceDatabaseRebuilt(): void {
    if (outcome?.state !== 'rebuilt') return;
    const { folder, rebuild } = outcome;
    outcome = null;
    const strings = nativeStrings();
    const detail = rebuild.ownPartial.length
        ? strings.databaseRebuiltPartialDetail.replace('{{what}}', () =>
              ownTablesLabel(rebuild.ownPartial, strings)
          )
        : strings.databaseRebuiltDetail;
    void dialog
        .showMessageBox({
            type: 'warning',
            title: 'Aurora',
            message: strings.databaseRebuiltMessage,
            detail: detail.replace('{{path}}', () => folder),
            buttons: [strings.ok],
            defaultId: 0,
            noLink: true,
        })
        .catch(() => undefined);
}

/** `databases/iptvnator.db.dernier-controle`: this PC's, never backed up. */
export const LAST_CHECK_SUFFIX = '.dernier-controle';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** Well after the start, when its reads have calmed down. */
export const WEEKLY_CHECK_DELAY_MS = 10 * 60 * 1000;

/**
 * Once a week, `quick_check` on a read-only connection of its own: what the
 * main process's connection saw and did not say (no common wrapper there)
 * is found here, and marked for the next start. The date stays in a file
 * beside the base, not in `app_state`: the backup would carry it to the
 * other PC, whose base is another file.
 */
export async function runWeeklyDatabaseCheck(now = Date.now()): Promise<void> {
    const filePath = getDatabasePath();
    if (isDatabaseMarkedForCheck(filePath)) return;
    const stamp = filePath + LAST_CHECK_SUFFIX;
    let last = 0;
    try {
        last = Date.parse(fs.readFileSync(stamp, 'utf8')) || 0;
    } catch {
        /* never checked */
    }
    if (now - last < WEEK_MS) return;
    try {
        const problems = await askAWorkerOfItsOwn<string[]>('DB_QUICK_CHECK');
        fs.writeFileSync(stamp, new Date(now).toISOString());
        if (!problems.length) return;
        console.error('[DB] The weekly check found:', problems.slice(0, 3));
        markDatabaseForCheck(filePath, 'weekly-check');
    } catch (error) {
        console.error('[DB] The weekly check did not run:', error);
    }
}

export function scheduleWeeklyDatabaseCheck(): void {
    setTimeout(
        () => void runWeeklyDatabaseCheck(),
        WEEKLY_CHECK_DELAY_MS
    ).unref?.();
}

/** For tests. */
export function databaseCheckOutcomeForTests(): DatabaseCheckOutcome | null {
    return outcome;
}
