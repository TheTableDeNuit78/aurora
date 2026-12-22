import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fromFirebaseKey } from './firebase-rest-client';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';
import { stepsInOrder } from './testing/steps-in-order.test-helpers';

/**
 * 3R-FIREBASE-CATEGORIE-CACHEE-PAS-RECUE — Hugo, 7 Dec 2026 at 00:21: « j'ai
 * fermé complètement dans Film la catégorie FR […] Et dans série, j'ai caché
 * pareil […] je suis allé dans catégorie film et tout le FR est là, alors
 * qu'il ne doit pas être là […] Pareil pour série ». Two PCs (three: C has
 * its own account of the provider), one backup, each with its real SQLite
 * base, each session one Electron process
 * (`testing/backup-two-pcs-hidden-categories-scenarios.ts`), as in
 * `backup-two-pcs.sqlite.spec.ts`.
 */
const run = promisify(execFile);
const RESULT = '@@two-pcs@@';
const STEP_LIMIT_MS = 120_000;
const ESSAY_LIMIT_MS = 150_000;
const ACCOUNT = 'hidden-categories-account';
const OWN_ACCOUNT = 'hidden-categories-own-account';
const TARGETS = ['VOD - Action [FR]', 'SRS - Drame [FR]'];
const OTHERS = ['VOD - Comédie [FR]', 'VOD - Action [EN]', 'SRS - Drama [EN]'];
/** The category the provider adds before B's and C's updates. */
const ADDED = 'VOD - Nouveautés [FR]';
/** The places of the two in Firebase: `<account>/<type>/<xtream id>`. */
const TARGET_PLACE = /\/(movies\/21|series\/31)$/;

interface View {
    readonly accounts: readonly string[];
    readonly hidden: Record<string, Record<string, boolean>>;
    readonly shown: Record<string, readonly string[]>;
    readonly choices: Record<string, unknown>;
    readonly marks: readonly string[];
}

interface Seen extends View {
    readonly connect?: string | null;
    readonly sent?: string | null;
}

interface Started {
    readonly lastError: string | null;
    readonly read: View;
    readonly updated: View;
    readonly sent: string | null;
}

describe('A category hidden on one PC is hidden on the other (3R-FIREBASE-CATEGORIE-CACHEE-PAS-RECUE)', () => {
    const step = stepsInOrder();
    let fake: FakeFirebase;
    const dirs: Record<'a' | 'b' | 'c', string> = { a: '', b: '', c: '' };

    const session = async <T>(
        pc: 'a' | 'b' | 'c',
        step: string
    ): Promise<T> => {
        const { stdout } = await run(
            createRequire(__filename)('electron') as string,
            [
                '--import',
                'tsx',
                resolve(
                    __dirname,
                    'testing/backup-two-pcs-hidden-categories-scenarios.ts'
                ),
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
                },
            }
        );
        const at = stdout.lastIndexOf(RESULT);
        if (at < 0) throw new Error(`no result from ${step}`);
        return JSON.parse(stdout.slice(at + RESULT.length)) as T;
    };

    /** The `hidden` of these categories on that PC, for that account. */
    const hiddenOf =
        (view: View, accountId = ACCOUNT) =>
        (names: readonly string[]): (boolean | undefined)[] =>
            names.map((name) => view.hidden[accountId]?.[name]);

    /** The places of the categories in Firebase: one user, Hugo's. */
    const firebaseCategories = (): string[] => {
        const tree = fake.snapshot() as {
            users?: Record<string, Record<string, unknown>>;
        } | null;
        const users = tree?.users ?? {};
        const uids = Object.keys(users);
        if (uids.length !== 1) throw new Error(`${uids.length} users`);
        const out: string[] = [];
        const walk = (node: unknown, path: string[]): void => {
            if (typeof node !== 'object' || node === null) return;
            const record = node as Record<string, unknown>;
            if ('at' in record) {
                // The type and the id as written (`firebaseKey` escapes a digit first).
                const [account, type, id] = path;
                out.push(
                    [account, fromFirebaseKey(type), fromFirebaseKey(id)].join(
                        '/'
                    )
                );
                return;
            }
            for (const name of Object.keys(record))
                walk(record[name], path.concat(name));
        };
        walk(users[uids[0]]['categories'], []);
        return out;
    };

    beforeAll(async () => {
        fake = await startFakeFirebase();
        for (const pc of ['a', 'b', 'c'] as const)
            dirs[pc] = mkdtempSync(join(tmpdir(), `aurora-cats-${pc}-`));
    });

    afterAll(async () => {
        await fake?.close();
        for (const dir of Object.values(dirs))
            if (dir)
                rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });

    step(
        '1. A keeps its account, B joins (A’s account, then its catalog), C joins with its own account of the provider: nothing hidden anywhere',
        async () => {
            const a = await session<Seen>('a', 'a-keeps');
            expect(a.connect).toBeNull();
            expect(a.sent).toBeNull();
            expect(hiddenOf(a)(TARGETS)).toEqual([false, false]);
            const b = await session<Seen>('b', 'b-joins');
            expect(b.connect).toBeNull();
            expect(b.accounts).toEqual([ACCOUNT]);
            expect(hiddenOf(b)(TARGETS)).toEqual([false, false]);
            // « Français seul »: the French ones show.
            expect(b.shown[ACCOUNT]).toEqual(expect.arrayContaining(TARGETS));
            const c = await session<Seen>('c', 'c-joins-own');
            expect(c.connect).toBeNull();
            expect(c.accounts).toContain(OWN_ACCOUNT);
            expect(hiddenOf(c, OWN_ACCOUNT)(TARGETS)).toEqual([false, false]);
            expect(firebaseCategories()).toEqual([]);
        },
        ESSAY_LIMIT_MS * 3
    );

    step(
        '2. A hides a French film category and a French series one by hand, while B is closed: both leave',
        async () => {
            const a = await session<Seen>('a', 'a-hides');
            expect(a.sent).toBeNull();
            expect(a.marks).toEqual([]);
            expect(hiddenOf(a)(TARGETS)).toEqual([true, true]);
            expect(hiddenOf(a)(OTHERS)).toEqual([false, false, false]);
            const places = firebaseCategories();
            expect(places).toHaveLength(2);
            expect(places.filter((path) => !TARGET_PLACE.test(path))).toEqual(
                []
            );
        },
        ESSAY_LIMIT_MS
    );

    step(
        '3. B, « Français seul », starts again: both hidden at once, and still once its lists are updated',
        async () => {
            const b = await session<Started>('b', 'b-starts');
            expect(b.lastError).toBeNull();
            const hiddenOnB = hiddenOf(b.read);
            expect(
                hiddenOnB(['VOD - Action [FR]', 'SRS - Drame [FR]'])
            ).toEqual([true, true]);
            expect(b.read.shown[ACCOUNT]).not.toContain('VOD - Action [FR]');
            expect(b.read.shown[ACCOUNT]).not.toContain('SRS - Drame [FR]');
            expect(hiddenOnB(OTHERS)).toEqual([false, false, false]);
            const updatedOnB = hiddenOf(b.updated);
            expect(
                updatedOnB(['VOD - Action [FR]', 'SRS - Drame [FR]'])
            ).toEqual([true, true]);
            expect(updatedOnB(OTHERS)).toEqual([false, false, false]);
            // The update inserted the category the provider added.
            expect(updatedOnB([ADDED])).toEqual([false]);
            expect(b.updated.shown[ACCOUNT]).not.toContain('VOD - Action [FR]');
            expect(b.sent).toBeNull();
        },
        ESSAY_LIMIT_MS
    );

    step(
        '4. C, its own account of the same provider, starts again: the two hidden on its account too',
        async () => {
            const c = await session<Started>('c', 'c-starts');
            expect(c.lastError).toBeNull();
            expect(hiddenOf(c.read, OWN_ACCOUNT)(TARGETS)).toEqual([
                true,
                true,
            ]);
            expect(hiddenOf(c.updated, OWN_ACCOUNT)(TARGETS)).toEqual([
                true,
                true,
            ]);
        },
        ESSAY_LIMIT_MS
    );

    step(
        '5. A shows them again: B and C show them again, and their lists updated keep them shown',
        async () => {
            const a = await session<Seen>('a', 'a-shows');
            expect(a.sent).toBeNull();
            expect(hiddenOf(a)(TARGETS)).toEqual([false, false]);
            const b = await session<Started>('b', 'b-starts');
            const hiddenOnB = hiddenOf(b.read);
            expect(
                hiddenOnB(['VOD - Action [FR]', 'SRS - Drame [FR]'])
            ).toEqual([false, false]);
            expect(b.read.shown[ACCOUNT]).toEqual(
                expect.arrayContaining(TARGETS)
            );
            expect(hiddenOf(b.updated)(TARGETS)).toEqual([false, false]);
            const c = await session<Started>('c', 'c-starts');
            expect(hiddenOf(c.read, OWN_ACCOUNT)(TARGETS)).toEqual([
                false,
                false,
            ]);
            expect(hiddenOf(c.updated, OWN_ACCOUNT)(TARGETS)).toEqual([
                false,
                false,
            ]);
        },
        ESSAY_LIMIT_MS * 3
    );

    step(
        '6. what « Français seul » leaves out of Films never leaves as a choice: A shows every category',
        async () => {
            const a = await session<Seen>('a', 'a-shows');
            expect(hiddenOf(a)(TARGETS.concat(OTHERS))).toEqual([
                false,
                false,
                false,
                false,
                false,
            ]);
            // Only the two Hugo hid by hand ever had a place in Firebase (under
            // A's account, and C's own once C hid them).
            const places = firebaseCategories();
            expect(places.length).toBeGreaterThanOrEqual(2);
            expect(places.length).toBeLessThanOrEqual(4);
            expect(places.filter((path) => !TARGET_PLACE.test(path))).toEqual(
                []
            );
        },
        ESSAY_LIMIT_MS
    );

    step.inOneCase(
        'plays its steps in order, each from where the one before left the PCs'
    );
});
