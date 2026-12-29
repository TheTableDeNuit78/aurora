/**
 * What `backup-heard-apart.sqlite.spec.ts` plays, on SQLite with the app's
 * own tables and triggers (5-RELECTURE-TITRES-ECOUTES-F3): the `heard` branch
 * read back as the engine does (`restoreBackup`, then the check), with the
 * rest in one transaction as before, or apart. No Firebase: its branches are
 * given as they come. What was seen is printed as JSON after `RESULT`.
 */
import Database from 'better-sqlite3';
import {
    __databaseConnectionTestHooks as hooks,
    BACKUP_READ_BACK_PREFIX,
    readBackupMarks,
    writeHeardFrench,
} from '@iptvnator/shared/database';
import { HEARD_FRENCH_PREFIX } from '@iptvnator/shared/interfaces';
import { backupBaseOf } from '../backup-base';
import { seal } from '../backup-crypto';
import { readBackHeard } from '../backup-heard-apart';
import { restoreBackup } from '../backup-restore';
import { accountSegment, backupPath, hashedSegment } from '../backup-sender';
import type { BackupRemotePlaces } from '../backup-verify';

/** Before the JSON on stdout (the spec has the same). */
const RESULT = '@@heard-apart@@';
const SEP = String.fromCharCode(0x1f);
const KEY = Buffer.alloc(32, 7);
/** When Firebase dates each place. */
const AT = 1_764_705_600_000;
/** This PC's clock is late by as much (`backup-clock.ts`). */
const CLOCK_OFFSET_MS = 10;
const SESSION = {
    uid: 'uid-hugo',
    email: 'hugo@example.test',
    idToken: 'id-token',
    refreshToken: 'refresh-token',
    expiresAt: Date.now() + 3_600_000,
};

type Sqlite = Database.Database;
type Tree = Record<string, unknown>;
type Branches = Readonly<Record<string, unknown>>;

/** A title: `f`, `v`, `n` and `t` are the row's own. */
interface Title {
    readonly account?: string;
    readonly type?: string;
    readonly id: number;
    readonly v?: string;
    readonly n?: string;
    readonly t?: number;
}

const rowOf = ({ type = 'movie', id, v = 'french', n, t = 100 }: Title) => ({
    type,
    xtream_id: id,
    f: v === 'french' ? 1 : 0,
    v,
    n: n ?? `Film ${id}`,
    t,
});
const keyOf = ({ account = 'p1', type = 'movie', id }: Title): string =>
    [account, type, String(id)].join(SEP);

function openBase(verbose?: (sql: unknown) => void): Sqlite {
    const sqlite = new Database(':memory:', { verbose });
    sqlite.pragma('foreign_keys = ON');
    hooks.createTables(sqlite);
    hooks.runMigrations(sqlite);
    return sqlite;
}

function addAccount(sqlite: Sqlite, id: string, server = '', user = ''): void {
    sqlite
        .prepare(
            "INSERT INTO playlists (id, name, type, serverUrl, username) VALUES (?, ?, 'xtream', ?, ?)"
        )
        .run(id, id, server, user);
}

/** Titles the listening of this PC read; `sent`: no mark is left of them. */
function heardHere(sqlite: Sqlite, titles: readonly Title[], sent = true) {
    for (const title of titles) {
        const { type, f, v, n, t } = rowOf(title);
        const entry = { f: f === 1, v, n, t };
        writeHeardFrench(sqlite, title.account ?? 'p1', [
            [`${type}:${title.id}`, entry as never],
        ]);
    }
    if (sent) sqlite.exec('DELETE FROM backup_outbox');
}

/** The `heard` branch as Firebase holds it; `place`: what stands there instead. */
function heardBranch(
    titles: readonly (Title & { readonly place?: unknown })[]
): Tree {
    const branch: Tree = {};
    for (const title of titles) {
        const key = keyOf(title);
        const path = backupPath({ kind: 'heard', key }) ?? '';
        const [, account, type, id] = path.split('/');
        const byType = (branch[account] ??= {}) as Record<string, Tree>;
        (byType[type] ??= {})[id] = title.place ?? {
            v: rowOf(title),
            at: AT,
            by: 'pc-2',
        };
    }
    return branch;
}

/** One read-back: with the rest (as before), or apart. */
async function readBack(
    sqlite: Sqlite,
    branches: Branches,
    { apart, pause }: { apart: boolean; pause?: () => Promise<void> }
) {
    const told = { heard: 0, kinds: [] as string[] };
    const errors: string[] = [];
    const places: BackupRemotePlaces[] = [];
    const base = backupBaseOf(
        sqlite,
        undefined,
        () => (told.heard += 1),
        (kinds) => told.kinds.push(...kinds),
        (request) => readBackHeard(sqlite, request, pause)
    );
    const { readBackHeard: readHeard, verify } = base;
    if (readHeard === undefined || verify === undefined)
        throw new Error('the base reads nothing back');
    const outcome = await restoreBackup({
        client: {
            read: async (session, path) => ({
                session,
                value: (branches[path[2]] ?? null) as never,
            }),
            readBytes: async (session, path) => ({
                session,
                bytes: new TextEncoder().encode(
                    JSON.stringify(branches[path[2]] ?? null)
                ),
            }),
        },
        session: SESSION,
        key: KEY,
        localAccountIds: base.localAccountIds,
        localKeys: base.localKeys,
        apply: (items) => base.apply(items, CLOCK_OFFSET_MS),
        heardApart: apart
            ? async (json, ties) =>
                  (await readHeard(json, ties, CLOCK_OFFSET_MS)).result
            : undefined,
        onLocalError: (error) =>
            errors.push(error instanceof Error ? error.message : 'failed'),
        onPlaces: (read) => places.push(read),
    });
    for (const read of places) verify(read, apart ? ['heard'] : []);
    return { outcome, errors, told };
}

/** All a read-back of the titles heard leaves in the base. */
function seen(sqlite: Sqlite) {
    const state = (prefix: string) =>
        sqlite
            .prepare(
                `SELECT key, value FROM app_state WHERE key LIKE '${prefix}%' ORDER BY key`
            )
            .all() as { key: string; value: string }[];
    return {
        rows: sqlite
            .prepare(
                "SELECT playlist_id || ':' || type || ':' || xtream_id AS title, f, v, n, t FROM heard_french ORDER BY playlist_id, type, xtream_id"
            )
            .all() as { title: string }[],
        shown: Object.fromEntries(
            state(HEARD_FRENCH_PREFIX).map(({ key, value }) => [
                key.slice(HEARD_FRENCH_PREFIX.length),
                Object.keys(JSON.parse(value) as Tree),
            ])
        ),
        marks: readBackupMarks(sqlite, 10_000)
            .filter((mark) => mark.kind === 'heard')
            .map((mark) => `${mark.op} ${mark.key.split(SEP).join(':')}`)
            .sort(),
        dated: state(`${BACKUP_READ_BACK_PREFIX}heard`).length === 1,
    };
}

/**
 * Every answer a title can get, in one read-back: p1 has titles of its own,
 * p2 was deleted on the other PC, p3 has the provider of an account deleted
 * there, « old », and p9 is on neither.
 */
async function everyAnswer(apart: boolean) {
    const sqlite = openBase();
    addAccount(sqlite, 'p1');
    addAccount(sqlite, 'p2');
    addAccount(sqlite, 'p3', 'http://Provider.Test:8080/', 'hugo-user');
    heardHere(sqlite, [
        { id: 1 },
        { id: 2, t: 300 },
        { id: 3, v: 'other' },
        { id: 4 },
        { id: 5 },
        { id: 6 },
        { id: 13 },
        { id: 14, v: 'other' },
        { id: 16 },
        { id: 15, type: 'series', v: 'unknown' },
        { id: 10, account: 'p2' },
    ]);
    // A title this base refuses to write.
    sqlite.exec(
        "CREATE TRIGGER refuse_17 BEFORE INSERT ON heard_french WHEN NEW.xtream_id = 17 BEGIN SELECT RAISE(ABORT, 'refused'); END"
    );
    // Changed here, not sent yet: after Firebase's date, once the clock's
    // gap is added, or long before it.
    const mark = sqlite.prepare(
        "INSERT INTO backup_outbox (kind, item_key, op, changed_at) VALUES ('heard', ?, 'put', ?)"
    );
    mark.run(keyOf({ id: 4 }), AT + 5);
    mark.run(keyOf({ id: 5 }), AT - 5);
    mark.run(keyOf({ id: 16 }), AT - 500);
    // Of the account gone: Firebase's title, given to p3, replaces it.
    mark.run(keyOf({ id: 12, account: 'old' }), AT - 500);
    const link = hashedSegment('old');
    const branches: Branches = {
        accounts: {
            [accountSegment('p2')]: { deleted: true, at: AT + 10 },
            [accountSegment('old')]: { deleted: true, at: AT + 10 },
        },
        'heard-links': {
            [link]: {
                v: seal(
                    { id: 'old', p: `provider.test:8080${SEP}hugo-user` },
                    KEY,
                    `heard-links/${link}`
                ),
                at: AT,
            },
        },
        heard: heardBranch([
            { id: 1 },
            { id: 2, t: 200, v: 'other' },
            { id: 3, t: 200, n: 'Été à Nîmes — « œuvre »' },
            { id: 4, t: 200, v: 'other' },
            { id: 5, t: 200, v: 'other' },
            { id: 6, place: { deleted: true, at: AT } },
            { id: 7 },
            { id: 8, v: 'maybe' },
            { id: 9, place: { v: rowOf({ id: 9 }) } },
            { id: 14, t: 50 },
            { id: 16, t: 200, v: 'other' },
            { id: 17 },
            { id: 15, type: 'series', v: 'unknown' },
            { id: 10, account: 'p2', t: 200 },
            { id: 11, account: 'p9' },
            { id: 12, account: 'old' },
            // Given to p3 by the link, then met at p3's own place: the same,
            // so nothing to send.
            { id: 18, account: 'old' },
            { id: 18, account: 'p3' },
        ]),
    };
    const read = await readBack(sqlite, branches, { apart });
    const { heard, kinds } = read.told;
    return {
        outcome: read.outcome,
        toldHeard: heard > 0 && kinds.includes('heard'),
        ...seen(sqlite),
    };
}

const titles = (count: number): Title[] =>
    Array.from({ length: count }, (_, i) => ({
        id: i + 1,
        v: i % 2 === 0 ? 'french' : 'other',
    }));

/** Every title already here, as each week: what SQLite is asked. */
async function sameTitles(count: number) {
    const ran: unknown[] = [];
    const sqlite = openBase((sql) => ran.push(sql));
    addAccount(sqlite, 'p1');
    heardHere(sqlite, titles(count));
    const branches = { heard: heardBranch(titles(count)) };
    ran.length = 0;
    const read = await readBack(sqlite, branches, { apart: true });
    return {
        statements: ran.length,
        unchanged: read.outcome.unchanged,
        told: read.told,
        marks: seen(sqlite).marks,
        dated: seen(sqlite).dated,
    };
}

/** A new PC: `count` titles to write, what each pause finds. */
async function newPc(
    count: number,
    { atPause, wait }: { atPause?: (n: number) => void; wait?: true } = {}
) {
    const sqlite = openBase();
    addAccount(sqlite, 'p1');
    sqlite.exec('DELETE FROM backup_outbox');
    let prepared = 0;
    const prepare = sqlite.prepare.bind(sqlite) as Sqlite['prepare'];
    sqlite.prepare = ((sql: string) => {
        prepared += 1;
        return prepare(sql);
    }) as Sqlite['prepare'];
    const branches = { heard: heardBranch(titles(count)) };
    const pauses: { open: boolean; rows: number; dated: boolean }[] = [];
    const pause = async () => {
        const { rows, dated } = seen(sqlite);
        pauses.push({ open: !sqlite.inTransaction, rows: rows.length, dated });
        atPause?.(pauses.length);
    };
    const read = () => {
        prepared = 0;
        return readBack(sqlite, branches, {
            apart: true,
            pause: wait ? undefined : pause,
        });
    };
    return { sqlite, pauses, read, prepared: () => prepared };
}

const STEPS: Record<string, () => Promise<unknown>> = {
    everyAnswer: async () => ({
        together: await everyAnswer(false),
        apart: await everyAnswer(true),
    }),
    sameTitles: async () => ({
        few: await sameTitles(4),
        many: await sameTitles(450),
    }),
    /** The listening of this PC reads title 300 between two slices. */
    changedMeanwhile: async () => {
        const pc = await newPc(450, {
            atPause: (n) => {
                if (n !== 1) return;
                const later = { id: 300, v: 'unknown', n: 'Relu ici', t: 900 };
                heardHere(pc.sqlite, [later], false);
            },
        });
        const { outcome } = await pc.read();
        const { rows, marks, dated } = seen(pc.sqlite);
        const title = rows.find((row) => row.title === 'p1:movie:300');
        return { outcome, pauses: pc.pauses, title, marks, dated };
    },
    /** Never one per title: few statements prepared, 1 title or 450. */
    preparedOnce: async () => {
        const prepared: number[] = [];
        let waits: (number | undefined)[] = [];
        const later = globalThis.setTimeout;
        globalThis.setTimeout = ((run: () => void, ms?: number) => {
            waits.push(ms);
            return later(run, ms);
        }) as typeof setTimeout;
        for (const count of [1, 450]) {
            const pc = await newPc(count, { wait: true });
            waits = [];
            await pc.read();
            // seen() was never called: only the read-back prepared.
            prepared.push(pc.prepared());
        }
        globalThis.setTimeout = later;
        return { prepared, waits };
    },
    /** The app closed at the second pause, then the next start. */
    cut: async () => {
        const pc = await newPc(450, {
            atPause: (n) => {
                if (n === 2) throw new Error('closed');
            },
        });
        const first = await pc.read();
        const between = seen(pc.sqlite);
        const again = await pc.read();
        const end = seen(pc.sqlite);
        return {
            first: { error: first.outcome.error, errors: first.errors },
            between: { ...between, rows: between.rows.length },
            again: again.outcome,
            end: {
                rows: end.rows.length,
                shown: end.shown['p1']?.length,
                marks: end.marks,
                dated: end.dated,
            },
        };
    },
};

async function main(): Promise<void> {
    console.log = () => undefined;
    const out: Record<string, unknown> = {};
    for (const [name, step] of Object.entries(STEPS)) out[name] = await step();
    process.stdout.write(`${RESULT}${JSON.stringify(out)}\n`);
}

main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack : error}\n`);
    process.exit(1);
});
