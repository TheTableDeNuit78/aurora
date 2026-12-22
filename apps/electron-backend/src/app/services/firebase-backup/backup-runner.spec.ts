import type {
    BackupKind,
    BackupMark,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import { randomBytes } from 'node:crypto';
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
            clearMark: base.clearMark,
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
            clearMark: other.clearMark,
        });
        expect(sent.error).toBeNull();

        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(1234));
        const from = fake.requests.length;
        const patchesBefore = patches();
        let patchesAtApply = -1;
        const engine = make({
            apply: (items) => {
                patchesAtApply = patches();
                return base.apply(items);
            },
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
        expect(engine.status().lastError).toBeNull();
        expect(engine.status().lastSuccessAt).not.toBeNull();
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

        config = { ...config, session };
        await engine.signedIn();
        await waitFor(() => base.marks.size === 0);
        expect(engine.status().state).toBe('ready');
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
            clearMark: base.clearMark,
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
            clearMark: other.clearMark,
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
});
