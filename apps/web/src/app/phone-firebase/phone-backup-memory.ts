/**
 * What the last reading of Hugo's backup said, kept on the phone (the mobile
 * app, 4.2): it tells a title taken off here from one never had. One memory
 * per Firebase account, written only once what was read is really in the app.
 * Dates and hashes alone: no name, no address, no password.
 */
import type { SeenAccounts } from './phone-backup-manifest';
import type { SeenPlaces } from './phone-backup-union';

const PREFIX = 'aurora:phone-firebase-seen:';

export interface PhoneMemory {
    readonly accounts: SeenAccounts;
    readonly settings: SeenPlaces;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const datesOf = (value: unknown): SeenPlaces => {
    const dates: Record<string, number> = {};
    if (!isRecord(value)) return dates;
    for (const key of Object.keys(value)) {
        const at = value[key];
        if (typeof at === 'number') dates[key] = at;
    }
    return dates;
};

/** Nothing kept, or nothing readable: as a first reading, both sides stay. */
export function readPhoneMemory(storage: Storage, uid: string): PhoneMemory {
    try {
        const kept: unknown = JSON.parse(storage.getItem(PREFIX + uid) ?? '{}');
        if (!isRecord(kept)) return { accounts: {}, settings: {} };
        const accounts: Record<string, SeenPlaces> = {};
        if (isRecord(kept['accounts']))
            for (const key of Object.keys(kept['accounts']))
                accounts[key] = datesOf(kept['accounts'][key]);
        return { accounts, settings: datesOf(kept['settings']) };
    } catch {
        return { accounts: {}, settings: {} };
    }
}

/**
 * False when the phone refuses it (a full storage): the memory of before goes
 * too, so the next reading keeps both sides whole, never half of a memory.
 */
export function keepPhoneMemory(
    storage: Storage,
    uid: string,
    memory: PhoneMemory
): boolean {
    try {
        storage.setItem(PREFIX + uid, JSON.stringify(memory));
        return true;
    } catch {
        forgetPhoneMemory(storage, uid);
        return false;
    }
}

export function forgetPhoneMemory(storage: Storage, uid: string): void {
    try {
        storage.removeItem(PREFIX + uid);
    } catch {
        // A storage that refuses keeps nothing either.
    }
}
