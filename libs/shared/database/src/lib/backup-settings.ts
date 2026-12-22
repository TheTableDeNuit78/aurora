import type Database from 'better-sqlite3';
import { SHARED_APP_SETTINGS } from '@iptvnator/shared/interfaces';

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:43: « Tout ce qui prend peu
 * de place dans Firebase, sauf les téléchargements, en commençant par les
 * réglages »): the app's settings live in the window (its IndexedDB), out of
 * the base's reach. The window hands each saved version here; each setting is
 * kept as its own `app_state` row, `aurora:settings:app.<name>` → its JSON,
 * and the outbox's triggers (`backup-outbox.ts`) mark the rows that really
 * changed — one place per setting in the backup, never the whole object again
 * for one toggle.
 *
 * Left out: what belongs to this PC alone (its downloads' folder) — a path
 * of this PC means nothing on another one. The MPV/VLC paths left with those
 * players (3R-LECTEURS-P18F-2-3): the window no longer has them, and no base
 * ever kept one.
 */
export const BACKUP_SETTING_PREFIX = 'aurora:settings:';
/** The window's settings, under `BACKUP_SETTING_PREFIX`. */
export const APP_SETTING_SCOPE = 'app.';
/** This PC's own paths: never kept for the backup, never read back. */
export const LOCAL_ONLY_SETTINGS: readonly string[] = ['downloadFolder'];

const APP_PREFIX = BACKUP_SETTING_PREFIX + APP_SETTING_SCOPE;
/** `LIKE` has no wildcard in the prefix: `_` and `%` are absent from it. */
const APP_LIKE = `${APP_PREFIX}%`;

const UPSERT_SQL =
    `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, datetime('now')) ` +
    `ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at ` +
    `WHERE app_state.value IS NOT excluded.value`;

/** Each setting as its JSON text; what JSON cannot hold is left out. */
function settingTexts(settings: unknown): Map<string, string> {
    const texts = new Map<string, string>();
    if (typeof settings !== 'object' || settings === null) return texts;
    for (const [name, value] of Object.entries(settings)) {
        if (!/^[A-Za-z][A-Za-z0-9]*$/.test(name)) continue;
        if (LOCAL_ONLY_SETTINGS.includes(name)) continue;
        const text = JSON.stringify(value);
        if (typeof text === 'string') texts.set(name, text);
    }
    return texts;
}

/**
 * The window's whole settings, kept: a changed setting rewritten, a new one
 * added, one gone removed — one transaction; an unchanged one is not touched
 * (no trigger fires, nothing is sent). The number of rows changed.
 */
export function mirrorAppSettings(
    sqliteDb: Database.Database,
    settings: unknown
): number {
    const texts = settingTexts(settings);
    if (texts.size === 0) return 0;
    const upsert = sqliteDb.prepare(UPSERT_SQL);
    const kept = sqliteDb.prepare(
        'SELECT key FROM app_state WHERE key LIKE ?'
    );
    const remove = sqliteDb.prepare('DELETE FROM app_state WHERE key = ?');
    return sqliteDb.transaction(() => {
        let changed = 0;
        for (const [name, text] of texts) {
            changed += upsert.run(APP_PREFIX + name, text).changes;
        }
        for (const row of kept.all(APP_LIKE) as { key: string }[]) {
            const name = row.key.slice(APP_PREFIX.length);
            if (!texts.has(name)) changed += remove.run(row.key).changes;
        }
        return changed;
    })();
}

/**
 * C426 B: the window's settings at its start. A setting both PCs share
 * (`SHARED_APP_SETTINGS`) that the base holds with another value of the same
 * type — read back from the other PC while the window was closed — is taken
 * from the base; the rest is kept as the window gives it. One transaction: no
 * read-back between the comparison and the write. What was taken, for the
 * window to take too (`{}` when nothing).
 */
export function mirrorAppSettingsAtStart(
    sqliteDb: Database.Database,
    settings: unknown
): Record<string, unknown> {
    const taken: Record<string, unknown> = {};
    if (typeof settings !== 'object' || settings === null) return taken;
    const mine = settings as Record<string, unknown>;
    return sqliteDb.transaction(() => {
        const kept = readMirroredAppSettings(sqliteDb);
        for (const name of SHARED_APP_SETTINGS) {
            if (!Object.prototype.hasOwnProperty.call(kept, name)) continue;
            if (typeof kept[name] !== typeof mine[name]) continue;
            if (JSON.stringify(kept[name]) !== JSON.stringify(mine[name]))
                taken[name] = kept[name];
        }
        mirrorAppSettings(sqliteDb, { ...mine, ...taken });
        return taken;
    })();
}

/** Whether this PC ever kept its settings for the backup. */
export function hasMirroredAppSettings(sqliteDb: Database.Database): boolean {
    return (
        sqliteDb
            .prepare('SELECT 1 FROM app_state WHERE key LIKE ? LIMIT 1')
            .get(APP_LIKE) !== undefined
    );
}

/** The kept settings, as the window gave them; a row it cannot read is left out. */
export function readMirroredAppSettings(
    sqliteDb: Database.Database
): Record<string, unknown> {
    const settings: Record<string, unknown> = {};
    const rows = sqliteDb
        .prepare('SELECT key, value FROM app_state WHERE key LIKE ?')
        .all(APP_LIKE) as { key: string; value: string }[];
    for (const row of rows) {
        const name = row.key.slice(APP_PREFIX.length);
        if (LOCAL_ONLY_SETTINGS.includes(name)) continue;
        try {
            settings[name] = JSON.parse(row.value);
        } catch {
            // A row this version cannot read stays where it is, unused.
        }
    }
    return settings;
}
