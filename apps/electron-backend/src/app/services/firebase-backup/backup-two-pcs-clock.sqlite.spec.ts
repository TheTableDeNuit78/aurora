import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';
import { stepsInOrder } from './testing/steps-in-order.test-helpers';

/**
 * 3R-FIREBASE-HORLOGE (C409 B; Hugo, 8 Dec 2026 at 13:04: « Le choix B pour
 * l'horloge. »): two PCs whose clocks differ, one backup, each with its real
 * SQLite base, each session one Electron process
 * (`testing/backup-two-pcs-clock-scenarios.ts`), as in
 * `backup-two-pcs.sqlite.spec.ts`. A's clock is a minute late
 * (`TWO_PCS_CLOCK_LAG_MS`): its change, made after B's, is dated before it by
 * its own clock. Read as Firebase's time, it is the last one: it stays on A,
 * leaves, and reaches B.
 */
const run = promisify(execFile);
const RESULT = '@@two-pcs@@';
const STEP_LIMIT_MS = 120_000;
const ESSAY_LIMIT_MS = 150_000;
/** A's clock: a minute late, far more than the seconds between the steps. */
const LAG_MS = 60_000;
const FILM = 5101;

interface LateChange {
    readonly marksBefore: readonly string[];
    readonly afterReadBack: number | null;
    readonly sent: string | null;
    readonly marksAfter: readonly string[];
}

describe('Two PCs whose clocks differ: the last change wins by Firebase’s time (3R-FIREBASE-HORLOGE)', () => {
    const step = stepsInOrder();
    let fake: FakeFirebase;
    const dirs: Record<'a' | 'b', string> = { a: '', b: '' };

    const session = async <T>(
        pc: 'a' | 'b',
        step: string,
        lagMs = 0
    ): Promise<T> => {
        const { stdout } = await run(
            createRequire(__filename)('electron') as string,
            [
                '--import',
                'tsx',
                resolve(__dirname, 'testing/backup-two-pcs-clock-scenarios.ts'),
                step,
            ],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                timeout: STEP_LIMIT_MS,
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    IPTVNATOR_E2E_DATA_DIR: dirs[pc],
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                    TWO_PCS_FIREBASE: JSON.stringify(fake.config),
                    TWO_PCS_CLOCK_LAG_MS: String(lagMs),
                },
            }
        );
        const at = stdout.lastIndexOf(RESULT);
        if (at < 0) throw new Error(`no result from ${step}`);
        return JSON.parse(stdout.slice(at + RESULT.length)) as T;
    };

    /** Hugo's branches in Firebase: one user. */
    const user = (): Record<string, unknown> => {
        const tree = fake.snapshot() as {
            users?: Record<string, Record<string, unknown>>;
        } | null;
        const users = tree?.users ?? {};
        const uids = Object.keys(users);
        if (uids.length !== 1) throw new Error(`${uids.length} users`);
        return users[uids[0]];
    };

    /** The film's position in Firebase: its seconds and its `at`. */
    const positionInFirebase = (): { seconds: unknown; at: unknown }[] => {
        const found: { seconds: unknown; at: unknown }[] = [];
        const walk = (node: unknown): void => {
            if (typeof node !== 'object' || node === null) return;
            const record = node as Record<string, unknown>;
            const value = record['v'] as Record<string, unknown> | undefined;
            if ('at' in record && value?.['content_xtream_id'] === FILM) {
                found.push({
                    seconds: value['position_seconds'],
                    at: record['at'],
                });
                return;
            }
            for (const child of Object.values(record)) walk(child);
        };
        walk(user()['positions']);
        return found;
    };

    beforeAll(async () => {
        fake = await startFakeFirebase();
        dirs.a = mkdtempSync(join(tmpdir(), 'aurora-clock-a-'));
        dirs.b = mkdtempSync(join(tmpdir(), 'aurora-clock-b-'));
    });

    afterAll(async () => {
        await fake?.close();
        for (const dir of Object.values(dirs))
            if (dir)
                rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });

    step(
        '1. A and B on time: A sends its account, B gets it, then B’s 900 s leave',
        async () => {
            const first = await session<{ connect: unknown; sent: unknown }>(
                'a',
                'a-first'
            );
            expect(first).toEqual({ connect: null, sent: null });
            const joined = await session<{ connect: unknown }>('b', 'b-first');
            expect(joined.connect).toBeNull();
            const change = await session<{ sent: unknown; seconds: unknown }>(
                'b',
                'b-change'
            );
            expect(change).toEqual({ sent: null, seconds: 900 });
            expect(positionInFirebase()).toEqual([
                expect.objectContaining({ seconds: 900 }),
            ]);
        },
        3 * ESSAY_LIMIT_MS
    );

    step(
        '2. A, a minute late, changes it after B: its 300 s stay through its read-back, leave, and are dated by Firebase’s time',
        async () => {
            const before = Date.now();
            const late = await session<LateChange>(
                'a',
                'a-late-change',
                LAG_MS
            );
            const after = Date.now();
            expect(late.marksBefore).toEqual(['position']);
            // Without the gap, B's 900 s (dated later by B's clock) won here.
            expect(late.afterReadBack).toBe(300);
            expect(late.sent).toBeNull();
            expect(late.marksAfter).toEqual([]);
            const [there] = positionInFirebase();
            expect(there?.seconds).toBe(300);
            // Its `at`: the true moment of the change, not A's minute late.
            expect(there?.at).toBeGreaterThanOrEqual(before);
            expect(there?.at).toBeLessThanOrEqual(after);
            // Each PC measured its clock at its own place, never a branch of the backup.
            const clock = user()['clock'] as Record<string, unknown>;
            expect(Object.keys(clock)).toHaveLength(2);
            for (const time of Object.values(clock))
                expect(typeof time).toBe('number');
        },
        ESSAY_LIMIT_MS
    );

    step(
        '3. B, started again, shows A’s 300 s',
        async () => {
            const b = await session<{ seconds: unknown; marks: unknown }>(
                'b',
                'b-restarts'
            );
            expect(b).toEqual({ seconds: 300, marks: [] });
        },
        ESSAY_LIMIT_MS
    );

    step.inOneCase(
        'plays its steps in order, each from where the one before left the PCs'
    );
});
