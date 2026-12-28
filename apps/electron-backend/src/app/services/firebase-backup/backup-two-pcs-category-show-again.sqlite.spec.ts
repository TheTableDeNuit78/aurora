/**
 * 3R-CATEGORIES-FR-CACHEES, part B (Hugo, 8 Dec 2026 at 08:18: « 406 c et
 * b »): on Hugo's PC, his 16 French film categories and his 21 French
 * series ones are hidden; on 7 Dec at 20:16 a list of 45 categories, all
 * hidden, was written for the account he had added again that afternoon,
 * while he hid and showed categories between his two PCs. Can the backup
 * lose a category shown again, or give hidden ones to an account added
 * again? Two PCs, each its real SQLite base and one Electron process per
 * session (`testing/backup-two-pcs-category-show-again-scenarios.ts`),
 * listening as in `backup-two-pcs-listen.sqlite.spec.ts` (one relay per PC
 * in front of the same fake Firebase). B is in « Français seul » and holds
 * a twin: its own account of the same provider. Each essay ends with what
 * each PC hides, and holds it after each PC's send pass (no echo).
 */
import { execFile, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { accountSegment, backupPathSegment } from './backup-sender';
import {
    ACCOUNT,
    ALL,
    FRENCH,
    LISTEN_READY,
    MOVIE_CATEGORIES,
    OWN_ACCOUNT,
    READDED_ACCOUNT,
    SAW_ALL_HIDDEN,
    SERIES_CATEGORIES,
    WITNESS_CATEGORIES,
    witness,
} from './testing/backup-two-pcs-category-show-again-catalog';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';
import { stepsInOrder } from './testing/steps-in-order.test-helpers';
import {
    LISTENED_STREAMS,
    startFakeFirebaseStream,
    type FakeFirebaseStream,
} from './testing/fake-firebase-stream';

const RESULT = '@@two-pcs@@';
const STEP_LIMIT_MS = 120_000;
const ESSAY_LIMIT_MS = 5 * STEP_LIMIT_MS;

type PcName = 'a' | 'b';

interface View {
    readonly accounts: readonly string[];
    readonly hidden: Record<string, Record<string, boolean>>;
    readonly shown: Record<string, readonly string[]>;
    readonly marks: readonly string[];
}

interface Listened {
    readonly state: string;
    readonly before: View;
    readonly most: number;
    readonly ownMost: number;
    readonly heard: View;
    readonly sent: string | null;
    readonly after: View;
}

interface Read extends View {
    readonly read: View;
    readonly sent: string | null;
}

interface Step<T> {
    readonly child: ChildProcess;
    readonly said: (marker: string) => Promise<void>;
    readonly done: Promise<T>;
}

/** A category's place in Firebase: its `hidden`, its date, its PC. */
interface Place {
    readonly hidden: unknown;
    readonly at: unknown;
    readonly by: unknown;
}

const CATALOG = MOVIE_CATEGORIES.concat(SERIES_CATEGORIES, WITNESS_CATEGORIES);

/**
 * The names of `names` hidden on that PC for that account; every one must
 * be there (an account or a category missing is never « nothing hidden »).
 */
const hiddenOf =
    (view: View, accountId = ACCOUNT) =>
    (names: readonly string[]): string[] => {
        const rows = view.hidden[accountId];
        if (rows === undefined) throw new Error(`no account ${accountId}`);
        return names.filter((name) => {
            const hidden = rows[name];
            if (hidden === undefined)
                throw new Error(`no category ${name} on ${accountId}`);
            return hidden;
        });
    };

const categoryMarks = (view: View): string[] =>
    view.marks.filter((kind) => kind === 'category');

describe('A category shown again stays shown on both PCs (3R-CATEGORIES-FR-CACHEES, part B)', () => {
    // `step(pc, name)` below is one PC's session: the numbered steps go by
    // `scenario`.
    const scenario = stepsInOrder();
    let fake: FakeFirebase;
    const relays = {} as Record<PcName, FakeFirebaseStream>;
    const dirs = {} as Record<PcName, string>;
    /** Each step's process: one still running at the end (a red) is ended. */
    const children: ChildProcess[] = [];

    function run<T>(pc: PcName, step: string): Step<T> {
        let out = '';
        const waiting: { marker: string; resolve: () => void }[] = [];
        let child!: ChildProcess;
        const done = new Promise<T>((resolveDone, reject) => {
            child = execFile(
                createRequire(__filename)('electron') as unknown as string,
                [
                    '--import',
                    'tsx',
                    resolve(
                        __dirname,
                        'testing/backup-two-pcs-category-show-again-scenarios.ts'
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
                for (const one of waiting.splice(0))
                    if (out.indexOf(one.marker) >= 0) one.resolve();
                    else waiting.push(one);
            });
        });
        const said = (marker: string): Promise<void> =>
            Promise.race([
                new Promise<void>((resolveSaid) => {
                    if (out.indexOf(marker) >= 0) resolveSaid();
                    else waiting.push({ marker, resolve: resolveSaid });
                }),
                // Ended without saying it: the step's own error.
                done.then(() => {
                    if (out.indexOf(marker) < 0)
                        throw new Error(`${pc} ${step} never said ${marker}`);
                }),
            ]);
        return { child, said, done };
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

    /** A listening step started, open, its streams opened. */
    async function listening<T>(pc: PcName, name: string): Promise<Step<T>> {
        const listener = run<T>(pc, name);
        await listener.said(LISTEN_READY);
        await waitFor(() => relays[pc].openStreams === LISTENED_STREAMS).catch(
            () => undefined
        );
        return listener;
    }

    /** That account's category places in Firebase, by name (`null`: none). */
    function placesOf(accountId: string): Record<string, Place | null> {
        const tree = fake.snapshot() as {
            users?: Record<string, { categories?: Record<string, unknown> }>;
        } | null;
        const users = tree?.users ?? {};
        const uids = Object.keys(users);
        if (uids.length !== 1) throw new Error(`${uids.length} users`);
        const branch = (users[uids[0]].categories ?? {})[
            accountSegment(accountId)
        ] as
            Record<string, Record<string, Record<string, unknown>>> | undefined;
        const out: Record<string, Place | null> = {};
        for (const one of CATALOG) {
            const node =
                branch?.[backupPathSegment(one.type)]?.[
                    backupPathSegment(String(one.id))
                ];
            const value = node?.['v'] as { hidden?: unknown } | undefined;
            out[one.name] =
                node === undefined
                    ? null
                    : { hidden: value?.hidden, at: node['at'], by: node['by'] };
        }
        return out;
    }

    /** The names of the 45 hidden in Firebase under that account. */
    const hiddenInFirebase = (accountId = ACCOUNT): string[] => {
        const places = placesOf(accountId);
        return ALL.filter((name) => {
            const hidden = places[name]?.hidden;
            return hidden === 1 || hidden === true;
        });
    };

    /** How many of the 45 have a place in Firebase under that account. */
    const placedInFirebase = (accountId = ACCOUNT): number => {
        const places = placesOf(accountId);
        return ALL.filter((name) => places[name] !== null).length;
    };

    beforeAll(async () => {
        fake = await startFakeFirebase();
        for (const pc of ['a', 'b'] as const) {
            relays[pc] = await startFakeFirebaseStream(fake);
            dirs[pc] = mkdtempSync(join(tmpdir(), `aurora-show-again-${pc}-`));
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

    scenario(
        '0. A keeps its account; B, « Français seul », joins with its own account of the provider: nothing hidden',
        async () => {
            const a = await step<View & { connect: unknown; sent: unknown }>(
                'a',
                'a-first'
            );
            expect(a.connect).toBeNull();
            expect(a.sent).toBeNull();
            expect(hiddenOf(a)(ALL)).toEqual([]);
            const b = await step<View & { connect: unknown; sent: unknown }>(
                'b',
                'b-first'
            );
            expect(b.connect).toBeNull();
            expect(b.sent).toBeNull();
            expect(b.accounts).toEqual([ACCOUNT, OWN_ACCOUNT].sort());
            expect(hiddenOf(b)(ALL)).toEqual([]);
            expect(hiddenOf(b, OWN_ACCOUNT)(ALL)).toEqual([]);
            expect(b.shown[ACCOUNT]).toEqual(expect.arrayContaining(FRENCH));
            expect(placedInFirebase()).toBe(0);
        },
        ESSAY_LIMIT_MS
    );

    scenario(
        '1. (acceptance 1) A hides the 45 and shows them again in less than 30 s, B listens: only the last state leaves, nothing hidden anywhere',
        async () => {
            const b = await listening<Listened>('b', 'b-listen-1');
            const a = await step<View & { flipMs: number }>('a', 'a-flip-fast');
            expect(a.flipMs).toBeLessThan(30_000);
            expect(hiddenOf(a)(ALL)).toEqual([]);
            // Only the last state left: the 45 shown in Firebase.
            expect(placedInFirebase()).toBe(ALL.length);
            expect(hiddenInFirebase()).toEqual([]);

            const onB = await b.done;
            expect(onB.most).toBe(0);
            expect(hiddenOf(onB.heard)(ALL)).toEqual([]);
            expect(hiddenOf(onB.heard, OWN_ACCOUNT)(ALL)).toEqual([]);
            // No echo: applying posted no mark of B's.
            expect(categoryMarks(onB.heard)).toEqual([]);
            expect(onB.sent).toBeNull();
            expect(hiddenOf(onB.after)(ALL)).toEqual([]);
            expect(onB.after.shown[ACCOUNT]).toEqual(
                expect.arrayContaining(FRENCH)
            );

            // After B's send pass: A, started again, reads it back.
            const aAgain = await step<Read>('a', 'a-reads');
            expect(hiddenOf(aAgain)(ALL)).toEqual([]);
            expect(hiddenInFirebase()).toEqual([]);
        },
        ESSAY_LIMIT_MS
    );

    scenario(
        '2. (acceptance 2) A hides the 45, B applies it while listening, then A shows them again: B shows them again live, no echo of B over A',
        async () => {
            const b = await listening<Listened>('b', 'b-listen-2');
            const hid = await step<View>('a', 'a-hide');
            expect(hiddenOf(hid)(ALL)).toEqual(ALL);
            expect(hiddenInFirebase()).toEqual(ALL);
            // B applied A's hiding live (its twin too) before A shows again.
            await b.said(SAW_ALL_HIDDEN);
            const shownAgain = await step<View>('a', 'a-show-2');
            expect(hiddenOf(shownAgain)(ALL)).toEqual([]);

            const onB = await b.done;
            expect(onB.most).toBe(ALL.length);
            expect(onB.ownMost).toBe(ALL.length);
            expect(hiddenOf(onB.heard)(ALL)).toEqual([]);
            expect(hiddenOf(onB.heard, OWN_ACCOUNT)(ALL)).toEqual([]);
            expect(categoryMarks(onB.heard)).toEqual([]);
            expect(onB.sent).toBeNull();
            expect(hiddenOf(onB.after)(ALL)).toEqual([]);
            expect(onB.after.shown[ACCOUNT]).toEqual(
                expect.arrayContaining(FRENCH)
            );
            // Every place of the 45 is A's, as A's witness: none of B's.
            const places = placesOf(ACCOUNT);
            const byA = places[witness(2)]?.by;
            expect(byA).toEqual(expect.any(String));
            expect(ALL.filter((name) => places[name]?.by !== byA)).toEqual([]);

            // After B's send pass: A, started again, reads it back.
            const aAgain = await step<Read>('a', 'a-reads');
            expect(hiddenOf(aAgain)(ALL)).toEqual([]);
            expect(hiddenInFirebase()).toEqual([]);
        },
        ESSAY_LIMIT_MS
    );

    scenario(
        '3. (acceptance 4) A hides the 45, then B shows them again later: the newer wins on both PCs',
        async () => {
            const a = await listening<Listened>('a', 'a-hides-then-listens');
            expect(hiddenInFirebase()).toEqual(ALL);
            const b = await step<{ start: View; after: View }>(
                'b',
                'b-shows-3'
            );
            // B started after A's hiding: read back, its twin with it.
            expect(hiddenOf(b.start)(ALL)).toEqual(ALL);
            expect(hiddenOf(b.start, OWN_ACCOUNT)(ALL)).toEqual(ALL);
            expect(hiddenOf(b.after)(ALL)).toEqual([]);
            expect(hiddenInFirebase()).toEqual([]);

            const onA = await a.done;
            expect(onA.most).toBe(ALL.length);
            expect(hiddenOf(onA.heard)(ALL)).toEqual([]);
            expect(categoryMarks(onA.heard)).toEqual([]);
            expect(onA.sent).toBeNull();
            expect(hiddenOf(onA.after)(ALL)).toEqual([]);
            expect(hiddenInFirebase()).toEqual([]);

            // After A's send pass: B, started again, its twin shown too.
            const bAgain = await step<Read>('b', 'b-reads');
            expect(hiddenOf(bAgain)(ALL)).toEqual([]);
            expect(hiddenOf(bAgain, OWN_ACCOUNT)(ALL)).toEqual([]);
            expect(bAgain.shown[ACCOUNT]).toEqual(
                expect.arrayContaining(FRENCH)
            );
            // What the twin was given is never sent back as its own choice
            // (the check at B's starts, `backup-verify.ts`).
            expect(placedInFirebase(OWN_ACCOUNT)).toBe(0);
        },
        ESSAY_LIMIT_MS
    );

    scenario(
        '4. A hid the 45 offline a day before B showed them again: A takes B’s newer choice, its older one never leaves',
        async () => {
            const before = placesOf(ACCOUNT);
            const a = await step<Read & { offline: View }>(
                'a',
                'a-hides-offline-old'
            );
            expect(hiddenOf(a.offline)(ALL)).toEqual(ALL);
            expect(categoryMarks(a.offline)).toHaveLength(ALL.length);
            expect(hiddenOf(a.read)(ALL)).toEqual([]);
            expect(categoryMarks(a.read)).toEqual([]);
            expect(a.sent).toBeNull();
            expect(hiddenOf(a)(ALL)).toEqual([]);
            // Firebase as B left it: not one place written over.
            expect(placesOf(ACCOUNT)).toEqual(before);

            const b = await step<Read>('b', 'b-reads');
            expect(hiddenOf(b)(ALL)).toEqual([]);
            expect(hiddenOf(b, OWN_ACCOUNT)(ALL)).toEqual([]);
        },
        ESSAY_LIMIT_MS
    );

    scenario(
        '5. A quits right after hiding, then right after showing again: nothing waiting is lost, B started reads them shown',
        async () => {
            const hid = await step<View>('a', 'a-quits-hidden');
            expect(hiddenOf(hid)(ALL)).toEqual(ALL);
            // Sent when A quit.
            expect(hiddenInFirebase()).toEqual(ALL);
            const shownAgain = await step<View & { read: View }>(
                'a',
                'a-quits-shown'
            );
            expect(hiddenOf(shownAgain.read)(ALL)).toEqual(ALL);
            expect(hiddenOf(shownAgain)(ALL)).toEqual([]);
            expect(hiddenInFirebase()).toEqual([]);

            const b = await step<Read>('b', 'b-reads');
            expect(hiddenOf(b.read)(ALL)).toEqual([]);
            expect(hiddenOf(b)(ALL)).toEqual([]);
            expect(hiddenOf(b, OWN_ACCOUNT)(ALL)).toEqual([]);
            const a = await step<Read>('a', 'a-reads');
            expect(hiddenOf(a)(ALL)).toEqual([]);
            expect(categoryMarks(a)).toEqual([]);
            expect(hiddenInFirebase()).toEqual([]);
        },
        ESSAY_LIMIT_MS
    );

    scenario(
        '6. A hides and shows the 45 four times, each sent, B listening: shown on both at the end',
        async () => {
            const b = await listening<Listened>('b', 'b-listen-4');
            const a = await step<View>('a', 'a-toggles');
            expect(hiddenOf(a)(ALL)).toEqual([]);
            expect(hiddenInFirebase()).toEqual([]);

            const onB = await b.done;
            expect(hiddenOf(onB.heard)(ALL)).toEqual([]);
            expect(hiddenOf(onB.heard, OWN_ACCOUNT)(ALL)).toEqual([]);
            expect(categoryMarks(onB.heard)).toEqual([]);
            expect(onB.sent).toBeNull();
            expect(hiddenOf(onB.after)(ALL)).toEqual([]);

            const aAgain = await step<Read>('a', 'a-reads');
            expect(hiddenOf(aAgain)(ALL)).toEqual([]);
            const bAgain = await step<Read>('b', 'b-reads');
            expect(hiddenOf(bAgain)(ALL)).toEqual([]);
            expect(hiddenOf(bAgain, OWN_ACCOUNT)(ALL)).toEqual([]);
            expect(placedInFirebase(OWN_ACCOUNT)).toBe(0);
        },
        ESSAY_LIMIT_MS
    );

    scenario(
        '7. (acceptance 3) the account deleted then added again on A, its 45 hidden then shown in the backup: the account added again never ends hidden',
        async () => {
            // The 45 were hidden, then shown again, under the old account.
            expect(placedInFirebase()).toBe(ALL.length);
            expect(hiddenInFirebase()).toEqual([]);
            const a = await step<View & { sent: unknown }>('a', 'a-readds');
            expect(a.sent).toBeNull();
            expect(a.accounts).not.toContain(ACCOUNT);
            const rajouteSurA = a;
            expect(hiddenOf(rajouteSurA, READDED_ACCOUNT)(ALL)).toEqual([]);

            const b = await step<Read>('b', 'b-starts-readded');
            // Read back: the twin keeps the 45 shown (never an echo of its own).
            expect(hiddenOf(b.read, OWN_ACCOUNT)(ALL)).toEqual([]);
            expect(b.sent).toBeNull();
            expect(b.accounts).toEqual([OWN_ACCOUNT, READDED_ACCOUNT].sort());
            const rajouteSurB = b;
            expect(hiddenOf(rajouteSurB, READDED_ACCOUNT)(ALL)).toEqual([]);
            expect(hiddenOf(b, OWN_ACCOUNT)(ALL)).toEqual([]);
            expect(b.shown[READDED_ACCOUNT]).toEqual(
                expect.arrayContaining(FRENCH)
            );

            // Hidden then shown again on the account added again, B listening.
            const listener = await listening<Listened>('b', 'b-listen-5');
            await step<View>('a', 'a-hide-readded');
            expect(hiddenInFirebase(READDED_ACCOUNT)).toEqual(ALL);
            await listener.said(SAW_ALL_HIDDEN);
            await step<View>('a', 'a-show-readded');
            const onB = await listener.done;
            expect(onB.most).toBe(ALL.length);
            expect(hiddenOf(onB.heard, READDED_ACCOUNT)(ALL)).toEqual([]);
            expect(hiddenOf(onB.heard, OWN_ACCOUNT)(ALL)).toEqual([]);
            expect(categoryMarks(onB.heard)).toEqual([]);
            expect(hiddenOf(onB.after, READDED_ACCOUNT)(ALL)).toEqual([]);

            const aAgain = await step<Read>('a', 'a-reads');
            expect(hiddenOf(aAgain, READDED_ACCOUNT)(ALL)).toEqual([]);
            const bAgain = await step<Read>('b', 'b-reads');
            expect(hiddenOf(bAgain, READDED_ACCOUNT)(ALL)).toEqual([]);
            expect(hiddenOf(bAgain, OWN_ACCOUNT)(ALL)).toEqual([]);
            expect(hiddenInFirebase(READDED_ACCOUNT)).toEqual([]);
        },
        ESSAY_LIMIT_MS
    );

    scenario.inOneCase(
        'plays its steps in order, each from where the one before left the PCs'
    );
});
