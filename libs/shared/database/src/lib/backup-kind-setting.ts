import type Database from 'better-sqlite3';
import { SHARED_APP_SETTINGS } from '@iptvnator/shared/interfaces';
import type {
    BackupApplyOutcome,
    BackupKindModule,
    BackupModuleItem,
} from './backup-kind';
import { backupMarkSql, backupTriggerSql } from './backup-kind';
import {
    APP_SETTING_SCOPE,
    BACKUP_SETTING_PREFIX,
    LOCAL_ONLY_SETTINGS,
} from './backup-settings';

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:43: « en commençant par les
 * réglages »): each `app_state` row under `aurora:settings:` is one item of
 * the backup — the window's settings (`app.<name>`, `backup-settings.ts`) and
 * its lists (`lists.<name>`). Its key is the row's name after the prefix; its
 * value `{ json }`, the row's text, sealed with the backup key at a hashed
 * place (a setting may hold a key, an address).
 *
 * Read back (T3): a PC keeps its own. Its settings (`app.*`) stay all of them
 * as soon as it had one before the read-back — never a mix of two PCs, never
 * a setting of the other PC that the window would remove again; any other
 * row stays when this PC had it before. But for the settings both PCs share
 * (C426 B, `SHARED_APP_SETTINGS`): the latest written wins — taken over this
 * PC's own, unless its own change is newer and not sent yet (`decide`); a
 * removal of one stays T3's.
 */
const PREFIX_LENGTH = BACKUP_SETTING_PREFIX.length;

const isSetting = (row: 'NEW' | 'OLD'): string =>
    `substr(${row}.key, 1, ${PREFIX_LENGTH}) = '${BACKUP_SETTING_PREFIX}'`;
const settingKey = (row: 'NEW' | 'OLD'): string =>
    `substr(${row}.key, ${PREFIX_LENGTH + 1})`;

/** A setting's name: its scope, a dot, its own name (`app.theme`). */
const NAME = /^[a-z]+\.[A-Za-z][A-Za-z0-9]*$/;

const UPSERT_SQL =
    `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, datetime('now')) ` +
    `ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at ` +
    `WHERE app_state.value IS NOT excluded.value`;

/** What this PC had before a read-back: T3 decides on it, not on what it writes. */
export interface BackupSettingsBefore {
    /** One `app.*` setting at least. */
    readonly app: boolean;
    /** Every name it had, `app.*` included. */
    readonly names: ReadonlySet<string>;
}

export function backupSettingsBefore(
    sqliteDb: Database.Database
): BackupSettingsBefore {
    const rows = sqliteDb
        .prepare(
            `SELECT substr(key, ${PREFIX_LENGTH + 1}) AS name FROM app_state WHERE substr(key, 1, ${PREFIX_LENGTH}) = ?`
        )
        .all(BACKUP_SETTING_PREFIX) as { name: unknown }[];
    const names = new Set<string>();
    let app = false;
    for (const row of rows) {
        if (typeof row.name !== 'string') continue;
        names.add(row.name);
        if (row.name.indexOf(APP_SETTING_SCOPE) === 0) app = true;
    }
    return { app, names };
}

/**
 * One setting read back. `kept`: this PC's own stays (T3). A name of this PC
 * alone (its players' and downloads' folders) is never written.
 */
export function applyBackupSetting(
    sqliteDb: Database.Database,
    item: BackupModuleItem,
    before: BackupSettingsBefore
): BackupApplyOutcome | 'kept' {
    const name = item.key;
    if (!NAME.test(name)) return 'failed';
    const app = name.indexOf(APP_SETTING_SCOPE) === 0;
    if (
        app &&
        LOCAL_ONLY_SETTINGS.indexOf(name.slice(APP_SETTING_SCOPE.length)) >= 0
    )
        return 'unchanged';
    const shared =
        item.deleted !== true &&
        SHARED_APP_SETTINGS.indexOf(name.slice(APP_SETTING_SCOPE.length)) >= 0;
    if (app ? before.app && !shared : before.names.has(name)) return 'kept';
    const key = BACKUP_SETTING_PREFIX + name;
    if (item.deleted === true) {
        const gone = sqliteDb
            .prepare('DELETE FROM app_state WHERE key = ?')
            .run(key).changes;
        return gone > 0 ? 'applied' : 'unchanged';
    }
    const json =
        item.value === undefined || item.value === null
            ? undefined
            : item.value['json'];
    if (typeof json !== 'string') return 'failed';
    try {
        JSON.parse(json);
    } catch {
        return 'failed';
    }
    return sqliteDb.prepare(UPSERT_SQL).run(key, json).changes > 0
        ? 'applied'
        : 'unchanged';
}

export const BACKUP_SETTING_MODULE: BackupKindModule = {
    kind: 'setting',
    branch: 'settings',
    shape: 'sealed',
    triggers: [
        backupTriggerSql(
            'setting_ai',
            `AFTER INSERT ON app_state WHEN ${isSetting('NEW')}`,
            backupMarkSql('setting', settingKey('NEW'), 'put')
        ),
        // Only a value that really changed: the window hands its whole
        // settings at each save, and an upsert that changes nothing writes
        // nothing (`WHERE … IS NOT …`); this guards any other writer.
        backupTriggerSql(
            'setting_au',
            `AFTER UPDATE OF key, value ON app_state WHEN (${isSetting('NEW')} OR ${isSetting('OLD')}) AND (NEW.value IS NOT OLD.value OR NEW.key IS NOT OLD.key)`,
            backupMarkSql(
                'setting',
                settingKey('OLD'),
                'delete',
                `${isSetting('OLD')} AND NEW.key IS NOT OLD.key`
            ) +
                ' ' +
                backupMarkSql(
                    'setting',
                    settingKey('NEW'),
                    'put',
                    isSetting('NEW')
                )
        ),
        backupTriggerSql(
            'setting_ad',
            `AFTER DELETE ON app_state WHEN ${isSetting('OLD')}`,
            backupMarkSql('setting', settingKey('OLD'), 'delete')
        ),
    ],
    source: [settingKey('NEW'), `app_state NEW WHERE ${isSetting('NEW')}`],
    read(sqliteDb, key) {
        if (!NAME.test(key)) return null;
        const row = sqliteDb
            .prepare('SELECT value FROM app_state WHERE key = ?')
            .get(BACKUP_SETTING_PREFIX + key) as { value: unknown } | undefined;
        return row !== undefined && typeof row.value === 'string'
            ? { json: row.value }
            : null;
    },
    apply(sqliteDb, item) {
        const outcome = applyBackupSetting(
            sqliteDb,
            item,
            backupSettingsBefore(sqliteDb)
        );
        return outcome === 'kept' ? 'unchanged' : outcome;
    },
};
