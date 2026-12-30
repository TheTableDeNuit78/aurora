import { PHONE_TMDB_BASE } from '@iptvnator/shared/interfaces';
import { openPhoneCopy } from './phone-copy';

type Rows = Map<IDBValidKey, unknown>;
interface FakeStore {
    keyPath: string | null;
    autoIncrement: boolean;
    indexes: Map<string, object>;
    rows: Rows;
}
interface FakeBase {
    version: number;
    stores: Map<string, FakeStore>;
}

/** As much of IndexedDB as the copy asks for, each answer a moment later. */
class FakeIndexedDb {
    readonly bases = new Map<string, FakeBase>();
    /** This one cannot be read. */
    broken = '';

    databases = () =>
        Promise.resolve(
            [...this.bases].map(([name, { version }]) => ({ name, version }))
        );

    open(name: string, version = 1) {
        const request: Record<string, unknown> & { error?: Error } = {};
        const say = (event: string) => (request[event] as () => void)?.();
        setTimeout(() => {
            if (name === this.broken) {
                request.error = new Error('broken');
                return say('onerror');
            }
            const kept = this.bases.get(name);
            const base = kept ?? { version, stores: new Map() };
            this.bases.set(name, base);
            request['result'] = this.connection(base);
            if (!kept) say('onupgradeneeded');
            say('onsuccess');
        });
        return request;
    }

    private connection({ version, stores }: FakeBase) {
        return {
            version,
            objectStoreNames: [...stores.keys()],
            close: () => undefined,
            createObjectStore: (
                name: string,
                rules: { keyPath: string | null; autoIncrement: boolean }
            ) => {
                const store = { ...rules, indexes: new Map(), rows: new Map() };
                stores.set(name, store);
                return this.store(name, store);
            },
            transaction: () => {
                // As in a browser: over once its last request is answered.
                let waiting = 0;
                const transaction = {
                    oncomplete: undefined as (() => void) | undefined,
                    objectStore: (name: string) =>
                        this.store(name, stores.get(name) as FakeStore, () => {
                            waiting++;
                            return () => {
                                if (!--waiting) transaction.oncomplete?.();
                            };
                        }),
                };
                return transaction;
            },
        };
    }

    private store(name: string, store: FakeStore, ask?: () => () => void) {
        const answer = (result: unknown) => {
            const request: { result?: unknown; onsuccess?: () => void } = {};
            const answered = ask?.();
            setTimeout(() => {
                request.result = result;
                request.onsuccess?.();
                answered?.();
            });
            return request;
        };
        return {
            name,
            keyPath: store.keyPath,
            autoIncrement: store.autoIncrement,
            indexNames: [...store.indexes.keys()],
            index: (index: string) => store.indexes.get(index),
            createIndex: (index: string, keyPath: string, rules: object) =>
                store.indexes.set(index, { name: index, keyPath, ...rules }),
            getAllKeys: () => answer([...store.rows.keys()]),
            getAll: () => answer([...store.rows.values()]),
            put: (row: Record<string, IDBValidKey>, key?: IDBValidKey) => {
                // The browser refuses a key said twice.
                if (store.keyPath && key !== undefined) throw new Error('key');
                store.rows.set(key ?? row[store.keyPath as string], row);
            },
        };
    }
}

const ACCOUNT = { _id: 'a', title: 'Synthetic', at: new Date(2026, 11, 23) };
const accounts = (...rows: object[]): FakeBase => ({
    version: 3,
    stores: new Map([
        [
            'playlists',
            {
                keyPath: '_id',
                autoIncrement: false,
                indexes: new Map([
                    [
                        'title',
                        {
                            name: 'title',
                            keyPath: 'title',
                            unique: false,
                            multiEntry: false,
                        },
                    ],
                ]),
                rows: new Map(
                    rows.map((row) => [(row as { _id: string })._id, row])
                ),
            },
        ],
    ]),
});
const settings = (): FakeBase => ({
    version: 1,
    stores: new Map([
        [
            'storage',
            {
                keyPath: null,
                autoIncrement: true,
                indexes: new Map(),
                rows: new Map([['settings', { language: 'fr' }]]),
            },
        ],
    ]),
});

describe('phone-copy (APK-MOBILE.md, 3.25)', () => {
    const app = globalThis as { AuroraPhone?: unknown };
    const page = window as unknown as { indexedDB: unknown };
    const startOver = jest.fn();
    let bases: FakeIndexedDb;
    let told: string[];
    /** What the app's file holds: null, none; '', it cannot be read. */
    let file: string | null;
    let silent: boolean;
    let leaving: ((event: Event) => void)[];

    /** Opens the page; false: it starts over, and this one never goes on. */
    const open = () => {
        const opened = openPhoneCopy(window, startOver).then(
            () => true,
            () => true
        );
        const over = new Promise<boolean>((resolve) =>
            startOver.mockImplementation(() => resolve(false))
        );
        return Promise.race([opened, over]);
    };
    const leave = async () => {
        const work: Promise<unknown>[] = [];
        window.dispatchEvent(
            new CustomEvent('aurora:leave', {
                detail: {
                    waitUntil: (promise: Promise<unknown>) =>
                        work.push(promise.catch(() => undefined)),
                },
            })
        );
        await Promise.all(work);
    };
    /** Another opening: what listened to the page before went with it. */
    const close = () => {
        for (const listener of leaving.splice(0)) {
            window.removeEventListener('aurora:leave', listener);
        }
    };
    const empty = () => {
        close();
        localStorage.clear();
        page.indexedDB = bases = new FakeIndexedDb();
        told = [];
    };

    beforeEach(() => {
        leaving = [];
        const listen = window.addEventListener.bind(window);
        jest.spyOn(window, 'addEventListener').mockImplementation(
            (name: string, listener: unknown) => {
                if (name === 'aurora:leave') {
                    leaving.push(listener as (event: Event) => void);
                }
                listen(name, listener as EventListener);
            }
        );
        startOver.mockReset();
        file = null;
        silent = false;
        empty();
        app.AuroraPhone = {
            tell: (order: string, text?: string) => {
                told.push(order);
                if (order === 'keepCopy') file = text as string;
                if (order !== 'askCopy' || silent) return;
                const detail = { order: 'copy', args: [file] };
                setTimeout(() =>
                    window.dispatchEvent(
                        new CustomEvent('aurora:app', { detail })
                    )
                );
            },
        };
        bases.bases.set('iptvnator', accounts(ACCOUNT));
        bases.bases.set('ngStorage', settings());
        bases.bases.set('aurora-catalog', settings());
        bases.bases.set(PHONE_TMDB_BASE, settings());
        localStorage.setItem('theme', 'dark');
    });

    afterEach(() => {
        close();
        jest.restoreAllMocks();
        jest.useRealTimers();
        delete app.AuroraPhone;
        history.replaceState(null, '', '/');
        Reflect.deleteProperty(page, 'indexedDB');
        localStorage.clear();
    });

    it('puts everything back when the page opens empty, then starts over', async () => {
        expect(await open()).toBe(true);
        await leave();
        expect(told).toEqual(['askCopy', 'keepCopy']);

        empty();
        expect(await open()).toBe(false);

        // The same rows, a date still one; the provider's catalog and TMDB's
        // sheets left out.
        expect(bases.bases).toEqual(
            new Map([
                ['iptvnator', accounts(ACCOUNT)],
                ['ngStorage', settings()],
            ])
        );
        expect(localStorage.getItem('theme')).toBe('dark');

        told = [];
        startOver.mockReset();
        expect(await open()).toBe(true);
        expect(told).toEqual([]);
        expect(startOver).not.toHaveBeenCalled();
    });

    it('emptied, the page of the night makes nothing: his accounts come back in the morning (6.4)', async () => {
        await open();
        await leave();
        empty();
        history.replaceState(null, '', '/night');
        const waited = new Promise((resolve) => setTimeout(resolve, 50));
        expect(await Promise.race([open(), waited])).toBeUndefined();
        expect(told).toEqual(['nightDone']);
        expect(bases.bases.size).toBe(0);
        expect(localStorage).toHaveLength(0);

        history.replaceState(null, '', '/');
        expect(await open()).toBe(false);
        expect(bases.bases.get('iptvnator')).toEqual(accounts(ACCOUNT));
    });

    it('puts a lost database back alone: what the page still has is newer', async () => {
        await open();
        await leave();
        close();
        localStorage.setItem('theme', 'light');
        const newer = { ...ACCOUNT, title: 'Newer' };
        bases.bases.set('iptvnator', accounts(newer));
        bases.bases.delete('ngStorage');

        expect(await open()).toBe(false);

        expect(bases.bases.get('ngStorage')).toEqual(settings());
        expect(bases.bases.get('iptvnator')).toEqual(accounts(newer));
        expect(localStorage.getItem('theme')).toBe('light');
    });

    it('never writes an empty page over a copy it could not put back', async () => {
        file = '';
        expect(await open()).toBe(true);
        await leave();

        expect(told).toEqual(['askCopy']);
        expect(file).toBe('');
        expect(startOver).not.toHaveBeenCalled();
    });

    it('opens all the same when the app does not answer, and copies nothing', async () => {
        jest.useFakeTimers();
        silent = true;
        const opened = open();
        await jest.advanceTimersByTimeAsync(3000);
        expect(await opened).toBe(true);
        const left = leave();
        await jest.advanceTimersByTimeAsync(100);
        await left;

        expect(told).toEqual(['askCopy']);
    });

    it('leaves the copy as it was when a database cannot be read', async () => {
        await open();
        bases.broken = 'iptvnator';
        await leave();

        expect(told).toEqual(['askCopy']);
    });

    it('leaves the heaviest rows out of what one message carries', async () => {
        const channels = { _id: 'b', items: 'x'.repeat(4_000_000) };
        bases.bases.set('iptvnator', accounts(ACCOUNT, channels));
        await open();
        await leave();

        expect(file).toContain('Synthetic');
        expect(file?.length).toBeLessThan(10_000);
    });
});
