/**
 * 3R-FIREBASE-COURSE-DEUX-PC: the race of 3R-FIREBASE-ENVOI-COURSE, played by
 * two PCs (each step its own Electron-as-Node process on its own base,
 * `testing/backup-two-pcs-race-scenarios.ts`, as in
 * `backup-two-pcs-listen.sqlite.spec.ts`). A's send of an older position
 * leaves first and is held on the way by A's relay (`holdWrites`); B writes
 * the same place newer and sends it first; A's send lands last, over it. The
 * PCs that hold B's newer place put it back — B's date, B's PC, B's bytes —
 * once each at most, and Firebase, B and A all end on it.
 *
 * Until now the put-back was proved by one process only (`backup-listen.spec.ts`,
 * `backup-listen-newest.spec.ts`); the two-PC listening spec never raced: A
 * had heard B's newer date, so its older change never left.
 */
import { execFile, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';
import {
    startFakeFirebaseStream,
    type FakeFirebaseStream,
} from './testing/fake-firebase-stream';

const RESULT = '@@two-pcs@@';
const READY = '@@two-pcs-ready@@';
const STEP_LIMIT_MS = 120_000;
/** The film both PCs watch (`backup-two-pcs-race-scenarios.ts`). */
const RACED = 5101;
/** Under the REST client's 15 s: A's held send must not time out. */
const HOLD_LIMIT_MS = 10_000;

type PcName = 'a' | 'b';

interface Step<T> {
    readonly child: ChildProcess;
    readonly ready: Promise<void>;
    readonly done: Promise<T>;
}

type Positions = { id: number; seconds: number }[];

interface Raced {
    /** Where Firebase holds it: `users/<uid>/…`. */
    readonly path: string;
    /** The place, whole: `v`, its date, its PC. */
    readonly place: Record<string, unknown>;
}

/** The raced film's place in Firebase. */
function findRaced(node: unknown, at: string[] = []): Raced | undefined {
    if (typeof node !== 'object' || node === null) return undefined;
    const value = (node as { v?: unknown }).v;
    if (
        typeof value === 'object' &&
        value !== null &&
        (value as Record<string, unknown>)['content_xtream_id'] === RACED
    )
        return { path: at.join('/'), place: node as Record<string, unknown> };
    for (const [key, child] of Object.entries(node)) {
        const found = findRaced(child, at.concat(key));
        if (found !== undefined) return found;
    }
    return undefined;
}

const racedPlace = (node: unknown) => findRaced(node)?.place;

const secondsOf = (place: Record<string, unknown> | undefined) =>
    (place?.['v'] as Record<string, unknown> | undefined)?.['position_seconds'];

describe('two PCs race on one place: the newest is put back (3R-FIREBASE-COURSE-DEUX-PC)', () => {
    let fake: FakeFirebase;
    const relays = {} as Record<PcName, FakeFirebaseStream>;
    const dirs = {} as Record<PcName, string>;
    /** Each step's process: one still running at the end (a red) is ended. */
    const children: ChildProcess[] = [];

    function run<T>(pc: PcName, step: string): Step<T> {
        let out = '';
        let isReady: () => void = () => undefined;
        const ready = new Promise<void>((resolveReady) => {
            isReady = resolveReady;
        });
        let child!: ChildProcess;
        const done = new Promise<T>((resolveDone, reject) => {
            child = execFile(
                createRequire(__filename)('electron') as unknown as string,
                [
                    '--import',
                    'tsx',
                    resolve(
                        __dirname,
                        'testing/backup-two-pcs-race-scenarios.ts'
                    ),
                    step,
                ],
                {
                    cwd: process.cwd(),
                    encoding: 'utf8',
                    timeout: STEP_LIMIT_MS,
                    maxBuffer: 16 * 1024 * 1024,
                    env: {
                        ...process.env,
                        ELECTRON_RUN_AS_NODE: '1',
                        IPTVNATOR_E2E_DATA_DIR: dirs[pc],
                        TSX_TSCONFIG_PATH: resolve(
                            process.cwd(),
                            'tsconfig.base.json'
                        ),
                        TWO_PCS_FIREBASE: JSON.stringify(relays[pc].config),
                        TWO_PCS_LISTEN: '1',
                    },
                },
                (error, stdout, stderr) => {
                    const at = stdout.lastIndexOf(RESULT);
                    if (error !== null || at < 0) {
                        reject(
                            new Error(
                                `${pc} ${step}: ${String(error)}\n${stdout}\n${stderr}`
                            )
                        );
                        return;
                    }
                    resolveDone(
                        JSON.parse(stdout.slice(at + RESULT.length)) as T
                    );
                }
            );
            children.push(child);
            child.stdout?.on('data', (chunk: string) => {
                out += chunk;
                if (out.indexOf(READY) >= 0) isReady();
            });
        });
        return { child, ready, done };
    }

    async function waitFor(what: string, done: () => boolean, ms = 10_000) {
        const until = Date.now() + ms;
        while (!done()) {
            if (Date.now() > until) throw new Error(`waited too long: ${what}`);
            await new Promise((r) => setTimeout(r, 25));
        }
    }

    /** The go a step waits for, written in its PC's data folder. */
    const go = (pc: PcName, name: string) =>
        writeFileSync(join(dirs[pc], name), '');

    beforeAll(async () => {
        fake = await startFakeFirebase();
        for (const pc of ['a', 'b'] as const) {
            relays[pc] = await startFakeFirebaseStream(fake);
            dirs[pc] = mkdtempSync(join(tmpdir(), `aurora-race-${pc}-`));
        }
    });

    afterAll(async () => {
        for (const child of children) {
            if (child.exitCode !== null || child.signalCode !== null) continue;
            const gone = new Promise((r) => child.once('exit', r));
            child.kill();
            await gone;
        }
        for (const pc of ['a', 'b'] as const) {
            await relays[pc]?.close();
            if (dirs[pc])
                rmSync(dirs[pc], {
                    recursive: true,
                    force: true,
                    maxRetries: 5,
                });
        }
        await fake?.close();
    });

    it(
        "A's older send lands after B's newer one: B's is put back, once per PC at most, and every PC ends on it",
        async () => {
            const first = await run<{ connect: unknown; sent: unknown }>(
                'a',
                'a-first'
            ).done;
            expect(first).toEqual({ connect: null, sent: null });
            const bFirst = await run<{
                connect: unknown;
                positions: Positions;
            }>('b', 'b-first').done;
            expect(bFirst).toEqual({ connect: null, positions: [] });

            // Both open and listening.
            const b = run<{
                before: Positions;
                sent: unknown;
                positions: Positions;
            }>('b', 'b-race');
            await Promise.race([b.ready, b.done]);
            const a = run<{ sent: unknown }>('a', 'a-race');
            await Promise.race([a.ready, a.done]);
            expect(a.child.exitCode).toBeNull();
            expect(b.child.exitCode).toBeNull();

            // A writes and sends: its send leaves, and waits on the way.
            relays.a.holdWrites();
            const aWritesBefore = relays.a.writtenPaths.length;
            go('a', 'go-write');
            await waitFor(
                'A sends, held at its relay',
                () => relays.a.heldWrites >= 1
            );
            const heldAt = Date.now();
            expect(secondsOf(racedPlace(fake.snapshot()))).toBeUndefined();

            // B writes the same place, newer, and sends it: it lands first.
            const bWritesFirst = relays.b.writtenPaths.length;
            go('b', 'go-write');
            await waitFor(
                "B's newer place in Firebase",
                () => secondsOf(racedPlace(fake.snapshot())) === 900
            );
            const raced = findRaced(fake.snapshot()) as Raced;
            const bPlace = raced.place;
            /** The writes passed by `pc`'s relay since `from` that touched it. */
            const touching = (pc: PcName, from: number) =>
                relays[pc].writtenPaths
                    .slice(from)
                    .filter((paths) =>
                        paths.some(
                            (path) =>
                                path === raced.path ||
                                raced.path.startsWith(`${path}/`)
                        )
                    ).length;
            expect(touching('a', aWritesBefore)).toBe(0);
            // Firebase holds a write before its relay notes it: not waited for,
            // B's own send counts below as a second put-back.
            await waitFor(
                "B's own send noted by its relay",
                () => touching('b', bWritesFirst) >= 1
            );
            expect(Date.now() - heldAt).toBeLessThan(HOLD_LIMIT_MS);

            // A's older send lands last — over B's.
            const bWritesBefore = relays.b.writtenPaths.length;
            relays.a.releaseWrites();
            const change = await a.done;
            // Sent for real, not cut by the client's limit: the race happened.
            expect(change.sent).toBeNull();
            expect(touching('a', aWritesBefore)).toBeGreaterThanOrEqual(1);

            // Put back: Firebase holds B's place again, whole — its date, its
            // PC, its bytes — and stays on it (no ping-pong between the PCs).
            await waitFor(
                "B's place put back in Firebase",
                () =>
                    JSON.stringify(racedPlace(fake.snapshot())) ===
                    JSON.stringify(bPlace)
            );
            await new Promise((r) => setTimeout(r, 1_000));
            expect(racedPlace(fake.snapshot())).toEqual(bPlace);
            // A's own send, then at most one put-back on A (it may have quit
            // before hearing its echo); at most one on B; at least one in all.
            const putBackByA = touching('a', aWritesBefore) - 1;
            const putBackByB = touching('b', bWritesBefore);
            expect(putBackByA).toBeLessThanOrEqual(1);
            expect(putBackByB).toBeLessThanOrEqual(1);
            expect(putBackByA + putBackByB).toBeGreaterThanOrEqual(1);

            go('b', 'go-end');
            const bSaw = await b.done;
            expect(bSaw.sent).toBeNull();
            expect(bSaw.before).toEqual([]);
            expect(bSaw.positions).toEqual([{ id: RACED, seconds: 900 }]);
            // B closed: its streams with it.
            await waitFor('B closed', () => relays.b.openStreams === 0);

            // A, started again, holds B's newer position too.
            const aRead = await run<{ positions: Positions }>('a', 'a-read')
                .done;
            expect(aRead.positions).toEqual([{ id: RACED, seconds: 900 }]);
            expect(racedPlace(fake.snapshot())).toEqual(bPlace);
        },
        5 * STEP_LIMIT_MS
    );
});
