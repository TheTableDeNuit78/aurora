import { phoneApp } from '@iptvnator/shared/interfaces';

/** Written with each copy: the databases there were. Gone, so is the rest. */
const MARK_KEY = 'aurora.copied';
/** The provider's catalog (`pwa-catalog-cache.ts`): downloaded again. */
const LEFT_OUT = ['aurora-catalog'];
/** What one message to the app carries (`TvShellBridge.MAX_LENGTH`). */
const ROOM = 4_000_000;
/** The page never waits longer for the app's file. */
const ANSWER_LIMIT_MS = 3000;
const DATE_KEY = '$date';

interface CopiedStore {
    readonly name: string;
    readonly keyPath: string | string[] | null;
    readonly autoIncrement: boolean;
    readonly indexes: readonly {
        readonly name: string;
        readonly keyPath: string | string[];
        readonly unique: boolean;
        readonly multiEntry: boolean;
    }[];
    readonly rows: [IDBValidKey, unknown][];
}

interface CopiedBase {
    readonly name: string;
    readonly version: number;
    readonly stores: readonly CopiedStore[];
}

interface PageCopy {
    readonly local: Record<string, string>;
    readonly bases: readonly CopiedBase[];
}

/**
 * A copy of what the page keeps, out of the page (APK-MOBILE.md, 3.25). When
 * the phone runs out of room, Android may empty a page without a word, and a
 * page in an app is always refused the right to be spared. The app holds the
 * copy in its own files (`SettingsCopy.java`); it is made again each time the
 * app is hidden, and put back when the page opens without what it had.
 *
 * Called before anything opens a database. What was put back is read by a
 * page that starts over: this one never goes on.
 */
export async function openPhoneCopy(
    page: Window,
    startOver: () => void = () => page.location.reload()
): Promise<void> {
    const there = await baseNames(page);
    const had = markIn(page.localStorage);
    if (!had || had.some((name) => !there.includes(name))) {
        const copy = await askForCopy(page);
        if (copy && (await putBack(page, copy, there, !had))) {
            startOver();
            return new Promise(() => undefined);
        }
    }
    // Not reached when the copy could not be read or put back: an empty page
    // never writes over it.
    page.addEventListener('aurora:leave', (event) =>
        (event as CustomEvent).detail.waitUntil(keepCopy(page))
    );
}

async function baseNames(page: Window): Promise<string[]> {
    const { indexedDB } = page as Window & typeof globalThis;
    const bases = await indexedDB.databases();
    return bases
        .map(({ name }) => name ?? '')
        .filter((name) => name && !LEFT_OUT.includes(name));
}

function markIn(storage: Storage): string[] | null {
    try {
        const mark = JSON.parse(storage.getItem(MARK_KEY) ?? 'null');
        return Array.isArray(mark) ? mark : null;
    } catch {
        return null;
    }
}

/** The app's copy, or null: none was ever made. No answer is a failure. */
function askForCopy(page: Window): Promise<PageCopy | null> {
    return new Promise((resolve, reject) => {
        const end = () => {
            clearTimeout(late);
            page.removeEventListener('aurora:app', heard);
        };
        const heard = (event: Event) => {
            const { order, args } = (event as CustomEvent).detail;
            if (order !== 'copy') return;
            end();
            try {
                resolve(args[0] === null ? null : JSON.parse(args[0], read));
            } catch (error) {
                reject(error);
            }
        };
        const late = setTimeout(() => {
            end();
            reject(new Error('The phone app gave no copy.'));
        }, ANSWER_LIMIT_MS);
        page.addEventListener('aurora:app', heard);
        phoneApp()?.tell('askCopy');
    });
}

/** Only what is gone: what the page still has is newer. Whether any was. */
async function putBack(
    page: Window,
    { local, bases }: PageCopy,
    there: readonly string[],
    emptied: boolean
): Promise<boolean> {
    const gone = bases.filter(({ name }) => !there.includes(name));
    for (const base of gone) {
        await makeBase((page as Window & typeof globalThis).indexedDB, base);
    }
    if (emptied) {
        for (const [key, value] of Object.entries(local)) {
            page.localStorage.setItem(key, value);
        }
    }
    // Last: without it, all of it is tried again at the next opening.
    mark(page, [...there, ...gone.map(({ name }) => name)]);
    return emptied || gone.length > 0;
}

function mark(page: Window, names: readonly string[]): void {
    page.localStorage.setItem(MARK_KEY, JSON.stringify(names));
}

/** Its stores, their indexes and every row in one transaction: all or none. */
function makeBase(factory: IDBFactory, base: CopiedBase): Promise<void> {
    return new Promise((resolve, reject) => {
        const open = factory.open(base.name, base.version);
        open.onupgradeneeded = () => {
            for (const store of base.stores) {
                const { keyPath, autoIncrement } = store;
                const made = open.result.createObjectStore(store.name, {
                    keyPath,
                    autoIncrement,
                });
                for (const { name, keyPath, ...rules } of store.indexes) {
                    made.createIndex(name, keyPath, rules);
                }
                for (const [key, row] of store.rows) {
                    if (keyPath === null) made.put(row, key);
                    else made.put(row);
                }
            }
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            open.result.close();
            resolve();
        };
    });
}

async function keepCopy(page: Window): Promise<void> {
    const { indexedDB, localStorage } = page as Window & typeof globalThis;
    const names = await baseNames(page);
    // One that cannot be read leaves the copy as it was.
    const bases = await Promise.all(
        names.map((name) => readBase(indexedDB, name))
    );
    mark(page, names);
    const local: Record<string, string> = {};
    for (const [key, value] of Object.entries(localStorage)) {
        if (key !== MARK_KEY) local[key] = value;
    }
    phoneApp()?.tell('keepCopy', written({ local, bases }));
}

function readBase(factory: IDBFactory, name: string): Promise<CopiedBase> {
    return new Promise((resolve, reject) => {
        const open = factory.open(name);
        // Gone since it was listed: never made anew, empty.
        open.onupgradeneeded = () => open.transaction?.abort();
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const base = open.result;
            const names = [...base.objectStoreNames];
            if (!names.length) {
                base.close();
                resolve({ name, version: base.version, stores: [] });
                return;
            }
            const transaction = base.transaction(names);
            const stores = names.map((store) =>
                readStore(transaction.objectStore(store))
            );
            transaction.oncomplete = () => {
                base.close();
                resolve({ name, version: base.version, stores });
            };
            transaction.onabort = () => {
                base.close();
                reject(transaction.error);
            };
        };
    });
}

function readStore(store: IDBObjectStore): CopiedStore {
    const rows: [IDBValidKey, unknown][] = [];
    const keys = store.getAllKeys();
    const values = store.getAll();
    // Asked for last, it comes last.
    values.onsuccess = () =>
        keys.result.forEach((key, at) => rows.push([key, values.result[at]]));
    return {
        name: store.name,
        keyPath: store.keyPath,
        autoIncrement: store.autoIncrement,
        indexes: [...store.indexNames].map((index) => {
            const { name, keyPath, unique, multiEntry } = store.index(index);
            return { name, keyPath, unique, multiEntry };
        }),
        rows,
    };
}

/** In one message; too much for it, the heaviest go first (a channel list). */
function written(copy: PageCopy): string {
    for (;;) {
        const text = JSON.stringify(copy, write);
        if (JSON.stringify(text).length < ROOM) return text;
        leaveHeaviestOut(copy);
    }
}

function leaveHeaviestOut({ local, bases }: PageCopy): void {
    let most = 0;
    let leaveOut = (): unknown => undefined;
    const weigh = (value: unknown, without: () => unknown) => {
        const weight = JSON.stringify(value, write).length;
        if (weight <= most) return;
        most = weight;
        leaveOut = without;
    };
    for (const [key, value] of Object.entries(local)) {
        weigh(value, () => delete local[key]);
    }
    for (const { stores } of bases) {
        for (const { rows } of stores) {
            rows.forEach((row, at) => weigh(row, () => rows.splice(at, 1)));
        }
    }
    leaveOut();
}

/** A date would come back as words. */
function write(this: Record<string, unknown>, key: string, value: unknown) {
    const own = this[key];
    return own instanceof Date ? { [DATE_KEY]: own.getTime() } : value;
}

function read(_key: string, value: unknown) {
    const date = (value as Record<string, unknown> | null)?.[DATE_KEY];
    return typeof date === 'number' ? new Date(date) : value;
}
