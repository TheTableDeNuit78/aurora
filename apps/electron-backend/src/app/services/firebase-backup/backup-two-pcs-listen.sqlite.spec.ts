/**
 * 3R-FIREBASE-ECOUTE-DIRECT, on two PCs (each step its own Electron-as-Node
 * process on its own base, `testing/backup-two-pcs-listen-scenarios.ts`, as
 * in `backup-two-pcs-hidden-categories.sqlite.spec.ts`): B stays open and
 * listening while A hides X, adds a favorite and sends an older position —
 * B shows X hidden and the favorite without a restart nor a read-back, and
 * keeps its newer position — and Firebase too (3R-FIREBASE-ENVOI-SANS-
 * ECRASER: A heard B's newer date, its older change never leaves). One
 * relay per PC in front of the same fake Firebase: each counts what its PC
 * read and listened to.
 */
import { execFile, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';
import {
    LISTENED_STREAMS,
    startFakeFirebaseStream,
    type FakeFirebaseStream,
} from './testing/fake-firebase-stream';

const RESULT = '@@two-pcs@@';
const READY = '@@two-pcs-ready@@';
const STEP_LIMIT_MS = 120_000;

type PcName = 'a' | 'b';

interface Step<T> {
    readonly child: ChildProcess;
    readonly ready: Promise<void>;
    readonly done: Promise<T>;
}

interface Seen {
    readonly hidden: string[];
    readonly favorites: number[];
    readonly positions: { id: number; seconds: number }[];
    /** C426 B: B's « Français seul » and its theme, as its base keeps them. */
    readonly french: unknown;
    readonly theme: unknown;
}

/** Every place's value (`v`) under `node`, as Firebase holds them. */
function valuesOf(
    node: unknown,
    found: Record<string, unknown>[] = []
): Record<string, unknown>[] {
    if (typeof node !== 'object' || node === null) return found;
    const value = (node as { v?: unknown }).v;
    if (typeof value === 'object' && value !== null)
        found.push(value as Record<string, unknown>);
    else for (const child of Object.values(node)) valuesOf(child, found);
    return found;
}

describe('B hears what A changes, without a restart (3R-FIREBASE-ECOUTE-DIRECT)', () => {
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
                        'testing/backup-two-pcs-listen-scenarios.ts'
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

    const step = <T>(pc: PcName, name: string): Promise<T> =>
        run<T>(pc, name).done;

    async function waitFor(done: () => boolean, ms = 10_000) {
        const until = Date.now() + ms;
        while (!done()) {
            if (Date.now() > until) throw new Error('waited too long');
            await new Promise((r) => setTimeout(r, 25));
        }
    }

    beforeAll(async () => {
        fake = await startFakeFirebase();
        for (const pc of ['a', 'b'] as const) {
            relays[pc] = await startFakeFirebaseStream(fake);
            dirs[pc] = mkdtempSync(join(tmpdir(), `aurora-listen-${pc}-`));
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
        'A hides X: B sees it hidden, gets the favorite, keeps its newer position — no restart, no read-back',
        async () => {
            const first = await step<{ connect: unknown; sent: unknown }>(
                'a',
                'a-first'
            );
            expect(first).toEqual({ connect: null, sent: null });
            const bFirst = await step<Seen & { sent: unknown }>('b', 'b-first');
            expect(bFirst.sent).toBeNull();
            expect(bFirst.positions).toEqual([{ id: 4101, seconds: 900 }]);
            expect(bFirst.theme).toBe('b-theme');
            expect(bFirst.french).toBe(true);

            // B opens, reads back once, then listens.
            const listening = run<Seen & { state: string; before: Seen }>(
                'b',
                'b-listen'
            );
            await Promise.race([listening.ready, listening.done]);
            // Said below, after what B holds (the essay's first proof).
            await waitFor(
                () => relays.b.openStreams === LISTENED_STREAMS
            ).catch(() => undefined);
            const openAtReady = relays.b.openStreams;
            const readsAtReady = relays.b.plainReads.length;
            const streamsAtReady = relays.b.streamPaths.length;
            expect(listening.child.exitCode).toBeNull();

            const change = await step<{ sent: unknown }>('a', 'a-change');
            expect(change.sent).toBeNull();
            // 3R-FIREBASE-ENVOI-SANS-ECRASER: A's old position never reached
            // Firebase — B's newer one stays there, for every PC.
            const positionsDansFirebase = valuesOf(fake.snapshot()).filter(
                (value) => value['content_xtream_id'] === 4101
            );
            expect(positionsDansFirebase).toEqual([
                expect.objectContaining({ position_seconds: 900 }),
            ]);
            const b = await listening.done;
            const categoriesCacheesDeB = b.hidden;

            expect(b.before.hidden).toEqual([]);
            expect(categoriesCacheesDeB).toContain('X');
            expect(b.favorites).toContain(4201);
            expect(b.positions).toEqual([
                { id: 4101, seconds: 900 },
                { id: 4102, seconds: 120 },
            ]);
            // C426 B (Hugo, 9 Dec 2026 at 02:30: « les titres etrangers ne
            // sont pas envoye vers l'autre pc »): « Français seul » follows A
            // while B listens; B keeps its own theme (T3).
            expect(b.before.french).toBe(true);
            expect(b.french).toBe(false);
            expect(b.theme).toBe('b-theme');
            // One stream per useful branch; neither a read-back nor a stream
            // opened again on B meanwhile.
            expect(openAtReady).toBe(LISTENED_STREAMS);
            expect(relays.b.plainReads.slice(readsAtReady)).toEqual([]);
            expect(relays.b.streamPaths).toHaveLength(streamsAtReady);
            expect(relays.b.streamPaths.join(' ')).not.toMatch(
                /heard|seen|watched/
            );
            // B closed: its streams with it.
            await waitFor(() => relays.b.openStreams === 0);
        },
        4 * STEP_LIMIT_MS
    );
});
