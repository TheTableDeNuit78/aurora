import { PHONE_TMDB_BASE, TmdbCacheEntry } from '@iptvnator/shared/interfaces';
import { PHONE_TMDB_ROOM } from './phone-tmdb-sheets';
import { TmdbCacheService } from './tmdb-cache.service';

/** PWA path only — window.electron is undefined in the jsdom environment */
describe('TmdbCacheService (in-memory LRU)', () => {
    let service: TmdbCacheService;

    const entry = (lookupKey: string): TmdbCacheEntry => ({
        mediaType: 'movie',
        lookupKey,
        language: 'en-US',
        tmdbId: 1,
        payload: '{}',
    });

    beforeEach(() => {
        // No Angular DI dependencies — instantiate directly (the services
        // Jest target has no @angular/core/testing available)
        service = new TmdbCacheService();
    });

    it('stores and returns entries with a fetchedAt stamp', async () => {
        await service.set(entry('id:1'));
        const cached = await service.get('movie', 'id:1', 'en-US');
        expect(cached?.lookupKey).toBe('id:1');
        expect(cached?.fetchedAt).toBeDefined();
    });

    it('evicts the least recently used entry beyond the ceiling', async () => {
        for (let i = 0; i < 300; i++) {
            await service.set(entry(`id:${i}`));
        }
        // Touch the oldest entry so it becomes the most recently used
        await service.get('movie', 'id:0', 'en-US');

        await service.set(entry('id:300'));

        // id:0 was touched and survives; id:1 was the true LRU and is gone
        await expect(
            service.get('movie', 'id:0', 'en-US')
        ).resolves.not.toBeNull();
        await expect(service.get('movie', 'id:1', 'en-US')).resolves.toBeNull();
        await expect(
            service.get('movie', 'id:300', 'en-US')
        ).resolves.not.toBeNull();
    });

    it('does not grow when overwriting the same key', async () => {
        for (let i = 0; i < 5; i++) {
            await service.set(entry('id:same'));
        }
        const cached = await service.get('movie', 'id:same', 'en-US');
        expect(cached?.lookupKey).toBe('id:same');
    });

    describe('stats and clearing (PWA path)', () => {
        it('counts entries and ENCODED payload bytes', async () => {
            // String.length would report 3 for a 6-byte Cyrillic payload
            await service.set({ ...entry('id:1'), payload: '"да"' });

            const stats = await service.getStats();
            expect(stats?.entries).toBe(1);
            expect(stats?.bytes).toBe(new TextEncoder().encode('"да"').length);
        });

        it('clears the map and reports how many entries went', async () => {
            await service.set(entry('id:1'));
            await service.set(entry('id:2'));

            await expect(service.clear()).resolves.toBe(2);
            await expect(service.getStats()).resolves.toEqual({
                entries: 0,
                bytes: 0,
            });
        });

        it('drops a write that was in flight when the cache was cleared', async () => {
            // Otherwise the late write silently restores exactly the data
            // the user just asked to remove
            const pending = service.set(entry('id:late'));
            await service.clear();
            await pending;

            await expect(
                service.get('movie', 'id:late', 'en-US')
            ).resolves.toBeNull();
        });
    });
});

describe('TmdbCacheService (Electron bridge)', () => {
    const entry = (lookupKey: string): TmdbCacheEntry => ({
        mediaType: 'movie',
        lookupKey,
        language: 'en-US',
        tmdbId: 1,
        payload: '{}',
    });

    interface ElectronStub {
        dbGetTmdbMetadata: jest.Mock;
        dbSetTmdbMetadata: jest.Mock;
        dbGetTmdbCacheStats?: jest.Mock;
        dbClearTmdbMetadata?: jest.Mock;
    }

    let electron: ElectronStub;

    /** Resolves the next dbSetTmdbMetadata call on demand */
    let releaseWrite: () => void;

    beforeEach(() => {
        releaseWrite = () => undefined;
        electron = {
            dbGetTmdbMetadata: jest.fn().mockResolvedValue(null),
            dbSetTmdbMetadata: jest.fn(
                () =>
                    new Promise<void>((resolve) => {
                        releaseWrite = resolve;
                    })
            ),
            dbGetTmdbCacheStats: jest
                .fn()
                .mockResolvedValue({ entries: 3, bytes: 90 }),
            dbClearTmdbMetadata: jest.fn().mockResolvedValue({ deleted: 3 }),
        };
        (window as unknown as { electron: unknown }).electron = electron;
    });

    afterEach(() => {
        delete (window as unknown as { electron?: unknown }).electron;
    });

    it('waits for an in-flight write instead of re-clearing after it', async () => {
        const service = new TmdbCacheService();
        const pending = service.set(entry('id:late'));

        const cleared = service.clear();
        // The clear must not reach SQLite before the write it has to remove
        await Promise.resolve();
        expect(electron.dbClearTmdbMetadata).not.toHaveBeenCalled();

        releaseWrite();
        await pending;
        await expect(cleared).resolves.toBe(3);
        expect(electron.dbClearTmdbMetadata).toHaveBeenCalledTimes(1);
    });

    // 5-FICHES-TMDB-SANS-ATTENDRE-LA-BASE-F4: no client waits for the write.
    it('gives back a row still on its way to SQLite, then asks SQLite again', async () => {
        const service = new TmdbCacheService();
        const pending = service.set(entry('id:landing'));

        const read = await service.get('movie', 'id:landing', 'en-US');
        expect(read?.payload).toBe('{}');
        expect(service.isFresh(read, 60_000)).toBe(true);
        expect(electron.dbGetTmdbMetadata).not.toHaveBeenCalled();

        releaseWrite();
        await pending;
        await service.get('movie', 'id:landing', 'en-US');
        expect(electron.dbGetTmdbMetadata).toHaveBeenCalledTimes(1);
    });

    it('keeps rows written after the clear', async () => {
        const service = new TmdbCacheService();
        await service.clear();

        const pending = service.set(entry('id:fresh'));
        releaseWrite();
        await pending;

        // A second clear here would delete data the user never asked to lose
        expect(electron.dbClearTmdbMetadata).toHaveBeenCalledTimes(1);
    });

    it('lands a write that starts during the clear after the delete', async () => {
        const service = new TmdbCacheService();
        const order: string[] = [];
        electron.dbClearTmdbMetadata = jest.fn(async () => {
            order.push('clear');
            return { deleted: 3 };
        });

        const first = service.set(entry('id:before'));
        const cleared = service.clear();

        // Starts while the clear is waiting on the first write — without
        // serialization its row would reach SQLite before the delete
        const second = service.set(entry('id:during'));
        electron.dbSetTmdbMetadata.mockImplementation(async () => {
            order.push('write');
        });

        releaseWrite();
        await Promise.all([first, cleared, second]);

        expect(order).toEqual(['clear', 'write']);
    });

    // C144 a: the cards' French names go with the rows, at once.
    it('counts each clear that reached SQLite, and no failed one', async () => {
        const service = new TmdbCacheService();
        expect(service.clears()).toBe(0);
        await service.clear();
        expect(service.clears()).toBe(1);
        electron.dbClearTmdbMetadata = jest
            .fn()
            .mockRejectedValue(new Error('busy'));
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        await expect(service.clear()).resolves.toBeNull();
        expect(service.clears()).toBe(1);
        warn.mockRestore();
    });

    it('reports an unsupported shell instead of the empty renderer map', async () => {
        // Newer renderer, older preload: rows are in SQLite but out of reach
        delete electron.dbGetTmdbCacheStats;
        delete electron.dbClearTmdbMetadata;
        const service = new TmdbCacheService();

        await expect(service.getStats()).resolves.toBeNull();
        await expect(service.clear()).resolves.toBeNull();
    });
});

/**
 * As much of IndexedDB as the phone's sheets ask for: kept from one opening of
 * the page to the next, each transaction whole and in its turn.
 */
class PhoneIndexedDb {
    readonly rows: Record<string, Map<string, unknown>> = {};
    /** The phone has no room left: every write is given up. */
    full = false;
    opened = 0;

    open(name: string) {
        expect(name).toBe(PHONE_TMDB_BASE);
        this.opened++;
        const request: Record<string, unknown> = {
            result: {
                createObjectStore: (store: string) =>
                    (this.rows[store] = new Map()),
                transaction: (_stores: unknown, mode?: string) =>
                    this.transaction(mode),
            },
        };
        const isNew = !Object.keys(this.rows).length;
        setTimeout(() => {
            if (isNew) (request['onupgradeneeded'] as () => void)();
            (request['onsuccess'] as () => void)();
        });
        return request;
    }

    private transaction(mode?: string) {
        const asked: (() => void)[] = [];
        const ask = (answer: () => unknown) => {
            const request: { result?: unknown } = {};
            asked.push(() => (request.result = answer()));
            return request;
        };
        const transaction = {
            oncomplete: () => undefined,
            onabort: () => undefined,
            objectStore: (name: string) => {
                const rows = this.rows[name];
                const keys = () => [...rows.keys()].sort();
                return {
                    get: (key: string) => ask(() => rows.get(key)),
                    put: (row: object, key: string) =>
                        ask(() => rows.set(key, { ...row })),
                    delete: (key: string) => ask(() => rows.delete(key)),
                    clear: () => ask(() => rows.clear()),
                    getAllKeys: () => ask(keys),
                    getAll: () => ask(() => keys().map((key) => rows.get(key))),
                };
            },
        };
        setTimeout(() => {
            if (this.full && mode === 'readwrite') return transaction.onabort();
            for (const answer of asked) answer();
            transaction.oncomplete();
        });
        return transaction;
    }
}

describe('TmdbCacheService (the phone app, APK-MOBILE.md 4.9)', () => {
    const page = globalThis as { AuroraPhone?: unknown; indexedDB?: unknown };
    let base: PhoneIndexedDb;

    const sheet = (lookupKey: string, payload = '{}'): TmdbCacheEntry => ({
        mediaType: 'movie',
        lookupKey,
        language: 'fr-FR',
        tmdbId: 1,
        payload,
    });
    const read = (service: TmdbCacheService, lookupKey: string) =>
        service.get('movie', lookupKey, 'fr-FR');
    /** The page opened anew: what was only in its memory is gone. */
    const reopen = () => new TmdbCacheService();

    beforeEach(() => {
        page.AuroraPhone = { tell: () => undefined };
        page.indexedDB = base = new PhoneIndexedDb();
    });

    afterEach(() => {
        delete page.AuroraPhone;
        delete page.indexedDB;
        jest.restoreAllMocks();
    });

    it('gives a sheet back at the next opening, with the day TMDB gave it', async () => {
        const first = reopen();
        await first.set(sheet('id:1', '{"title":"été"}'));
        const given = await read(first, 'id:1');

        const next = await read(reopen(), 'id:1');
        expect(next).toEqual({
            ...sheet('id:1', '{"title":"été"}'),
            fetchedAt: given?.fetchedAt,
        });
        await expect(read(reopen(), 'id:2')).resolves.toBeNull();
    });

    it('keeps nothing in a browser', async () => {
        delete page.AuroraPhone;
        await reopen().set(sheet('id:1'));
        await expect(read(reopen(), 'id:1')).resolves.toBeNull();
        expect(base.opened).toBe(0);
    });

    it('lets the oldest go when they weigh too much together', async () => {
        const heavy = 'x'.repeat(PHONE_TMDB_ROOM * 0.4);
        const now = jest.spyOn(Date, 'now');
        let day = 0;
        /** Another opening, a day for each sheet; then what the phone holds. */
        const keep = async (...keys: string[]) => {
            const service = reopen();
            for (const key of keys) {
                now.mockReturnValue(++day);
                await service.set(sheet(key, heavy));
            }
            // A sheet and its weight go together.
            return Object.values(base.rows).map((rows) =>
                [...rows.keys()].map((key) => key.slice(-4)).sort()
            );
        };
        await keep('id:z', 'id:a');
        // Asked for again, « z » is newer than « a ».
        const second = ['id:c', 'id:z'];
        expect(await keep('id:z', 'id:c')).toEqual([second, second]);
        const third = ['id:c', 'id:d'];
        expect(await keep('id:d')).toEqual([third, third]);

        await expect(read(reopen(), 'id:z')).resolves.toBeNull();
        const kept = await read(reopen(), 'id:c');
        expect(kept?.payload).toHaveLength(heavy.length);
    });

    it('counts and empties what earlier openings kept', async () => {
        const first = reopen();
        await first.set(sheet('id:1', '"é"'));
        await first.set({ ...sheet('title:none'), payload: null });

        const service = reopen();
        await expect(service.getStats()).resolves.toEqual({
            entries: 2,
            bytes: 4,
        });
        await expect(service.clear()).resolves.toBe(2);
        // The cards' names were among them (4.32).
        expect(service.clears()).toBe(1);
        await expect(service.getStats()).resolves.toEqual({
            entries: 0,
            bytes: 0,
        });
        expect(Object.values(base.rows).map(({ size }) => size)).toEqual([
            0, 0,
        ]);
    });

    it('empties a sheet still on its way with the others', async () => {
        const service = reopen();
        const pending = service.set(sheet('id:late'));
        await service.clear();
        await pending;

        // Nor does the page that emptied them give it back from its memory.
        await expect(read(service, 'id:late')).resolves.toBeNull();
        await expect(read(reopen(), 'id:late')).resolves.toBeNull();
    });

    it('does without what the phone has no room for, then keeps again', async () => {
        const service = reopen();
        base.full = true;
        await service.set(sheet('id:1'));
        await expect(read(service, 'id:1')).resolves.not.toBeNull();
        await expect(service.getStats()).resolves.toEqual({
            entries: 0,
            bytes: 0,
        });
        await expect(service.clear()).resolves.toBeNull();
        expect(service.clears()).toBe(0);

        base.full = false;
        await service.set(sheet('id:2'));
        await expect(read(reopen(), 'id:1')).resolves.toBeNull();
        await expect(read(reopen(), 'id:2')).resolves.not.toBeNull();
    });

    it('says the cache cannot be read when its database does not open', async () => {
        page.indexedDB = {
            open: () => {
                throw new Error('refused');
            },
        };
        const service = reopen();
        await service.set(sheet('id:1'));
        await expect(read(service, 'id:1')).resolves.not.toBeNull();
        await expect(read(service, 'id:2')).resolves.toBeNull();
        await expect(service.getStats()).resolves.toBeNull();
        await expect(service.clear()).resolves.toBeNull();

        // Tried again each time: it may open now.
        page.indexedDB = base;
        await service.set(sheet('id:3'));
        await expect(read(reopen(), 'id:3')).resolves.not.toBeNull();
    });

    it('does not wait for a database that never answers', async () => {
        jest.useFakeTimers();
        page.indexedDB = { open: () => ({}) };
        const answered = jest.fn();
        void read(reopen(), 'id:1').then(answered);
        await jest.advanceTimersByTimeAsync(10_000);
        jest.useRealTimers();

        expect(answered).toHaveBeenCalledWith(null);
    });
});
