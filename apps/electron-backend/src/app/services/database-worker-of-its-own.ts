import type { DbOwnWorkerOperation } from '../workers/database-worker.types';
import { DatabaseWorkerClient } from './database-worker-client';

/**
 * One question of the main process, asked to a database worker of its own,
 * gone once it answers. The app's worker answers one request at a time: a
 * read of the whole base there keeps every click that needs the base (a
 * sheet, a search, a star) waiting for its end. Same bundle, already
 * packaged: no new worker file.
 *
 * What that worker keeps in memory goes with it. A question that writes what
 * the app's worker keeps too (`content-language-filter.ts`) has it read again
 * (`DB_RELOAD_HEARD_FRENCH`).
 */
export async function askAWorkerOfItsOwn<T>(
    operation: DbOwnWorkerOperation,
    payload: unknown = null
): Promise<T> {
    const client = new DatabaseWorkerClient();
    try {
        return await client.request<T>(operation, payload);
    } finally {
        await client.shutdown();
    }
}
