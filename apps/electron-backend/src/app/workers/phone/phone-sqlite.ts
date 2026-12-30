import type BetterSqlite3 from 'better-sqlite3';

/** One statement answered by the app: its rows as arrays, or what it changed. */
export interface PhoneSqlAnswer {
    /** The columns' names; empty when the statement gives no row. */
    readonly c: readonly string[];
    readonly r: readonly (readonly unknown[])[];
    /** Rows changed by this statement, and the last row id given. */
    readonly n: number;
    readonly i: number;
}

/**
 * Asks the app to run one statement, and waits: the caller is a worker, never
 * the screen. `inside`: this statement belongs to an open transaction.
 */
export type PhoneSqlAsk = (
    sql: string,
    params: readonly unknown[],
    inside: boolean
) => PhoneSqlAnswer;

type Behavior = 'deferred' | 'immediate' | 'exclusive';

/** better-sqlite3 also takes the values as one array, by name, or as bytes: the operations never do. */
function bound(params: readonly unknown[]): unknown[] {
    return params.map((value) => {
        if (value === undefined) {
            throw new TypeError('A statement was given an undefined value');
        }
        if (value !== null && !['number', 'string'].includes(typeof value)) {
            throw new TypeError(
                'The phone can only bind numbers, strings, and null'
            );
        }
        return value;
    });
}

class PhoneStatement {
    private asArrays = false;
    private oneColumn = false;

    constructor(
        private readonly ask: (params: readonly unknown[]) => PhoneSqlAnswer,
        readonly source: string
    ) {}

    /** Rows as arrays, as `drizzle` reads them. Kept on the statement, as better-sqlite3 does. */
    raw(on = true): this {
        this.asArrays = on;
        return this;
    }

    pluck(on = true): this {
        this.oneColumn = on;
        return this;
    }

    run(...params: unknown[]): BetterSqlite3.RunResult {
        const { n, i } = this.ask(bound(params));
        return { changes: n, lastInsertRowid: i };
    }

    all(...params: unknown[]): unknown[] {
        const answer = this.ask(bound(params));
        if (this.oneColumn) return answer.r.map((row) => row[0]);
        if (this.asArrays) return answer.r as unknown[][];
        return answer.r.map((row) =>
            Object.fromEntries(answer.c.map((name, at) => [name, row[at]]))
        );
    }

    get(...params: unknown[]): unknown {
        return this.all(...params)[0];
    }

    *iterate(...params: unknown[]): IterableIterator<unknown> {
        yield* this.all(...params);
    }
}

/**
 * The PC's own database operations, unchanged, on the base the phone's app
 * keeps: what `drizzle-orm/better-sqlite3` and the operations ask of a
 * better-sqlite3 connection, each statement answered by the app. Synchronous
 * like the original, so a transaction stays one: it runs in a worker, where
 * waiting for an answer holds nothing on the screen.
 */
export class PhoneSqlite {
    private depth = 0;

    constructor(private readonly ask: PhoneSqlAsk) {}

    get inTransaction(): boolean {
        return this.depth > 0;
    }

    private one(sql: string, params: readonly unknown[]): PhoneSqlAnswer {
        return this.ask(sql, params, this.inTransaction);
    }

    prepare(sql: string): PhoneStatement {
        return new PhoneStatement((params) => this.one(sql, params), sql);
    }

    exec(sql: string): this {
        this.one(sql, []);
        return this;
    }

    pragma(text: string, options?: { simple?: boolean }): unknown {
        const statement = this.prepare(`PRAGMA ${text}`);
        return options?.simple ? statement.pluck().get() : statement.all();
    }

    /**
     * As better-sqlite3's: the whole thing or nothing, a savepoint inside
     * another one. A promise is refused: its writes would land after the end.
     */
    transaction<A extends unknown[], T>(work: (...args: A) => T) {
        const as =
            (behavior: Behavior) =>
            (...args: A): T =>
                this.whole(behavior, () => work(...args));
        return Object.assign(as('deferred'), {
            deferred: as('deferred'),
            immediate: as('immediate'),
            exclusive: as('exclusive'),
        });
    }

    private whole<T>(behavior: Behavior, work: () => T): T {
        const name = `phone_${this.depth}`;
        const outer = this.depth === 0;
        this.exec(
            outer ? `BEGIN ${behavior.toUpperCase()}` : `SAVEPOINT ${name}`
        );
        this.depth++;
        try {
            const result = work();
            if (typeof (result as PromiseLike<T> | null)?.then === 'function') {
                throw new TypeError(
                    'Transaction function cannot return a promise'
                );
            }
            this.exec(outer ? 'COMMIT' : `RELEASE ${name}`);
            return result;
        } catch (error) {
            this.undo(outer, name);
            throw error;
        } finally {
            this.depth--;
        }
    }

    /** SQLite may have undone it all by itself (a full disk): the first error is the one told. */
    private undo(outer: boolean, name: string): void {
        try {
            if (outer) {
                this.exec('ROLLBACK');
            } else {
                this.exec(`ROLLBACK TO ${name}`);
                this.exec(`RELEASE ${name}`);
            }
        } catch {
            /* nothing left to undo */
        }
    }
}
