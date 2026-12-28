import { sha1 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type {
    DbWorkerIncomingMessage,
    DbWorkerMessage,
} from '../database-worker.types';

/**
 * In the phone's worker, what the PC's database worker takes from Node
 * (build-phone-worker.js puts this file in place of each of its modules).
 */

/** `worker_threads`: what asks the worker (phone-main-process.ts) is beside it. */
export let askWorker: (message: DbWorkerIncomingMessage) => void;
let heardFromWorker: (message: DbWorkerMessage) => void = () => undefined;
export function hearWorker(heard: typeof heardFromWorker): void {
    heardFromWorker = heard;
}
export const parentPort = {
    on(_kind: 'message', heard: typeof askWorker): void {
        askWorker = heard;
    },
    postMessage(message: DbWorkerMessage): void {
        heardFromWorker(message);
    },
};
export const workerData = undefined;
export const MessagePort = globalThis.MessagePort;

/** `crypto`: only these two are asked for, always written in hexadecimal. */
export function createHash(name: 'sha1' | 'sha256') {
    const hash = (name === 'sha1' ? sha1 : sha256).create();
    return {
        update(part: string | Uint8Array) {
            hash.update(typeof part === 'string' ? utf8ToBytes(part) : part);
            return this;
        },
        digest(): string {
            return bytesToHex(hash.digest());
        },
    };
}

function onlyOnThePc(): never {
    throw new Error('Only on the PC');
}
/** `perf_hooks` and `v8`: the measures of the PC, never on here. */
export const performance = globalThis.performance;
export const monitorEventLoopDelay = onlyOnThePc;
export const getHeapStatistics = onlyOnThePc;

/** `better-sqlite3`: `drizzle` names it to open a file, which the app does. */
export default onlyOnThePc;
