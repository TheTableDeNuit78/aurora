import type BetterSqlite3 from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import {
    DatabaseTooRecentError,
    isTooRecentGeneration,
    SCHEMA_GENERATION,
    setUpDatabaseSchema,
} from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../../database/database.types';
import { phoneBaseAsk } from './phone-base-ask';
import { PhoneSqlite } from './phone-sqlite';

/**
 * In the phone's worker, in place of `database.worker-connection.ts`
 * (build-phone-worker.js): the same operations and the same tables, on the database
 * the app keeps. The app opens and sets it; « French content only » has no
 * function there.
 */
const sqlite = new PhoneSqlite(
    phoneBaseAsk()
) as unknown as BetterSqlite3.Database;
let db: AppDatabase | null = null;

export function getWorkerSqlite(): BetterSqlite3.Database {
    return sqlite;
}

export async function getWorkerDatabase(): Promise<AppDatabase> {
    if (db) return db;
    const generation = sqlite.pragma('user_version', {
        simple: true,
    }) as number;
    // The app came back to an older page: nothing is written to its database.
    if (isTooRecentGeneration(generation))
        throw new DatabaseTooRecentError("the phone's app", generation);
    // Some 150 statements, each a question to the app: not at every start.
    if (generation !== SCHEMA_GENERATION) setUpDatabaseSchema(sqlite);
    db = drizzle(sqlite, { schema });
    return db;
}

/** Counted on the PC only. */
export function flushWorkerSqlStatementCount(): void {
    return;
}

/** The app closes it, when its server stops. */
export function closeWorkerDatabase(): void {
    db = null;
}
