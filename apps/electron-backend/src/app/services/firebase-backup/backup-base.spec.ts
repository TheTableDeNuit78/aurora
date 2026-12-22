import type Database from 'better-sqlite3';
import { backupBaseOf, backupBaseOfDrizzle } from './backup-base';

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
