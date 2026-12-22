import {
    checkMarkedDatabase,
    isCatalogueTable,
    quickCheckDatabase,
    type OpenDatabaseFile,
} from '@iptvnator/shared/database';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import { Database } from './database.worker-connection';
import {
    DB_CHECK_OPERATIONS,
    type DbCheckOperation,
} from './database-worker.types';

/**
 * 4-24 c: the two checks the main process asks of a database worker of their
 * own (`database-damage-check.ts`), answered BEFORE `executeRequest` — which
 * opens the worker's connection: the base is checked, and maybe swapped for
 * its rebuild, with no connection of the worker on it.
 */
export function isDatabaseCheckOperation(
    operation: unknown
): operation is DbCheckOperation {
    return (DB_CHECK_OPERATIONS as readonly unknown[]).includes(operation);
}

const openFile: OpenDatabaseFile = (file, options) => {
    const connection = new Database(file, options);
    connection.pragma('busy_timeout = 5000');
    return connection;
};

/** The path is the worker's own (path-utils), never one sent to it. */
export function runDatabaseCheckOperation(
    operation: DbCheckOperation
): unknown {
    const filePath = getIptvnatorDatabasePath();
    return operation === 'DB_CHECK_MARKED_DATABASE'
        ? checkMarkedDatabase(filePath, openFile, isCatalogueTable)
        : quickCheckDatabase(filePath, openFile);
}
