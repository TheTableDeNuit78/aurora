import { createHash } from 'node:crypto';

/** Different wrong codes an address may send in a window. */
export const WRONG_CODE_LIMIT = 5;
export const WRONG_CODE_WINDOW_MS = 10 * 60_000;
/** How long an address that sent too many waits. */
export const WRONG_CODE_WAIT_MS = 60_000;
/** Addresses followed at once, as the TV pairing does (`pairing-store.ts`). */
export const WRONG_CODE_ADDRESSES = 256;

interface AddressAttempts {
    /** Each different wrong code (its digest) and when it was first sent. */
    readonly codes: Map<string, number>;
    waitUntil: number;
}

export interface AccessAttempts {
    /** Milliseconds this address still waits; 0 when it may try. */
    waitFor(address: string): number;
    /** A wrong code from this address: the wait it has from now (0: none). */
    wrong(address: string, code: string): number;
    /** Addresses followed now (bounded by `WRONG_CODE_ADDRESSES`). */
    readonly size: number;
}

/**
 * 3R-TEL-CODE6 (Hugo, 1 Dec 2026 at 14:59): the phone's code is 6 digits,
 * which a device of the network could guess in a few minutes. An address
 * that sends 5 DIFFERENT wrong codes within 10 minutes waits a minute: a
 * phone that keeps sending the same old code (all its requests at once)
 * never waits. Full of addresses still counting, the table closes to new
 * ones rather than forget who must wait.
 */
export function createAccessAttempts(
    now: () => number = Date.now
): AccessAttempts {
    const table = new Map<string, AddressAttempts>();
    const forgetOld = (entry: AddressAttempts, time: number) => {
        for (const [digest, sent] of entry.codes)
            if (time - sent >= WRONG_CODE_WINDOW_MS) entry.codes.delete(digest);
    };
    const sweep = (time: number) => {
        for (const [address, entry] of table) {
            forgetOld(entry, time);
            if (entry.codes.size === 0 && entry.waitUntil <= time)
                table.delete(address);
        }
    };
    const roomFor = (time: number) => {
        if (table.size >= WRONG_CODE_ADDRESSES) sweep(time);
        return table.size < WRONG_CODE_ADDRESSES;
    };
    return {
        waitFor(address) {
            const time = now();
            const entry = table.get(address);
            if (entry) return Math.max(0, entry.waitUntil - time);
            return roomFor(time) ? 0 : WRONG_CODE_WAIT_MS;
        },
        wrong(address, code) {
            const time = now();
            let entry = table.get(address);
            if (!entry) {
                if (!roomFor(time)) return WRONG_CODE_WAIT_MS;
                entry = { codes: new Map(), waitUntil: 0 };
                table.set(address, entry);
            }
            forgetOld(entry, time);
            const digest = createHash('sha256').update(code).digest('base64');
            // Only a code not tried yet counts, and only it makes the address
            // wait again: the old code a phone keeps sending never does.
            if (!entry.codes.has(digest)) {
                entry.codes.set(digest, time);
                if (entry.codes.size >= WRONG_CODE_LIMIT)
                    entry.waitUntil = time + WRONG_CODE_WAIT_MS;
            }
            return Math.max(0, entry.waitUntil - time);
        },
        get size() {
            return table.size;
        },
    };
}

/** One table for every guard of the server (`createAccessGuard`). */
export const sharedAccessAttempts = createAccessAttempts();

/** The client's address; an IPv4 one seen through IPv6 as itself. */
export function clientAddress(remote: string | undefined): string {
    return (remote ?? 'unknown').replace(
        /^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i,
        ''
    );
}
