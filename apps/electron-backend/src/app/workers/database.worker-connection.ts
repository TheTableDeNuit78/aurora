import type BetterSqlite3 from 'better-sqlite3';
import * as schema from '@iptvnator/shared/database/schema';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import { parentPort, workerData } from 'worker_threads';
import type { AppDatabase } from '../database/database.types';
import { registerContentLanguageFunctions } from '../database/content-language-filter';
import { DB_WRITE_LOCK_WAIT_MS } from './database-worker.types';
import {
    getNativeModuleSearchPaths,
    getWorkerDataNativeModuleSearchPaths,
    loadNativeModuleFromSearchPaths,
    registerNativeModuleSearchPaths,
} from './worker-runtime-paths';
import {
    isSqlStatementCountEnabled,
    isSqlTraceEnabled,
    trace,
    traceSqlStatement,
} from '../services/debug-trace';
import {
    countSqlStatementExecutions,
    createSqlStatementCountReporter,
} from './database-worker-sql-statement-count';

let drizzleFactory:
    (typeof import('drizzle-orm/better-sqlite3'))['drizzle'] | undefined;

const nativeModuleSearchPaths = [
    ...getWorkerDataNativeModuleSearchPaths(workerData),
    ...getNativeModuleSearchPaths({
        resourcesPath: (process as NodeJS.Process & { resourcesPath?: string })
            .resourcesPath,
    }),
];

registerNativeModuleSearchPaths(nativeModuleSearchPaths);

function loadBetterSqlite3(): typeof BetterSqlite3 {
    return loadNativeModuleFromSearchPaths({
        moduleName: 'better-sqlite3',
        loggerLabel: '[DB Worker]',
        searchPaths: nativeModuleSearchPaths,
        fallbackRequire: () =>
            require('better-sqlite3') as typeof BetterSqlite3,
    });
}

function getDrizzleFactory(): (typeof import('drizzle-orm/better-sqlite3'))['drizzle'] {
    if (drizzleFactory) {
        return drizzleFactory;
    }

    // Require drizzle only after native lookup paths have been registered.
    // Its better-sqlite3 driver resolves the native package at module load time.
    drizzleFactory = require('drizzle-orm/better-sqlite3')
        .drizzle as (typeof import('drizzle-orm/better-sqlite3'))['drizzle'];

    return drizzleFactory;
}

export const Database = loadBetterSqlite3();

let db: AppDatabase | null = null;
let sqlite: BetterSqlite3.Database | null = null;

export function getWorkerSqlite(): BetterSqlite3.Database {
    if (!sqlite) throw new Error('Worker database is unavailable');
    return sqlite;
}

// IPTVNATOR_PERF_CAPTURE=1 with IPTVNATOR_PERF_COUNT_SQL=1 only: the main
// process keeps the running total.
const sqlStatementCount = isSqlStatementCountEnabled()
    ? createSqlStatementCountReporter((message) =>
          parentPort?.postMessage(message)
      )
    : null;

/**
 * Posts the statements counted since the last flush. The worker calls this
 * before every other message so a response never overtakes its statements.
 */
export function flushWorkerSqlStatementCount(): void {
    sqlStatementCount?.flush();
}

/**
 * 5-ACTUALISER-CATALOGUE-A-PART-F3: a transaction of this worker takes the
 * write lock as it begins (IMMEDIATE). Another worker writes the catalog
 * meanwhile, and one that reads before it writes (a star, a history row)
 * would be refused at once, « database is locked »: SQLite waits
 * (`busy_timeout`) for a transaction that begins, never for one that has read.
 */
function takeWriteLockFirst(
    connection: BetterSqlite3.Database,
    app: AppDatabase
): void {
    const native = connection.transaction.bind(connection);
    connection.transaction = ((run: Parameters<typeof native>[0]) =>
        native(run).immediate) as typeof connection.transaction;
    const drizzled = app.transaction.bind(app);
    app.transaction = ((run, config) =>
        drizzled(run, {
            behavior: 'immediate',
            ...config,
        })) as typeof app.transaction;
}

export async function getWorkerDatabase(): Promise<AppDatabase> {
    if (db) {
        return db;
    }

    const filePath = getIptvnatorDatabasePath();
    sqlite = new Database(filePath, {
        verbose: isSqlTraceEnabled()
            ? (sql: string) => traceSqlStatement('sql-worker', sql)
            : undefined,
    });
    if (sqlStatementCount) {
        countSqlStatementExecutions(sqlite, sqlStatementCount.record);
    }
    // "Show French content only" filters inside SQLite (Hugo, 17 Nov 2026).
    registerContentLanguageFunctions(sqlite);
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma(`busy_timeout = ${DB_WRITE_LOCK_WAIT_MS}`);
    sqlite.pragma('synchronous = NORMAL');
    sqlite.pragma('cache_size = -64000');
    sqlite.pragma('temp_store = MEMORY');
    sqlite.pragma('mmap_size = 268435456');

    if (isSqlTraceEnabled()) {
        trace('sql-worker', 'open', {
            filePath,
        });
    }

    db = getDrizzleFactory()(sqlite, { schema });
    takeWriteLockFirst(sqlite, db);
    return db;
}

export function closeWorkerDatabase(): void {
    if (!sqlite) {
        return;
    }

    // No `PRAGMA optimize`: `closeDatabase` (shared/database) says why.
    sqlite.close();

    if (isSqlTraceEnabled()) {
        trace('sql-worker', 'close');
    }

    sqlite = null;
    db = null;
}
