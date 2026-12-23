import { ipcMain } from 'electron';
import { getDatabase } from '../../database/connection';
import { databaseWorkerClient } from '../../services/database-worker-client';
import { holdUntilWritten } from '../../services/held-writes';
import type {
    DbOperationEvent,
    DbWorkerOperation,
} from '../../workers/database-worker.types';

/**
 * Block until the main process has created and migrated the schema.
 *
 * The renderer is loaded BEFORE `initDatabase()` runs (deliberately — see
 * `main.ts`), and the worker opens the database file directly: it runs no
 * `CREATE TABLE` and no `ALTER TABLE`, and shares no promise with the main
 * process. So without this, a worker query issued during startup can reach
 * an upgraded install whose new columns do not exist yet, and SQLite rejects
 * it with "no such column" — the dashboard then renders an empty activity
 * list until the next reload.
 *
 * This is per-column-addition damage, not specific to any one migration, so
 * the wait belongs at the single choke point every worker request passes
 * through rather than in the queries that happen to read a new column.
 * `getDatabase()` resolves the shared init promise, so this costs one await
 * on the first request and nothing afterwards — the same lazy contract the
 * main-process handlers already rely on.
 */
async function awaitSchemaReady(): Promise<void> {
    await getDatabase();
}

export function forwardWorkerEvent(
    event: Electron.IpcMainInvokeEvent,
    workerEvent: DbOperationEvent
): void {
    if (event.sender.isDestroyed()) {
        return;
    }

    event.sender.send('DB_OPERATION_EVENT', workerEvent);
}

export function handleWorkerRequest<TArgs extends unknown[]>(
    channel: DbWorkerOperation,
    buildPayload: (...args: TArgs) => unknown,
    /** A promise holds the request back until it settles. */
    beforeRequest?: (
        event: Electron.IpcMainInvokeEvent,
        ...args: TArgs
    ) => void | Promise<void>,
    /** Told once the worker answered (not when it threw). */
    afterRequest?: () => void,
    /** Quitting waits for this write (`held-writes.ts`): a resume point. */
    heldAtQuit = false
): void {
    const run = async (event: Electron.IpcMainInvokeEvent, args: TArgs) => {
        try {
            await awaitSchemaReady();
            const held = beforeRequest?.(event, ...args);
            if (held) await held;
            const result = await databaseWorkerClient.request(
                channel,
                buildPayload(...args)
            );
            afterRequest?.();
            return result;
        } catch (error) {
            console.error(`Error handling ${channel}:`, error);
            throw error;
        }
    };
    ipcMain.handle(channel, (event, ...args: TArgs) => {
        const answer = run(event, args);
        return heldAtQuit ? holdUntilWritten(answer) : answer;
    });
}

export async function requestWorkerWithEvents<TResult, TPayload>(
    event: Electron.IpcMainInvokeEvent,
    channel: DbWorkerOperation,
    payload: TPayload
): Promise<TResult> {
    await awaitSchemaReady();
    return databaseWorkerClient.request<TResult>(channel, payload, {
        onEvent: (workerEvent) => forwardWorkerEvent(event, workerEvent),
    });
}
