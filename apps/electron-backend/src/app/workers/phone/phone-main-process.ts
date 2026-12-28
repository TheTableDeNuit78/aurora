import type {
    DbOperationEvent,
    DbWorkerMessage,
    DbWorkerOperation,
} from '../database-worker.types';
import { askWorker, hearWorker } from './phone-node';

/**
 * In the phone's worker, what the PC's request handlers (`events/database/`)
 * take from its main process: build-phone-worker.js puts this file in place of
 * `electron`, `database-worker-client.ts` and `database/connection.ts`. The
 * handlers and the worker they ask are one thread here.
 */
export type PhoneHandler = (event: unknown, ...args: unknown[]) => unknown;

/** `electron` */
export const handlers = new Map<string, PhoneHandler>();
export const ipcMain = {
    handle(channel: string, handler: PhoneHandler): void {
        handlers.set(channel, handler);
    },
};

/** `database/connection.ts`: the tables are made at the first request. */
export async function getDatabase(): Promise<void> {
    return;
}

/** `database-worker-client.ts` */
interface Waiting {
    readonly resolve: (result: unknown) => void;
    readonly reject: (error: Error) => void;
    readonly onEvent?: (event: DbOperationEvent) => void;
}
const waiting = new Map<string, Waiting>();
let asked = 0;

export const databaseWorkerClient = {
    request(
        operation: DbWorkerOperation,
        payload: unknown,
        options?: Pick<Waiting, 'onEvent'>
    ): Promise<unknown> {
        const requestId = String(++asked);
        return new Promise((resolve, reject) => {
            waiting.set(requestId, { ...options, resolve, reject });
            askWorker({ type: 'request', requestId, operation, payload });
        });
    },
    async cancel(operationId: string): Promise<{ success: boolean }> {
        if (!operationId) return { success: false };
        askWorker({ type: 'cancel', operationId });
        return { success: true };
    },
};

hearWorker((message: DbWorkerMessage) => {
    if (message.type === 'event')
        waiting.get(message.requestId)?.onEvent?.(message.event);
    if (message.type !== 'response') return;
    const request = waiting.get(message.requestId);
    waiting.delete(message.requestId);
    if (message.success) request?.resolve(message.result);
    else request?.reject(Object.assign(new Error(), message.error));
});
