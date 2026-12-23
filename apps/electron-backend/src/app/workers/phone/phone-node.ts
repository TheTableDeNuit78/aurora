import { sha1 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

/**
 * In the phone's worker, what the PC's database worker takes from Node
 * (build-phone-worker.js puts this file in place of each of its modules).
 */
interface WorkerScope {
    addEventListener(
        kind: 'message',
        heard: (event: { data: unknown }) => void
    ): void;
    postMessage(message: unknown, handedOver: ArrayBuffer[]): void;
}
declare const self: WorkerScope;

/** `worker_threads` */
export const parentPort = {
    on(_kind: 'message', heard: (message: unknown) => void): void {
        self.addEventListener('message', ({ data }) => heard(data));
    },
    postMessage(message: unknown, handedOver: ArrayBuffer[] = []): void {
        self.postMessage(message, handedOver);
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
