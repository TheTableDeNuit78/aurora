/**
 * 3R-FIREBASE-TOUT-PETIT: the settings each window saves, kept in the base
 * (`backup-settings.ts` of the database lib) where the backup's outbox marks
 * them — whether a backup is configured or not, so a backup connected later
 * finds them there. Never throws: a setting not kept never stops a save.
 */
import type Database from 'better-sqlite3';
import {
    mirrorAppSettings,
    mirrorAppSettingsAtStart,
    readMirroredAppSettings,
} from '@iptvnator/shared/database';

export interface BackupSettingsMirrorDeps {
    /** The app's drizzle base; its better-sqlite3 connection is `$client`. */
    readonly database: () => Promise<unknown>;
    readonly log: (message: string, error?: unknown) => void;
}

/** The better-sqlite3 connection under a drizzle base; `null` without one. */
export function sqliteOfDrizzle(db: unknown): Database.Database | null {
    const client = (db as { $client?: unknown } | null)?.$client;
    if (
        typeof client !== 'object' ||
        client === null ||
        typeof (client as { prepare?: unknown }).prepare !== 'function' ||
        typeof (client as { transaction?: unknown }).transaction !== 'function'
    ) {
        return null;
    }
    return client as Database.Database;
}

/** The window's saved settings, kept for the backup; the rows changed. */
export async function keepAppSettingsForBackup(
    deps: BackupSettingsMirrorDeps,
    settings: unknown
): Promise<number> {
    try {
        const sqlite = sqliteOfDrizzle(await deps.database());
        if (sqlite === null) return 0;
        return mirrorAppSettings(sqlite, settings);
    } catch (error) {
        deps.log('the settings were not kept for the backup', error);
        return 0;
    }
}

/**
 * C426 B: the window's settings at its start, kept — but a setting both PCs
 * share that the base read back from the other PC while the window was closed
 * is taken from the base (`mirrorAppSettingsAtStart`). What the window must
 * take; nothing when there is none — the window then loads nothing more —
 * or when the base cannot be read. Never throws.
 */
export async function keepAppSettingsAtStart(
    deps: BackupSettingsMirrorDeps,
    settings: unknown
): Promise<Record<string, unknown> | undefined> {
    try {
        const sqlite = sqliteOfDrizzle(await deps.database());
        if (sqlite === null) return undefined;
        const taken = mirrorAppSettingsAtStart(sqlite, settings);
        return Object.keys(taken).length > 0 ? taken : undefined;
    } catch (error) {
        deps.log('the settings were not kept for the backup', error);
        return undefined;
    }
}

/**
 * The settings kept in the base, for a window that has none of its own (a
 * new PC whose backup was read back before the window listened); `{}` when
 * there are none or the base cannot be read. Never throws.
 */
export async function readKeptAppSettings(
    deps: BackupSettingsMirrorDeps
): Promise<Record<string, unknown>> {
    try {
        const sqlite = sqliteOfDrizzle(await deps.database());
        if (sqlite === null) return {};
        return readMirroredAppSettings(sqlite);
    } catch (error) {
        deps.log('the kept settings could not be read', error);
        return {};
    }
}
