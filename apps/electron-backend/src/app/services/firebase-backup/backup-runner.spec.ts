import type {
    BackupKind,
    BackupMark,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import { BACKUP_KIND_MODULES } from '@iptvnator/shared/database';
import { randomBytes } from 'node:crypto';
import { NOT_UNDER_AN_ACCOUNT } from './backup-account-reread';
import type { BackupConfig } from './backup-config';
import { FirebaseBackupRunner } from './backup-runner';
import type { BackupRunnerDeps, BackupRunnerStatus } from './backup-runner';
import { backupBranch, sendBackupMarks } from './backup-sender';
import { FirebaseRestClient } from './firebase-rest-client';
import type { FirebaseSession } from './firebase-rest-client';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';

/**
 * The engine against the fake Firebase (real HTTP on 127.0.0.1) and a base
 * in memory: the order (read-back, then sends), the failures, the stop.
 */

const SEP = String.fromCharCode(0x1f);
const k = (...parts: string[]): string => parts.join(SEP);
const ACCOUNT_ID = 'acc-1';

const NONE: BackupRestoreResult = {
    applied: 0,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
};

/** The base's queue and items, in memory (like `backup-restore.spec.ts`). */
class MemoryBase {
    private seq = 0;
    readonly marks = new Map<string, BackupMark>();
    private readonly items = new Map<string, Record<string, unknown>>();
    readonly applied: RemoteBackupItem[][] = [];
    failReads = false;

    put(kind: BackupKind, key: string, value: Record<string, unknown>): void {
        const id = `${kind}|${key}`;
        this.items.set(id, value);
        this.seq++;
        this.marks.set(id, {
            kind,
            key,
            op: 'put',
            changedAt: 1_000 + this.seq,
            seq: this.seq,
        });
    }

    readonly readMarks = (limit: number): BackupMark[] => {
        if (this.failReads) throw new Error('SQLITE_BUSY');
        return [...this.marks.values()]
            .sort((a, b) => a.seq - b.seq)
            .slice(0, limit);
    };

    readonly readItem = (mark: BackupMark): Record<string, unknown> | null => {
        const value = this.items.get(`${mark.kind}|${mark.key}`);
        return value === undefined ? null : { ...value };
    };

    readonly clearMark = (mark: BackupMark): boolean => {
        const id = `${mark.kind}|${mark.key}`;
        const current = this.marks.get(id);
        if (current === undefined || current.seq !== mark.seq) return false;
        this.marks.delete(id);
        return true;
    };

    readonly apply = (
        items: readonly RemoteBackupItem[]
    ): BackupRestoreResult => {
        this.applied.push([...items]);
        return { ...NONE, applied: items.length };
    };
}

function position(seconds: number): Record<string, unknown> {
    return {
        position_seconds: seconds,
        duration_seconds: 7000,
        updated_at: '2026-12-01 12:00:00',
    };
}

async function waitFor(check: () => boolean, ms = 4000): Promise<void> {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end) throw new Error('waitFor: timed out');
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
}

const pause = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

describe('FirebaseBackupRunner', () => {
    let fake: FakeFirebase;
    let session: FirebaseSession;
    let key: Buffer;
    let base: MemoryBase;
    let config: BackupConfig;
    let saved: FirebaseSession[];
    let statuses: BackupRunnerStatus[];
    let runner: FirebaseBackupRunner | null;
    /** While set, each answered PATCH waits for it before going back. */
    let hold: Promise<void> | null;
    let release: () => void;

    const patches = (): number =>
        fake.requests.filter((request) => request.method === 'PATCH').length;

    /** The first send (of what waited at start) done, nothing under way. */
    const idle = (engine: FirebaseBackupRunner): Promise<void> =>
        waitFor(
            () =>
                statuses.some((status) => status.state === 'sending') &&
                engine.status().state === 'ready'
        );

    const make = (
        overrides: Partial<BackupRunnerDeps> = {}
    ): FirebaseBackupRunner => {
        runner = new FirebaseBackupRunner({
            config: {
                read: () => config,
                saveSession: (next) => {
                    if (next !== null) saved.push(next);
                    config = { ...config, session: next };
                },
            },
            createClient: () => {
                const real = new FirebaseRestClient(fake.config);
                return {
                    read: real.read.bind(real),
                    update: async (...args) => {
                        const next = await real.update(...args);
                        if (hold !== null) await hold;
                        return next;
                    },
                };
            },
            readMarks: base.readMarks,
            readItem: base.readItem,
            clearMarks: (marks) => marks.forEach(base.clearMark),
            localAccountIds: () => [ACCOUNT_ID],
            apply: base.apply,
            intervalMs: 10,
            retryFirstMs: 20,
            retryMaxMs: 40,
            flushLimitMs: 2_000,
            onStatus: (status) => statuses.push(status),
            ...overrides,
        });
        return runner;
    };

    beforeEach(async () => {
        fake = await startFakeFirebase();
        const client = new FirebaseRestClient(fake.config);
        session = await client.signUp('hugo@example.test', 'Tres-Secret-42');
        key = randomBytes(32);
        base = new MemoryBase();
        saved = [];
        statuses = [];
        runner = null;
        hold = null;
        release = () => undefined;
        config = {
            settings: {
                apiKey: fake.config.apiKey,
                databaseUrl: fake.config.databaseUrl,
                email: 'hugo@example.test',
                deviceId: 'pc-1',
            },
            session,
            key,
        };
    });

    afterEach(async () => {
        runner?.stop();
        release();
        await fake.close();
    });

    it('does nothing at all when not configured', async () => {
        config = { settings: null, session: null, key: null };
        const before = fake.requests.length;
        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(60));
        const engine = make();

        await engine.start();
        engine.changed();
        expect(await engine.flushNow()).toBeNull();
        await pause(50);

        expect(engine.status().state).toBe('off');
        expect(fake.requests.length).toBe(before);
        expect(base.marks.size).toBe(1);
    });

    it('reads Firebase back before its first send', async () => {
        // Another PC wrote an episode's position in Firebase.
        const other = new MemoryBase();
        other.put('position', k(ACCOUNT_ID, 'episode', '303'), position(5555));
        const sent = await sendBackupMarks({
            client: new FirebaseRestClient(fake.config),
            session,
            key,
            deviceId: 'pc-2',
            readMarks: other.readMarks,
            readItem: other.readItem,
            clearMarks: (marks) => marks.forEach(other.clearMark),
        });
        expect(sent.error).toBeNull();

        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(1234));
        const from = fake.requests.length;
        const patchesBefore = patches();
        let patchesAtApply = -1;
        let turns = 0;
        const engine = make({
            apply: (items) => {
                patchesAtApply = patches();
                return base.apply(items);
            },
            // Never twice the same date: the read-back's, then the send's.
            now: () => Date.now() + turns++,
        });

        await engine.start();
        await waitFor(() => base.marks.size === 0);

        // The read-back reached the base before anything of this PC left.
        expect(base.applied.some((items) => items.length > 0)).toBe(true);
        expect(patchesAtApply).toBe(patchesBefore);

        const requests = fake.requests.slice(from);
        const firstPatch = requests.findIndex((r) => r.method === 'PATCH');
        const lastGet = requests.map((r) => r.method).lastIndexOf('GET');
        expect(firstPatch).toBeGreaterThan(-1);
        expect(lastGet).toBeGreaterThan(-1);
        expect(lastGet).toBeLessThan(firstPatch);
        expect(JSON.stringify(fake.snapshot())).toContain('1234');
        await idle(engine);
        const { lastError, lastReadBackAt, lastSuccessAt } = engine.status();
        expect(lastError).toBeNull();
        // The read-back keeps its own date: the send moved the other only.
        expect(lastReadBackAt).toEqual(expect.any(Number));
        expect(lastReadBackAt).toBeLessThan(Number(lastSuccessAt));
    });

    it('starts one engine when started twice', async () => {
        const engine = make();
        const first = engine.start();
        const second = engine.start();
        expect(second).toBe(first);
        await first;
        const restoring = statuses.filter((s) => s.state === 'restoring');
        expect(restoring.length).toBe(1);
    });

    it('sends a mark written during a send, with one send more for 100 changes', async () => {
        const engine = make();
        await engine.start();
        await idle(engine);
        const sendsBefore = statuses.filter(
            (s) => s.state === 'sending'
        ).length;

        hold = new Promise<void>((resolve) => {
            release = () => resolve();
        });
        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(111));
        engine.changed();
        await waitFor(() => patches() >= 1);
        // The first PATCH is answered, its reply held: a send under way.
        base.put('position', k(ACCOUNT_ID, 'episode', '303'), position(222));
        for (let i = 0; i < 100; i++) engine.changed();
        hold = null;
        release();

        await waitFor(() => base.marks.size === 0);
        await pause(100);
        const sends =
            statuses.filter((s) => s.state === 'sending').length - sendsBefore;
        expect(sends).toBe(2);
        const tree = JSON.stringify(fake.snapshot());
        expect(tree).toContain('111');
        expect(tree).toContain('222');
    });

    it('loses nothing when the network goes, then comes back', async () => {
        const engine = make();
        await engine.start();
        await idle(engine);

        fake.setOffline(true);
        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(4321));
        base.put('position', k(ACCOUNT_ID, 'episode', '303'), position(8765));
        engine.changed();
        await waitFor(() => engine.status().lastError === 'offline');
        expect(base.marks.size).toBe(2);

        fake.setOffline(false);
        await waitFor(() => base.marks.size === 0);
        const tree = JSON.stringify(fake.snapshot());
        expect(tree).toContain('4321');
        expect(tree).toContain('8765');
        await waitFor(() => engine.status().lastError === null);
    });

    it('reads back again later when the network is gone at start, and sends only after', async () => {
        fake.setOffline(true);
        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(999));
        const engine = make();
        await engine.start();
        expect(engine.status().state).toBe('restoring');
        expect(engine.status().lastError).toBe('offline');
        expect(engine.status().lastReadBackAt).toBeUndefined();
        await pause(60);
        expect(patches()).toBe(0);
        expect(base.marks.size).toBe(1);

        fake.setOffline(false);
        await waitFor(() => base.marks.size === 0);
        expect(engine.status().state).toBe('ready');
    });

    it('keeps the marks when the base fails, and says so', async () => {
        const errors: unknown[] = [];
        const engine = make({ log: (_message, error) => errors.push(error) });
        await engine.start();
        await idle(engine);

        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(77));
        base.failReads = true;
        engine.changed();
        await waitFor(() => engine.status().lastError === 'local');
        expect(base.marks.size).toBe(1);
        expect(errors.length).toBeGreaterThan(0);

        base.failReads = false;
        await waitFor(() => base.marks.size === 0);
    });

    it('stops trying until Hugo signs in again', async () => {
        config = {
            ...config,
            session: {
                ...session,
                idToken: 'refused-token',
                refreshToken: 'refused-refresh',
                expiresAt: 0,
            },
        };
        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(31));
        const engine = make();
        await engine.start();

        expect(engine.status().state).toBe('needs-sign-in');
        const after = fake.requests.length;
        engine.changed();
        expect(await engine.flushNow()).toBeNull();
        await pause(100);
        expect(fake.requests.length).toBe(after);
        expect(base.marks.size).toBe(1);

        // Signed in again, the service starts a new engine: what waited leaves.
        config = { ...config, session };
        engine.stop();
        const next = make();
        await next.start();
        await waitFor(() => base.marks.size === 0);
        expect(next.status().state).toBe('ready');
    });

    it('asks for the backup password when the key does not open the backup', async () => {
        base.put('account', ACCOUNT_ID, {
            id: ACCOUNT_ID,
            title: 'Mon compte',
            password: 'mot-de-passe',
        });
        const result = await sendBackupMarks({
            client: new FirebaseRestClient(fake.config),
            session,
            key,
            deviceId: 'pc-2',
            readMarks: base.readMarks,
            readItem: base.readItem,
            clearMarks: (marks) => marks.forEach(base.clearMark),
        });
        expect(result.error).toBeNull();

        const patchesBefore = patches();

        config = { ...config, key: randomBytes(32) };
        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(5));
        const engine = make({ localAccountIds: () => [] });
        await engine.start();

        expect(engine.status().state).toBe('needs-backup-key');
        expect(engine.status().lastError).toBe('unreadable');
        await pause(60);
        // Nothing sealed with the wrong key leaves.
        expect(patches()).toBe(patchesBefore);
        expect(base.marks.size).toBe(1);
    });

    it('says « needs the backup password » when Windows lost the key', async () => {
        config = { ...config, key: null };
        const before = fake.requests.length;
        const engine = make();
        await engine.start();
        expect(engine.status().state).toBe('needs-backup-key');
        expect(fake.requests.length).toBe(before);
    });

    it('sends nothing more once stopped during a send', async () => {
        const engine = make();
        await engine.start();
        await idle(engine);

        hold = new Promise<void>((resolve) => {
            release = () => resolve();
        });
        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(1));
        engine.changed();
        await waitFor(() => patches() === 1);
        // A mark the same send would take in its next round.
        base.put('position', k(ACCOUNT_ID, 'episode', '303'), position(2));
        engine.stop();
        const after = fake.requests.length;
        hold = null;
        release();

        await pause(150);
        engine.changed();
        expect(await engine.flushNow()).toBeNull();
        await pause(50);
        expect(fake.requests.length).toBe(after);
        expect(base.marks.size).toBe(1);
        expect(engine.status().state).toBe('off');
    });

    it('writes nothing in the base once stopped during the last read-back read', async () => {
        // Another PC's position waits in Firebase: the read-back would apply it.
        const other = new MemoryBase();
        other.put('position', k(ACCOUNT_ID, 'episode', '303'), position(5555));
        const sent = await sendBackupMarks({
            client: new FirebaseRestClient(fake.config),
            session,
            key,
            deviceId: 'pc-2',
            readMarks: other.readMarks,
            readItem: other.readItem,
            clearMarks: (marks) => marks.forEach(other.clearMark),
        });
        expect(sent.error).toBeNull();

        let applies = 0;
        let stoppedDuringRead = false;
        const engine = make({
            createClient: () => {
                const real = new FirebaseRestClient(fake.config);
                return {
                    // The stop lands while the last branch's answer comes back.
                    read: async (...args: Parameters<typeof real.read>) => {
                        const reply = await real.read(...args);
                        if (args[1][args[1].length - 1] === 'positions') {
                            engine.stop();
                            stoppedDuringRead = true;
                        }
                        return reply;
                    },
                    update: real.update.bind(real),
                } as Pick<FirebaseRestClient, 'read' | 'update'>;
            },
            apply: (items) => {
                applies++;
                return base.apply(items);
            },
        });
        const before = patches();

        await engine.start();
        await pause(80);

        expect(stoppedDuringRead).toBe(true);
        expect(applies).toBe(0);
        expect(base.applied).toHaveLength(0);
        expect(patches()).toBe(before);
        expect(engine.status().state).toBe('off');
    });

    it('waits for the send on flushNow, then gives the hand back', async () => {
        const engine = make();
        await engine.start();
        await idle(engine);

        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(4242));
        const result = await engine.flushNow();

        expect(result).not.toBeNull();
        expect(result?.error).toBeNull();
        expect(base.marks.size).toBe(0);
        expect(JSON.stringify(fake.snapshot())).toContain('4242');
    });

    it('gives the hand back at the limit when Firebase does not answer', async () => {
        const engine = make({ flushLimitMs: 80 });
        await engine.start();
        await idle(engine);

        hold = new Promise<void>((resolve) => {
            release = () => resolve();
        });
        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(6));
        const startedAt = Date.now();
        const result = await engine.flushNow();
        const took = Date.now() - startedAt;

        expect(result).toBeNull();
        expect(took).toBeGreaterThanOrEqual(70);
        expect(took).toBeLessThan(1_500);
        // Answered by Firebase but not yet cleared here: kept for later.
        expect(base.marks.size).toBe(1);
    });

    it('keeps each renewed session', async () => {
        config = { ...config, session: { ...session, expiresAt: 0 } };
        const engine = make();
        await engine.start();
        await idle(engine);

        expect(saved.length).toBeGreaterThan(0);
        expect(saved[0].idToken).not.toBe(session.idToken);
        expect(config.session?.expiresAt).toBeGreaterThan(Date.now());
    });

    describe('a branch read now and then (C298 b)', () => {
        const reads = (branch: string): number =>
            fake.requests.filter(
                (r) => r.method === 'GET' && r.path.endsWith(`/${branch}.json`)
            ).length;

        it('leaves a branch not due unread, and its items out of the check', async () => {
            const asked: number[] = [];
            const checked: (readonly string[])[] = [];
            const engine = make({
                readBackSkip: (now) => {
                    asked.push(now);
                    return ['heard'];
                },
                verify: (_places, skipped) => {
                    checked.push(skipped);
                    return 0;
                },
            });
            await engine.start();

            expect(asked).toHaveLength(1);
            expect(reads('heard')).toBe(0);
            for (const kind of ['account', 'favorite', 'setting', 'epg-link'])
                expect(reads(backupBranch(kind) as string)).toBe(1);
            expect(checked).toEqual([['heard']]);
        });

        // 5-RELECTURE-TITRES-ECOUTES-F3: 13 MB, never decoded in this process.
        it('hands the titles heard over as they came, once the rest is applied; the check leaves them out', async () => {
            const title = { type: 'movie', xtream_id: 11, n: 'Été', t: 1 };
            const other = new MemoryBase();
            other.put('heard', k(ACCOUNT_ID, 'movie', '11'), title);
            other.put('position', k(ACCOUNT_ID, 'vod', '101'), position(60));
            await sendBackupMarks({
                client: new FirebaseRestClient(fake.config),
                session,
                key,
                deviceId: 'pc-2',
                readMarks: other.readMarks,
                readItem: other.readItem,
                clearMarks: (marks) => marks.forEach(other.clearMark),
            });
            const handed: { text: string; accounts: string[] }[] = [];
            const appliedBefore: number[] = [];
            const checked: [string[], readonly string[]][] = [];
            const logged: string[] = [];
            const ids = [ACCOUNT_ID];
            const engine = make({
                createClient: () => new FirebaseRestClient(fake.config),
                localAccountIds: () => ids,
                readBackHeard: async (json, ties) => {
                    appliedBefore.push(base.applied.length);
                    handed.push({
                        text: Buffer.from(json).toString('utf8'),
                        accounts: [...ties.accounts.values()],
                    });
                    return {
                        result: { ...NONE, applied: 1, read: 1 },
                        marked: 2,
                        changed: true,
                    };
                },
                verify: (places, skipped) => {
                    checked.push([[...places.keys()], skipped]);
                    return 0;
                },
                log: (message) => logged.push(message),
            });
            await engine.start();

            expect(engine.status().lastError).toBeNull();
            expect(handed).toHaveLength(1);
            expect(handed[0].accounts).toEqual([ACCOUNT_ID]);
            expect(handed[0].text).toContain('"n":"Été"');
            expect(appliedBefore).toEqual([1]);
            expect(base.applied[0].map((item) => item.kind)).toEqual([
                'position',
            ]);
            expect(checked).toHaveLength(1);
            expect(checked[0][0]).toEqual([
                expect.stringMatching(/^positions[/]/),
            ]);
            expect(checked[0][1]).toEqual(['heard']);
            expect(logged).toEqual([
                'Firebase backup: 2 item(s) missing or different in Firebase',
            ]);

            // An account added: the same way, or its check would take every
            // title for one missing in Firebase.
            ids.push('acc-2');
            engine.catalogImported();
            await waitFor(() => checked.length === 2);
            expect(handed).toHaveLength(2);
            expect(checked[1][1]).toEqual([...NOT_UNDER_AN_ACCOUNT, 'heard']);
        });

        it('the titles heard not taken: the read-back failed, nothing is checked, and it starts again', async () => {
            let tries = 0;
            let checks = 0;
            const engine = make({
                createClient: () => new FirebaseRestClient(fake.config),
                readBackHeard: async () => {
                    tries += 1;
                    if (tries === 1) throw new Error('worker gone');
                    return {
                        result: { ...NONE, read: 0 },
                        marked: 0,
                        changed: false,
                    };
                },
                verify: () => {
                    checks += 1;
                    return 0;
                },
            });
            await engine.start();
            expect(engine.status().lastError).toBe('local');
            expect(checks).toBe(0);

            await waitFor(() => engine.status().state === 'ready');
            expect(tries).toBe(2);
            expect(checks).toBe(1);
        });

        it('reads and checks every branch when the base cannot say which are due', async () => {
            const checked: (readonly string[])[] = [];
            const errors: unknown[] = [];
            const engine = make({
                readBackSkip: () => {
                    throw new Error('SQLITE_BUSY');
                },
                verify: (_places, skipped) => {
                    checked.push(skipped);
                    return 0;
                },
                log: (_message, error) => errors.push(error),
            });
            await engine.start();

            expect(reads('heard')).toBe(1);
            expect(checked).toEqual([[]]);
            expect(errors).toHaveLength(1);
            expect(engine.status().lastError).toBeNull();
        });

        it('asks again at each read-back, after one that failed too', async () => {
            fake.setOffline(true);
            const asked: number[] = [];
            const engine = make({
                readBackSkip: (now) => {
                    asked.push(now);
                    return [];
                },
            });
            await engine.start();
            expect(engine.status().lastError).toBe('offline');
            expect(asked).toHaveLength(1);

            fake.setOffline(false);
            await waitFor(() => engine.status().state === 'ready');
            expect(asked.length).toBeGreaterThanOrEqual(2);
        });
    });

    describe('an account added after the read-back (3R-FIREBASE-RELIRE-COMPTE-NEUF)', () => {
        const ACCOUNT_B = 'acc-2';
        const ACCOUNT_C = 'acc-3';
        const UNDER_AN_ACCOUNT = ['favorite', 'recent', 'position'].concat(
            BACKUP_KIND_MODULES.filter((m) => m.shape === 'account').map(
                (m) => m.kind
            )
        );
        const OTHERS = ['account'].concat(
            BACKUP_KIND_MODULES.filter((m) => m.shape !== 'account').map(
                (m) => m.kind
            )
        );
        let ids: string[];
        let apply: jest.Mock<
            BackupRestoreResult,
            [readonly RemoteBackupItem[]]
        >;
        let checked: (readonly string[])[];
        /** `read` each GET of a branch (its name), `verify` each check. */
        let events: string[];
        let onVerify: () => void;
        let holdReads: Promise<void> | null;
        let releaseReads: () => void;

        const gets = (): number =>
            fake.requests.filter((r) => r.method === 'GET').length;
        const readsOf = (kind: string): number =>
            fake.requests.filter(
                (r) =>
                    r.method === 'GET' &&
                    r.path.endsWith(`/${backupBranch(kind) as string}.json`)
            ).length;
        const readsOfEach = (kinds: readonly string[]): number[] =>
            kinds.map(readsOf);
        const reads = readsOf;
        /** Each write to Firebase (a send). */
        const writes = (): number =>
            fake.requests.filter(
                (r) => r.method === 'PATCH' || r.method === 'PUT'
            ).length;
        const holdNextReads = (): void => {
            holdReads = new Promise<void>((resolve) => {
                releaseReads = () => {
                    holdReads = null;
                    resolve();
                };
            });
        };

        /** Another PC kept B's position in Firebase. */
        const seedB = async (): Promise<void> => {
            const other = new MemoryBase();
            other.put('position', k(ACCOUNT_B, 'vod', '202'), position(777));
            const sent = await sendBackupMarks({
                client: new FirebaseRestClient(fake.config),
                session,
                key,
                deviceId: 'pc-2',
                readMarks: other.readMarks,
                readItem: other.readItem,
                clearMarks: (marks) => marks.forEach(other.clearMark),
            });
            expect(sent.error).toBeNull();
        };

        const makeB = (
            overrides: Partial<BackupRunnerDeps> = {}
        ): FirebaseBackupRunner =>
            make({
                createClient: () => {
                    const real = new FirebaseRestClient(fake.config);
                    return {
                        read: async <T = unknown>(
                            current: FirebaseSession,
                            path: readonly string[]
                        ) => {
                            events.push(`read ${path[path.length - 1]}`);
                            if (holdReads !== null) await holdReads;
                            return real.read<T>(current, path);
                        },
                        update: real.update.bind(real),
                    };
                },
                localAccountIds: () => ids,
                apply,
                verify: (_places, skipped) => {
                    checked.push(skipped);
                    events.push('verify');
                    onVerify();
                    return 0;
                },
                ...overrides,
            });

        const startB = async (
            overrides: Partial<BackupRunnerDeps> = {}
        ): Promise<FirebaseBackupRunner> => {
            const engine = makeB(overrides);
            await engine.start();
            expect(engine.status().state).toBe('ready');
            return engine;
        };

        beforeEach(() => {
            ids = [ACCOUNT_ID];
            apply = jest.fn((items: readonly RemoteBackupItem[]) =>
                base.apply(items)
            );
            checked = [];
            events = [];
            onVerify = () => undefined;
            holdReads = null;
            releaseReads = () => undefined;
        });

        afterEach(() => {
            releaseReads();
        });

        it('an account added after the read-back has its branches read again', async () => {
            await seedB();
            const engine = await startB();
            const applies = apply.mock.calls.length;
            const under = readsOfEach(UNDER_AN_ACCOUNT);
            const others = readsOfEach(OTHERS);

            ids = [ACCOUNT_ID, ACCOUNT_B];
            engine.catalogImported();
            await waitFor(() => checked.length === 2);
            await pause(50);

            // Exactly one read more: each branch under an account, never the others.
            expect(readsOfEach(UNDER_AN_ACCOUNT)).toEqual(
                under.map((n) => n + 1)
            );
            expect(readsOfEach(OTHERS)).toEqual(others);
            expect(NOT_UNDER_AN_ACCOUNT).toContain('account');
            for (const kind of UNDER_AN_ACCOUNT)
                expect(NOT_UNDER_AN_ACCOUNT).not.toContain(kind);
            expect(apply).toHaveBeenCalledTimes(applies + 1);
            // The 2nd argument: the clock's offset (3R-FIREBASE-HORLOGE).
            expect(apply).toHaveBeenCalledWith(
                [
                    expect.objectContaining({
                        kind: 'position',
                        key: k(ACCOUNT_B, 'vod', '202'),
                        value: expect.objectContaining({
                            position_seconds: 777,
                        }),
                    }),
                ],
                expect.any(Number)
            );
            expect(checked).toEqual([[], NOT_UNDER_AN_ACCOUNT]);
            expect(engine.status().state).toBe('ready');
            expect(engine.status().lastError).toBeNull();
        });

        it('no new account, no read', async () => {
            const engine = await startB();
            const startGets = gets();

            engine.catalogImported();
            engine.catalogImported();
            await pause(100);

            expect(gets()).toBe(startGets);
            expect(checked).toHaveLength(1);
        });

        it('an account deleted: no read', async () => {
            ids = [ACCOUNT_ID, ACCOUNT_B];
            const engine = await startB();
            const startGets = gets();

            ids = [ACCOUNT_ID];
            engine.accountsRemoved();
            engine.catalogImported();
            await pause(100);

            expect(gets()).toBe(startGets);
            expect(checked).toHaveLength(1);
        });

        it('an account deleted then brought back with its id is read again', async () => {
            await seedB();
            ids = [ACCOUNT_ID, ACCOUNT_B];
            const engine = await startB();

            ids = [ACCOUNT_ID];
            engine.accountsRemoved();
            ids = [ACCOUNT_ID, ACCOUNT_B];
            engine.catalogImported();
            await waitFor(() => checked.length === 2);
            await pause(50);

            expect(checked).toEqual([[], NOT_UNDER_AN_ACCOUNT]);
        });

        it('stopped, signed out or off: no read', async () => {
            // Stopped: « Se déconnecter », the app closing.
            const stopped = await startB();
            stopped.stop();
            const afterStop = gets();
            ids = [ACCOUNT_ID, ACCOUNT_B];
            stopped.catalogImported();
            await pause(100);
            expect(gets()).toBe(afterStop);

            // Signed out, the backup password lost, not configured.
            const states: string[] = [];
            for (const next of [
                { ...config, session: null },
                { ...config, key: null },
                { settings: null, session: null, key: null },
            ]) {
                config = next;
                ids = [ACCOUNT_ID];
                const engine = makeB();
                await engine.start();
                states.push(engine.status().state);
                const before = gets();
                ids = [ACCOUNT_ID, ACCOUNT_B];
                engine.catalogImported();
                await pause(50);
                expect(gets()).toBe(before);
                engine.stop();
            }
            expect(states).toEqual([
                'needs-sign-in',
                'needs-backup-key',
                'off',
            ]);
            expect(checked).toHaveLength(1);
        });

        it('stopped during the read: nothing applied, nothing noted', async () => {
            await seedB();
            const engine = await startB();
            const applies = apply.mock.calls.length;

            ids = [ACCOUNT_ID, ACCOUNT_B];
            holdNextReads();
            engine.catalogImported();
            engine.stop();
            releaseReads();
            await pause(100);

            expect(apply).toHaveBeenCalledTimes(applies);
            expect(checked).toHaveLength(1);
            expect(engine.status().state).toBe('off');
        });

        it('one read at a time', async () => {
            const engine = await startB();
            const heard = `read ${backupBranch('heard') as string}`;

            ids = [ACCOUNT_ID, ACCOUNT_B];
            holdNextReads();
            engine.catalogImported();
            // Two signals more while it is on its way: kept for after it.
            engine.catalogImported();
            engine.catalogImported();
            // A third account, come after the read tied its items: one read more, after.
            onVerify = () => {
                if (checked.length !== 2) return;
                ids = [ACCOUNT_ID, ACCOUNT_B, ACCOUNT_C];
                engine.catalogImported();
            };
            await pause(50);
            releaseReads();
            await waitFor(() => checked.length === 3);
            await pause(100);

            expect(checked).toHaveLength(3);
            // Each read only once the one before was checked.
            expect(
                events.filter((event) => event === heard || event === 'verify')
            ).toEqual([heard, 'verify', heard, 'verify', heard, 'verify']);
        });

        it('an account come while the read is on its way is tied by it: no read more', async () => {
            const engine = await startB();

            ids = [ACCOUNT_ID, ACCOUNT_B];
            holdNextReads();
            engine.catalogImported();
            ids = [ACCOUNT_ID, ACCOUNT_B, ACCOUNT_C];
            engine.catalogImported();
            releaseReads();
            await waitFor(() => checked.length === 2);
            await pause(100);

            expect(checked).toHaveLength(2);
        });

        it('a failed read applies nothing and keeps sending', async () => {
            await seedB();
            const messages: string[] = [];
            const engine = await startB({
                log: (message) => messages.push(message),
            });
            const applies = apply.mock.calls.length;

            fake.setOffline(true);
            ids = [ACCOUNT_ID, ACCOUNT_B];
            engine.catalogImported();
            await waitFor(() =>
                messages.some((m) => m.includes('an account added'))
            );

            expect(apply).toHaveBeenCalledTimes(applies);
            expect(checked).toHaveLength(1);
            expect(engine.status().state).toBe('ready');

            fake.setOffline(false);
            base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(4321));
            engine.changed();
            await waitFor(() => base.marks.size === 0);
            expect(JSON.stringify(fake.snapshot())).toContain('4321');
            expect(engine.status().state).toBe('ready');
        });

        it('after a failed read, the account stays new: the next signal reads it', async () => {
            await seedB();
            const engine = await startB();

            fake.setOffline(true);
            ids = [ACCOUNT_ID, ACCOUNT_B];
            engine.catalogImported();
            await pause(100);
            fake.setOffline(false);
            engine.catalogImported();
            await waitFor(() => checked.length === 2);

            expect(apply).toHaveBeenLastCalledWith(
                [expect.objectContaining({ key: k(ACCOUNT_B, 'vod', '202') })],
                expect.any(Number)
            );
        });

        it('a signal during the start read-back is looked at once it ended', async () => {
            await seedB();
            onVerify = () => {
                if (checked.length !== 1) return;
                // Its items already tied: B came after them.
                ids = [ACCOUNT_ID, ACCOUNT_B];
                runner?.catalogImported();
            };
            await startB();
            await waitFor(() => checked.length === 2);
            await pause(50);

            expect(checked).toEqual([[], NOT_UNDER_AN_ACCOUNT]);
            expect(apply).toHaveBeenLastCalledWith(
                [expect.objectContaining({ key: k(ACCOUNT_B, 'vod', '202') })],
                expect.any(Number)
            );
        });

        it('an account read while items still waited for its catalog is read once more, then no more', async () => {
            await seedB();
            const engine = await startB({
                apply: (items) => ({ ...base.apply(items), waiting: 1 }),
            });

            ids = [ACCOUNT_ID, ACCOUNT_B];
            engine.catalogImported();
            await waitFor(() => checked.length === 2);
            // Its series saved after its films: the next signal reads it again.
            engine.catalogImported();
            await waitFor(() => checked.length === 3);
            engine.catalogImported();
            await pause(100);

            expect(checked).toHaveLength(3);
        });

        // A read of an account added never crosses a send (correctif du
        // croisement, 4 Dec 2026): the read's `apply` would find no mark of
        // what the send just wrote, and take back the older value it read.
        /** A client whose writes, once `hold()`, wait for `release()`. */
        const heldWrites = () => {
            let on = false;
            let started = false;
            let release: () => void = () => undefined;
            const held = new Promise<void>((resolve) => {
                release = () => resolve();
            });
            const overrides: Partial<BackupRunnerDeps> = {
                createClient: () => {
                    const real = new FirebaseRestClient(fake.config);
                    return {
                        read: real.read.bind(real),
                        update: async (
                            current: FirebaseSession,
                            at: readonly string[],
                            changes: Readonly<Record<string, unknown>>
                        ) => {
                            if (on) {
                                started = true;
                                await held;
                            }
                            return real.update(current, at, changes);
                        },
                    };
                },
            };
            const hold = (): void => {
                on = true;
            };
            return { overrides, hold, started: () => started, release };
        };

        it("an account added while a send is on its way: its read waits for the send's end", async () => {
            const send = heldWrites();
            const engine = await startB(send.overrides);
            send.hold();
            base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(4321));
            engine.changed();
            await waitFor(send.started);
            const heardBefore = reads('heard');

            ids = [ACCOUNT_ID, ACCOUNT_B];
            engine.catalogImported();
            await pause(100);

            expect(reads('heard')).toBe(heardBefore);
            send.release();
            await waitFor(() => reads('heard') === heardBefore + 1, 3000);
            expect(base.marks.size).toBe(0);
        });

        it('stopped while a read of an account added waits for a send: no read leaves', async () => {
            const send = heldWrites();
            const engine = await startB(send.overrides);
            send.hold();
            base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(4321));
            engine.changed();
            await waitFor(send.started);
            const getsBefore = gets();

            ids = [ACCOUNT_ID, ACCOUNT_B];
            engine.catalogImported();
            engine.stop();
            send.release();
            await pause(150);

            expect(gets()).toBe(getsBefore);
            expect(checked).toHaveLength(1);
            expect(engine.status().state).toBe('off');
        });

        it('stopped while a send waits for the read of an account added: nothing stays blocked, nothing more leaves', async () => {
            const engine = await startB();
            const writesBefore = writes();
            const applies = apply.mock.calls.length;
            holdNextReads();
            ids = [ACCOUNT_ID, ACCOUNT_B];
            engine.catalogImported();
            base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(4321));
            const flushed = engine.flushNow();
            await pause(50);
            engine.stop();
            releaseReads();

            // The send ran to its end (never the flush's time limit: null).
            expect(await flushed).toEqual(
                expect.objectContaining({ sent: 0, error: 'offline' })
            );
            await pause(100);
            expect(writes()).toBe(writesBefore);
            expect(apply).toHaveBeenCalledTimes(applies);
            expect(checked).toHaveLength(1);
            expect(base.marks.size).toBe(1);
        });

        it('a send asked during the read of an account added waits for the read, and still leaves', async () => {
            const engine = await startB();
            const writesBefore = writes();
            holdNextReads();
            ids = [ACCOUNT_ID, ACCOUNT_B];
            engine.catalogImported();
            base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(4321));
            engine.changed();
            await pause(100);

            expect(writes()).toBe(writesBefore);
            releaseReads();
            await waitFor(() => base.marks.size === 0, 3000);
            expect(engine.status().lastError).toBeNull();
            expect(JSON.stringify(fake.snapshot())).toContain('4321');
            expect(checked).toHaveLength(2);
        });

        it('the race: a position sent during a read of an account added never goes back to the older value', async () => {
            const KEY = k(ACCOUNT_ID, 'vod', '101');
            const positions = backupBranch('position') as string;
            let gate: Promise<void> | null = null;
            let openGate: () => void = () => undefined;
            let positionRead = false;
            /** The PC's own row, as `applyBackupItems` writes it. */
            let pc: unknown;
            apply = jest.fn((items: readonly RemoteBackupItem[]) => {
                for (const item of items) {
                    if (item.kind !== 'position' || item.key !== KEY) continue;
                    // backup-restore-items.ts:409-410: only a waiting mark
                    // keeps the PC's own; applyPosition compares no date.
                    const mark = base.marks.get(`position|${KEY}`);
                    if (mark !== undefined && mark.changedAt >= item.at)
                        continue;
                    pc = item.value;
                }
                return base.apply(items);
            });
            const engine = await startB({
                createClient: () => {
                    const real = new FirebaseRestClient(fake.config);
                    return {
                        // The branch is read as it is now, then held.
                        read: async <T = unknown>(
                            current: FirebaseSession,
                            path: readonly string[]
                        ) => {
                            const got = await real.read<T>(current, path);
                            if (path[path.length - 1] === positions) {
                                positionRead = true;
                                if (gate !== null) await gate;
                            }
                            return got;
                        },
                        update: real.update.bind(real),
                    };
                },
            });
            // Firebase has the position at t1 (1001)...
            base.put('position', KEY, position(1111));
            engine.changed();
            await waitFor(() => base.marks.size === 0);
            // ...the PC at t2 (1002), its mark waiting.
            base.put('position', KEY, position(2222));
            pc = position(2222);
            gate = new Promise<void>((resolve) => {
                openGate = () => resolve();
            });
            positionRead = false;

            ids = [ACCOUNT_ID, ACCOUNT_B];
            engine.catalogImported();
            await waitFor(() => positionRead);
            engine.changed();
            await pause(150);
            openGate();
            await waitFor(
                () => checked.length === 2 && base.marks.size === 0,
                3000
            );

            expect(pc).toEqual(position(2222));
            const tree = JSON.stringify(fake.snapshot());
            expect(tree).toMatch(/position_seconds\\?":2222\b/);
            expect(tree).not.toMatch(/position_seconds\\?":1111\b/);
        });
    });
});
