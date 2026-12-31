import { InjectionToken } from '@angular/core';

/**
 * The slice of the Web Storage API that PWA user-data stores rely on, plus
 * the stored keys where the store can list them, and where writes reach a
 * source later (server mode): `ready`, which waits for a first read in
 * flight and tells whether one succeeded (`fresh`: reads again, for
 * backups that must see the source's current data), and `flushed`, which sends what
 * is queued and tells whether all of it (of one playlist) was taken.
 */
export type UserDataStorage = Pick<
    Storage,
    'getItem' | 'setItem' | 'removeItem'
> & {
    keys?(): string[];
    ready?(fresh?: boolean): Promise<boolean>;
    flushed?(playlistId?: string): Promise<boolean>;
};

/**
 * `localStorage` behind an adapter that reads the global only inside each
 * call: when the browser denies storage access, reading `localStorage`
 * itself throws, and that must happen in the callers' guarded reads and
 * writes, not while Angular constructs the service that injects this.
 */
export function createBrowserUserDataStorage(): UserDataStorage {
    return {
        getItem: (key) => globalThis.localStorage.getItem(key),
        setItem: (key, value) => globalThis.localStorage.setItem(key, value),
        removeItem: (key) => globalThis.localStorage.removeItem(key),
        keys: () => {
            const storage = globalThis.localStorage;
            const keys: string[] = [];
            for (let index = 0; index < storage.length; index += 1) {
                const key = storage.key(index);
                if (key !== null) {
                    keys.push(key);
                }
            }
            return keys;
        },
    };
}

export {
    listenToXtreamUserDataEdits,
    XTREAM_USER_DATA_KEYS,
    writeXtreamUserDataMap,
    type XtreamUserDataEdit,
} from './xtream-user-data-keys';

/**
 * Browser persistence for PWA user data such as Xtream favorites, recently
 * viewed items and playback positions: `localStorage`. (IPTVnator's
 * self-hosted server mode, which swapped in a server-synced store, left
 * with C570, Hugo, 18 Dec 2026.)
 */
export const USER_DATA_STORAGE = new InjectionToken<UserDataStorage>(
    'USER_DATA_STORAGE',
    { providedIn: 'root', factory: createBrowserUserDataStorage }
);
