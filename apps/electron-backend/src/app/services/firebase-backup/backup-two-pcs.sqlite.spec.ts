import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import {
    phoneHashedSegment,
    sendPhoneMarks,
    type PhoneMark,
} from '@iptvnator/shared/firebase-backup/phone';
import { FirebaseRestClient } from './firebase-rest-client';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';
import { stepsInOrder } from './testing/steps-in-order.test-helpers';

/**
 * 3R-FIREBASE-PC-NEUF-VERIF — Hugo, 3 Dec 2026 at 19:25, on his cases
 * « Sur un PC neuf (ou réinstallé) … Se connecter » (« j'ai pas de pc neuf
 * donc pas possible de test ») and « Restaurer depuis Firebase » (« j'arrive
 * pas a savoir si ca marche faudrait que tu essayes »): two PCs and one
 * backup, never his own Firebase. The fake one runs here, in jest; each PC
 * has its data folder (its real SQLite base, its backup file), and each of
 * its sessions is one Electron process (`testing/backup-two-pcs-scenarios.ts`)
 * run by `execFile` — never `execFileSync`: jest blocked would never answer
 * the requests of the process it waits for.
 *
 * Already tried elsewhere, not here: a wrong backup password writes nothing
 * on the PC (`firebase-backup.events.spec.ts`, « a wrong password: its code,
 * and nothing written on this PC »), nor in the base (`backup-restore.spec.ts`,
 * « a wrong key writes nothing and says so »).
 */
const run = promisify(execFile);
/** The scenarios' mark before their JSON. */
const RESULT = '@@two-pcs@@';
/** A session's limit: each sign-in draws the backup key (scrypt, seconds). */
const STEP_LIMIT_MS = 120_000;
const ESSAY_LIMIT_MS = 150_000;
const SERVER = 'http://provider.test:8080';
const USER = 'hugo-user';
/** The backup's own sign-in, as the harness has it. */
const EMAIL = 'hugo.two.pcs@example.test';
const PASSWORD = 'Deux-PC-Sauvegarde-42';
/** A's account and its 7 things, by their branch under `users/<uid>`. */
const BRANCHES = [
    'accounts',
    'favorites',
    'positions',
    'heard',
    'settings',
    'categories',
] as const;

interface Seen {
    readonly connect?: string | null;
    readonly sent?: string | null;
    readonly restore?: string | null;
    readonly restores?: readonly (string | null)[];
    readonly empty?: { accounts: number; content: number };
    readonly beforeCatalog?: {
        accounts: number;
        favorites: number;
        position: number | null;
    };
    readonly pendingBefore?: number;
    readonly pendingAfterSend?: number;
    readonly marksBeforeCatalog?: readonly string[];
    readonly marksAfterCatalog?: readonly string[];
    readonly accounts: readonly {
        id: string;
        serverUrl: string | null;
        username: string | null;
    }[];
    readonly favorites: readonly { type: string; xtreamId: number }[];
    readonly position: number | null;
    readonly heard: readonly { type: string; xtreamId: number; v: string }[];
    readonly heardShown: readonly string[];
    readonly coverSize: unknown;
    readonly homeHidden: string | null;
    readonly hiddenCategories: readonly number[];
    readonly alsoInFrench: string | null;
    readonly content: number;
    readonly pending: number;
}

describe('Two PCs, one Firebase backup, each PC with its real SQLite base (3R-FIREBASE-PC-NEUF-VERIF)', () => {
    const step = stepsInOrder();
    let fake: FakeFirebase;
    let pcA = '';
    let pcB = '';
    let a: Seen;
    /** What B saw as it joined (essay 2). */
    let joined: Seen;
    /** A's branches in Firebase once sent (essay 1). */
    let sentByA: Record<string, unknown> = {};

    /** One session of a PC: its process, ended by itself, then what it saw. */
    const session = async (dataDir: string, step: string): Promise<Seen> => {
        const { stdout } = await run(
            createRequire(__filename)('electron') as string,
            [
                '--import',
                'tsx',
                resolve(__dirname, 'testing/backup-two-pcs-scenarios.ts'),
                step,
            ],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                timeout: STEP_LIMIT_MS,
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    IPTVNATOR_E2E_DATA_DIR: dataDir,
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
        return JSON.parse(stdout.slice(at + RESULT.length)) as Seen;
    };

    /** The backup's branches: one user, Hugo's. */
    const branches = (): Record<string, unknown> => {
        const tree = fake.snapshot() as {
            users?: Record<string, Record<string, unknown>>;
        } | null;
        const users = tree?.users ?? {};
        const uids = Object.keys(users);
        if (uids.length !== 1) throw new Error(`${uids.length} users`);
        return users[uids[0]];
    };

    const each = (tree: Record<string, unknown>): Record<string, unknown> => {
        const kept: Record<string, unknown> = {};
        for (const branch of BRANCHES) kept[branch] = tree[branch];
        return kept;
    };

    beforeAll(async () => {
        fake = await startFakeFirebase();
        pcA = mkdtempSync(join(tmpdir(), 'aurora-pc-a-'));
        pcB = mkdtempSync(join(tmpdir(), 'aurora-pc-b-'));
    });

    afterAll(async () => {
        await fake?.close();
        for (const dir of [pcA, pcB])
            if (dir)
                rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });

    step(
        '1. PC A keeps its things, signs in and sends: Firebase holds them, never an address, a login or a password in clear',
        async () => {
            a = await session(pcA, 'a-keeps');
            expect(a.connect).toBeNull();
            expect(a.pending).toBe(0);
            // A itself shows all of them (the items are the right ones).
            expect(a.accounts).toHaveLength(1);
            expect(a.favorites).toHaveLength(1);
            expect(a.position).toBe(1234);
            expect(a.heardShown).toEqual(['movie:701']);
            expect(a.alsoInFrench).not.toBeNull();
            expect(a.coverSize).toBe('small');
            expect(a.hiddenCategories).toEqual([8]);
            const tree = branches();
            for (const branch of BRANCHES)
                expect({ [branch]: tree[branch] !== undefined }).toEqual({
                    [branch]: true,
                });
            expect(JSON.stringify(fake.snapshot())).not.toContain(
                'provider.test'
            );
            expect(JSON.stringify(fake.snapshot())).not.toContain('hugo-user');
            expect(JSON.stringify(fake.snapshot())).not.toContain('pw-secret');
            sentByA = each(tree);
        },
        ESSAY_LIMIT_MS
    );

    step(
        '2. PC B, empty, signs in: once its catalog came, it has all of A — « Aussi en français » filled at once',
        async () => {
            const b = await session(pcB, 'b-joins');
            joined = b;
            expect(b.empty).toEqual({ accounts: 0, content: 0 });
            expect(b.connect).toBeNull();
            expect(b.accounts).toHaveLength(1);
            expect(b.accounts[0]).toEqual({
                id: a.accounts[0].id,
                serverUrl: SERVER,
                username: USER,
            });
            expect(b.favorites).toHaveLength(1);
            expect(b.favorites[0]).toEqual({ type: 'movie', xtreamId: 901 });
            expect(b.position).toBe(1234);
            // The table the backup keeps, then the row « Aussi en français » reads.
            expect(b.heard).toEqual([
                { type: 'movie', xtreamId: 701, v: 'french' },
            ]);
            expect(b.heardShown).toEqual(['movie:701']);
            expect(b.alsoInFrench).toBe(a.alsoInFrench);
            expect(b.coverSize).toBe('small');
            expect(b.homeHidden).toBe(a.homeHidden);
            expect(b.hiddenCategories).toEqual([8]);
            // Essay 3's send, made by this same session.
            expect(b.sent).toBeNull();
            expect(b.pendingAfterSend).toBe(0);
        },
        ESSAY_LIMIT_MS
    );

    step('3. B’s start and send overwrite nothing of A in Firebase', () => {
        const tree = each(branches());
        for (const branch of BRANCHES)
            expect({ [branch]: tree[branch] }).toEqual({
                [branch]: sentByA[branch],
            });
    });

    step(
        '3 bis. the cause: B’s catalog import queues nothing of what the backup brought back',
        () => {
            expect(joined.marksBeforeCatalog).toEqual([]);
            expect(joined.marksAfterCatalog).toEqual([]);
        }
    );

    step(
        '4. « Restaurer » on A after a newer change of its own: nothing moves on A',
        async () => {
            const restored = await session(pcA, 'a-restores');
            expect(restored.restore).toBeNull();
            // The larger covers were still waiting in A's queue when Firebase was read.
            expect(restored.pendingBefore).toBeGreaterThan(0);
            expect(restored.coverSize).toBe('large');
            expect(restored.homeHidden).toBe(a.homeHidden);
            expect(restored.hiddenCategories).toEqual([8]);
            expect(restored.accounts).toEqual(a.accounts);
            expect(restored.favorites).toEqual(a.favorites);
            expect(restored.position).toBe(1234);
            expect(restored.heardShown).toEqual(['movie:701']);
        },
        ESSAY_LIMIT_MS
    );

    step(
        '5. « Restaurer » twice on B: nothing twice',
        async () => {
            const b = await session(pcB, 'b-restores-twice');
            expect(b.restores).toEqual([null, null]);
            expect(b.accounts).toHaveLength(1);
            expect(b.favorites).toHaveLength(1);
            expect(b.heard).toHaveLength(1);
            expect(b.position).toBe(1234);
        },
        ESSAY_LIMIT_MS
    );

    step(
        '5 bis. what he does on his phone is in A’s own base at its next start (the mobile app, 5.1)',
        async () => {
            const client = new FirebaseRestClient(fake.config);
            const signedIn = await client.signIn(EMAIL, PASSWORD);
            const account = await phoneHashedSegment(a.accounts[0].id);
            const at = Date.now();
            // As SQLite writes it, and `phone-values` after it.
            const date = new Date(at).toISOString().slice(0, 19);
            const added_at = date.replace('T', ' ');
            const film = { type: 'movie', xtream_id: 801, title: 'Fear' };
            const stop = { content_type: 'vod', content_xtream_id: 901 };
            const values: Record<string, Record<string, unknown>> = {
                put: { ...film, identity_conflict: 0, added_at, position: 0 },
                place: {
                    ...stop,
                    position_seconds: 4321,
                    duration_seconds: 7000,
                    updated_at: added_at,
                },
            };
            const mark = (
                key: string,
                kind: PhoneMark['kind'],
                type: string,
                id: string
            ): Omit<PhoneMark, 'seq'> => ({
                ...{ key, kind, account, type, id, changedAt: at },
                op: key === 'off' ? 'delete' : 'put',
            });
            const marks = [
                mark('off', 'favorite', 'movie', '901'),
                mark('put', 'favorite', 'movie', '801'),
                mark('place', 'position', 'vod', '901'),
            ].map((one, i) => ({ ...one, seq: i + 1 }));
            const sent = await sendPhoneMarks({
                client,
                session: signedIn,
                deviceId: 'phone-1',
                marks: () => marks.slice(),
                valueOf: ({ key }) => values[key],
                clearMarks: (gone) => void marks.splice(0, gone.length),
            });
            expect(sent).toMatchObject({ sent: 3, skipped: 0, error: null });

            const restored = await session(pcA, 'a-restores');
            expect(restored.favorites).toEqual([
                { type: 'movie', xtreamId: 801 },
            ]);
            expect(restored.position).toBe(4321);
        },
        ESSAY_LIMIT_MS
    );

    step('6. each PC ended by itself; its folder goes', () => {
        for (const dir of [pcA, pcB]) {
            rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
            expect(existsSync(dir)).toBe(false);
        }
    });

    step.inOneCase(
        'plays its steps in order, each from where the one before left the PCs'
    );
});
