import {
    getDatabasePath,
    isDatabaseDamageError,
    markDatabaseForCheck,
    type DatabaseDamageSource,
} from '@iptvnator/shared/database';

/**
 * 4-24 c: SQLite said « damaged » to a worker — the base is checked at the
 * next start (`checkMarkedDatabase`). Its own module: the worker client
 * calls it, and the check service uses the client (no import cycle).
 * Any other error, the base untouched (a busy or full base is whole).
 */
export function noteDatabaseDamage(
    error: unknown,
    source: DatabaseDamageSource
): void {
    if (!isDatabaseDamageError(error)) return;
    markDatabaseForCheck(getDatabasePath(), source);
}
