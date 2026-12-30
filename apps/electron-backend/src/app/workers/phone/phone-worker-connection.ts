import type BetterSqlite3 from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import {
    DatabaseTooRecentError,
    isDatabaseDamageError,
    isTooRecentGeneration,
    markSchemaGeneration,
    SCHEMA_GENERATION,
    setUpWholeDatabaseSchema,
} from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../../database/database.types';
import { phoneBaseAsk, saysNothingOfTheBase } from './phone-base-ask';
import { PhoneSqlite } from './phone-sqlite';

/**
 * In the phone's worker, in place of `database.worker-connection.ts`
 * (build-phone-worker.js): the same operations and the same tables, on the database
 * the app keeps. The app opens and sets it; « French content only » has no
 * function there.
 *
 * All it holds is copied from the lists the page keeps (phone-kept-lists.ts):
 * damaged, or its tables impossible to update, it is made anew (4.17), where
 * the PC sets such a base aside (database-open-guard.ts).
 */
const app = phoneBaseAsk();
let db: AppDatabase | null = null;
/** Why this base is to be made anew. */
let broken: unknown = null;
/** Why a statement failed that says nothing of the base: a full disk. */
let passing: unknown = null;
let madeAnew = false;
let sqlite = connect();

function connect(): BetterSqlite3.Database {
    const mine: BetterSqlite3.Database = new PhoneSqlite((...statement) => {
        // What began in the old one would go on in an empty one.
        if (mine !== sqlite) throw new Error('The database was made anew');
        try {
            return app(...statement);
        } catch (error) {
            if (isDatabaseDamageError(error)) broken = error;
            else if (saysNothingOfTheBase(error)) passing = error;
            throw error;
        }
    }) as unknown as BetterSqlite3.Database;
    return mine;
}

export function getWorkerSqlite(): BetterSqlite3.Database {
    return sqlite;
}

/** Whether what was asked of `base` is to be asked again, of the next one. */
export function isBaseGone(base: BetterSqlite3.Database): boolean {
    return Boolean(broken) || base !== sqlite;
}

export async function getWorkerDatabase(): Promise<AppDatabase> {
    if (db && !broken) return db;
    db = null;
    if (!broken) {
        try {
            const opened = open();
            // A step of the tables may have gone past the damage.
            if (!broken) return (db = opened);
        } catch (error) {
            if (!broken) throw error;
        }
    }
    startAnew();
    return (db = open());
}

function open(): AppDatabase {
    const generation = sqlite.pragma('user_version', {
        simple: true,
    }) as number;
    // The app came back to an older page: nothing is written to its database.
    if (isTooRecentGeneration(generation))
        throw new DatabaseTooRecentError("the phone's app", generation);
    // Some 150 statements, each a question to the app: not at every start.
    if (generation !== SCHEMA_GENERATION) makeTables(generation);
    return drizzle(sqlite, { schema });
}

function makeTables(generation: number): void {
    passing = null;
    let failure: unknown = new Error('Its tables could not be updated');
    try {
        if (setUpWholeDatabaseSchema(sqlite)) return;
    } catch (error) {
        failure = error;
        if (generation === 0) throw error;
    }
    // Not marked: the next request tries again.
    if (passing) throw passing;
    if (generation > 0) {
        broken ??= failure;
        throw failure;
    }
    // An empty one: another would miss the same step. It goes on without it.
    markSchemaGeneration(sqlite);
}

/**
 * Once in the life of a page: twice, it is the phone's storage that fails, and
 * a whole catalog would be written there again and again.
 */
function startAnew(): void {
    const why = broken;
    if (madeAnew) throw why;
    try {
        app.anew();
    } catch {
        // An app from before 4.17, or one that no longer answers.
        throw why;
    }
    console.error('[DB] The database was made anew:', why);
    madeAnew = true;
    broken = null;
    sqlite = connect();
}

/** Counted on the PC only. */
export function flushWorkerSqlStatementCount(): void {
    return;
}

/** The app closes it, when its server stops. */
export function closeWorkerDatabase(): void {
    db = null;
}
