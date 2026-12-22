import type Database from 'better-sqlite3';
import type {
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import { backupBaseOf, backupBaseOfDrizzle } from './backup-base';

const mockApply = jest.fn();
const mockReadSettings = jest.fn();
const mockTakenBack = jest.fn();

// `apply`'s rows are tried in the base library: here, only its way out (the
// kinds written, after the commit) is played; the rest is the library's own.
jest.mock('@iptvnator/shared/database', () => ({
    ...jest.requireActual<Record<string, unknown>>(
        '@iptvnator/shared/database'
    ),
    applyBackupItems: (...args: unknown[]) => mockApply(...args),
    readMirroredAppSettings: (...args: unknown[]) => mockReadSettings(...args),
    refreshTakenBackHeardFrench: (...args: unknown[]) => mockTakenBack(...args),
}));

/**
 * The backup's way into the base: the base library's functions on the
 * connection under the app's drizzle. The SQL itself is tried in the base
 * library; here, what reaches the connection.
 */

interface Prepared {
    readonly sql: string;
    readonly args: unknown[];
}

/** A table whose read fails (the base busy). */
const FAILS: unknown[] = [];

function stubConnection(rows: Record<string, unknown[]>) {
    const prepared: Prepared[] = [];
    const sqlite = {
        prepare: (sql: string) => ({
            all: (...args: unknown[]) => {
                prepared.push({ sql, args });
                const table = Object.keys(rows).find((name) =>
                    sql.includes(name)
                );
                if (table !== undefined && rows[table] === FAILS)
                    throw new Error('SQLITE_BUSY');
                return table === undefined ? [] : rows[table];
            },
            run: (...args: unknown[]) => {
                prepared.push({ sql, args });
                return { changes: 1 };
            },
        }),
        // The check's IMMEDIATE transaction: the function, run at once.
        transaction: (run: () => unknown) =>
            Object.assign(() => run(), { immediate: () => run() }),
    };
    return { sqlite: sqlite as unknown as Database.Database, prepared };
}

describe('backupBaseOf', () => {
    it('reads the oldest marks of the queue, the limit given to SQLite', () => {
        const { sqlite, prepared } = stubConnection({
            backup_outbox: [
                {
                    kind: 'position',
                    key: 'k',
                    op: 'put',
                    changedAt: 5,
                    seq: 1,
                },
            ],
        });
        const marks = backupBaseOf(sqlite).readMarks(200);
        expect(marks).toEqual([
            { kind: 'position', key: 'k', op: 'put', changedAt: 5, seq: 1 },
        ]);
        expect(prepared).toHaveLength(1);
        expect(prepared[0].sql).toContain('backup_outbox');
        expect(prepared[0].args).toEqual([200]);
    });

    it('gives the ids of the accounts on this PC, text ids only', () => {
        const { sqlite } = stubConnection({
            playlists: [{ id: 'acc-1' }, { id: 'acc-2' }, { id: null }],
        });
        expect(backupBaseOf(sqlite).localAccountIds()).toEqual([
            'acc-1',
            'acc-2',
        ]);
    });

    it('checks every kind but the branches not read back this time (C298 b)', () => {
        const { sqlite, prepared } = stubConnection({});
        const base = backupBaseOf(sqlite);
        // The table's whole name: `heard_french_link` (C347 b) is another one.
        const reads = (table: string): boolean =>
            prepared.some((query) =>
                new RegExp(`\\b${table}\\b`).test(query.sql)
            );

        expect(base.verify?.(new Map(), ['heard'])).toBe(0);
        expect(reads('heard_french')).toBe(false);
        expect(reads('favorites')).toBe(true);
        expect(reads('playlists')).toBe(true);

        prepared.length = 0;
        expect(base.verify?.(new Map(), [])).toBe(0);
        expect(reads('heard_french')).toBe(true);
        expect(reads('favorites')).toBe(true);
    });

    it('keeps the date of the branches read now and then only once their check worked (C298 b)', () => {
        const dates = (prepared: Prepared[]): unknown[] =>
            prepared
                .filter((query) =>
                    query.sql.startsWith('INSERT INTO app_state')
                )
                .map((query) => query.args[0]);

        const read = stubConnection({});
        backupBaseOf(read.sqlite).verify?.(new Map(), []);
        expect(dates(read.prepared)).toEqual(['aurora:backup:read-back:heard']);

        const skipped = stubConnection({});
        backupBaseOf(skipped.sqlite).verify?.(new Map(), ['heard']);
        expect(dates(skipped.prepared)).toEqual([]);

        const failed = stubConnection({ favorites: FAILS });
        expect(() =>
            backupBaseOf(failed.sqlite).verify?.(new Map(), [])
        ).toThrow('SQLITE_BUSY');
        expect(dates(failed.prepared)).toEqual([]);
    });
});

describe('backupBaseOfDrizzle', () => {
    it('takes the connection drizzle keeps as $client', () => {
        const { sqlite } = stubConnection({ playlists: [{ id: 'acc-1' }] });
        const base = backupBaseOfDrizzle({ $client: sqlite });
        expect(base.localAccountIds()).toEqual(['acc-1']);
    });

    it('refuses a base without a SQLite connection, instead of failing later', () => {
        expect(() => backupBaseOfDrizzle({})).toThrow(
            'the base has no SQLite connection'
        );
        expect(() => backupBaseOfDrizzle(null)).toThrow(
            'the base has no SQLite connection'
        );
    });
});

/**
 * 3R-FIREBASE-PAGE-PREVENUE: each `apply` that wrote tells the windows the
 * kinds it wrote, once, after its commit; never one that wrote nothing.
 */
describe('backupBaseOf tells the kinds an apply wrote (3R-FIREBASE-PAGE-PREVENUE)', () => {
    const FAVORITE: RemoteBackupItem = {
        kind: 'favorite',
        key: 'acc-1:movie:42',
        at: 5,
    };
    const POSITION: RemoteBackupItem = {
        kind: 'position',
        key: 'acc-1:movie:42',
        at: 6,
    };

    /**
     * `applyBackupItems` that wrote these items: the kinds go to its callback
     * once, only when one was written (`backup-restore-items.ts:468-469`).
     */
    function writes(
        written: readonly RemoteBackupItem[],
        unchanged = 0
    ): BackupRestoreResult {
        const result: BackupRestoreResult = {
            applied: written.length,
            kept: 0,
            waiting: 0,
            unchanged,
            ignored: 0,
            failed: 0,
        };
        mockApply.mockImplementation(
            (
                _db: unknown,
                _items: unknown,
                onAppliedKinds?: (kinds: ReadonlySet<string>) => void
            ) => {
                const kinds = new Set(written.map((item) => item.kind));
                if (kinds.size > 0) onAppliedKinds?.(kinds);
                return result;
            }
        );
        return result;
    }

    beforeEach(() => {
        mockApply.mockReset();
        mockReadSettings.mockReset();
        mockTakenBack.mockReset();
        mockTakenBack.mockReturnValue([]);
    });

    it('tells the kinds written once, after the apply that wrote them', () => {
        const { sqlite } = stubConnection({});
        const onApplied = jest.fn<void, [ReadonlySet<string>]>();
        const written = writes([FAVORITE, POSITION]);

        const base = backupBaseOf(sqlite, undefined, undefined, onApplied);
        expect(base.apply([FAVORITE, POSITION])).toBe(written);

        expect(mockApply).toHaveBeenCalledTimes(1);
        expect(mockApply.mock.calls[0][0]).toBe(sqlite);
        expect(onApplied).toHaveBeenCalledTimes(1);
        expect([...onApplied.mock.calls[0][0]].sort()).toEqual([
            'favorite',
            'position',
        ]);
    });

    it('tells them as well through the drizzle base the app makes', () => {
        const { sqlite } = stubConnection({});
        const onApplied = jest.fn<void, [ReadonlySet<string>]>();
        writes([POSITION]);

        backupBaseOfDrizzle(
            { $client: sqlite },
            undefined,
            undefined,
            onApplied
        ).apply([POSITION]);

        expect(onApplied).toHaveBeenCalledTimes(1);
        expect([...onApplied.mock.calls[0][0]]).toEqual(['position']);
    });

    it('never tells an apply that wrote nothing (all unchanged)', () => {
        const { sqlite } = stubConnection({});
        const onApplied = jest.fn<void, [ReadonlySet<string>]>();
        const written = writes([], 2);

        const base = backupBaseOf(sqlite, undefined, undefined, onApplied);
        expect(base.apply([FAVORITE, POSITION])).toBe(written);

        expect(onApplied).not.toHaveBeenCalled();
    });

    it('gives the apply its result even when telling throws', () => {
        const { sqlite } = stubConnection({});
        const onApplied = jest.fn<void, [ReadonlySet<string>]>(() => {
            throw new Error('no window to tell');
        });
        writes([FAVORITE, POSITION]);

        const result = backupBaseOf(
            sqlite,
            undefined,
            undefined,
            onApplied
        ).apply([FAVORITE, POSITION]);

        expect(onApplied).toHaveBeenCalledTimes(1);
        expect(result.applied).toBe(2);
    });

    it('without it, the apply is as before', () => {
        const { sqlite } = stubConnection({});
        const written = writes([FAVORITE]);
        expect(backupBaseOf(sqlite).apply([FAVORITE])).toBe(written);
        expect(backupBaseOfDrizzle({ $client: sqlite }).apply([FAVORITE])).toBe(
            written
        );
    });

    it('still tells the settings and the lists as before, each once', () => {
        const { sqlite } = stubConnection({});
        const settings = { theme: 'dark' };
        mockReadSettings.mockReturnValue(settings);
        const onSettings = jest.fn<void, [Record<string, unknown>]>();
        const onHeard = jest.fn<void, []>();
        const onApplied = jest.fn<void, [ReadonlySet<string>]>();
        writes([
            { kind: 'setting', key: 'theme', at: 7 },
            { kind: 'category', key: 'acc-1:vod:3', at: 7 },
            FAVORITE,
        ]);

        backupBaseOf(sqlite, onSettings, onHeard, onApplied).apply([]);

        expect(onSettings).toHaveBeenCalledTimes(1);
        expect(onSettings).toHaveBeenCalledWith(settings);
        expect(onHeard).toHaveBeenCalledTimes(1);
        expect(onApplied).toHaveBeenCalledTimes(1);
        expect([...onApplied.mock.calls[0][0]].sort()).toEqual([
            'category',
            'favorite',
            'setting',
        ]);
    });
});
