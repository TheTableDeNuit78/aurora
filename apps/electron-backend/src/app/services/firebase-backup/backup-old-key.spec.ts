/**
 * 3R-FIREBASE-ANCIENNE-CLE-ECRIT (Hugo, 6 Dec 2026 at 23:21): after the
 * backup password changed on PC A, PC B — still on the OLD key, its token
 * alive for up to an hour — sent its accounts sealed with the old key, and
 * every other PC stopped on « Ce mot de passe n'ouvre pas la sauvegarde de
 * ce compte ». Two PCs on the fake Firebase: B checks its key against
 * `users/<uid>/backupKey/check` before writing; changed, it writes nothing,
 * keeps its queue and asks for the password again.
 */
import type {
    BackupKind,
    BackupMark,
    BackupRestoreResult,
} from '@iptvnator/shared/database';
import { randomBytes } from 'node:crypto';
import type { BackupConfig } from './backup-config';
import { keyCheck, newKeyParams, seal } from './backup-crypto';
import {
    BACKUP_KEY_BRANCH,
    BACKUP_KEY_FRESH_MS,
    BackupKeyGuard,
} from './backup-key';
import { FirebaseBackupRunner } from './backup-runner';
import type { BackupRunnerDeps, BackupRunnerStatus } from './backup-runner';
import { backupPath, sendBackupMarks } from './backup-sender';
import { FirebaseRestClient } from './firebase-rest-client';
import type { FirebaseSession } from './firebase-rest-client';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';

const SEP = String.fromCharCode(0x1f);
const k = (...parts: string[]): string => parts.join(SEP);
const ACCOUNT_ID = 'acc-1';
const ACCOUNT: Record<string, unknown> = {
    name: 'Mon IPTV',
    serverUrl: 'http://iptv.example.test',
    username: 'hugo',
    password: 'motdepasse',
};

class MemoryBase {
    private seq = 0;
    readonly marks = new Map<string, BackupMark>();
    private readonly items = new Map<string, Record<string, unknown>>();

    put(kind: BackupKind, key: string, value: Record<string, unknown>): void {
        const id = `${kind}|${key}`;
        this.items.set(id, value);
        this.seq++;
        this.marks.set(id, {
            kind,
            key,
            op: 'put',
            changedAt: Date.now(),
            seq: this.seq,
        });
    }

    readonly readMarks = (limit: number): BackupMark[] =>
        [...this.marks.values()].sort((a, b) => a.seq - b.seq).slice(0, limit);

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

    readonly apply = (): BackupRestoreResult => ({
        applied: 0,
        kept: 0,
        waiting: 0,
        unchanged: 0,
        ignored: 0,
        failed: 0,
    });
}

function position(seconds: number): Record<string, unknown> {
    return {
        position_seconds: seconds,
        duration_seconds: 7000,
        updated_at: '2026-12-07 02:00:00',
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

describe('a PC left on the old backup key (3R-FIREBASE-ANCIENNE-CLE-ECRIT)', () => {
    let fake: FakeFirebase;
    let session: FirebaseSession;
    /** The key every PC drew from the old password: B keeps it. */
    let key: Buffer;
    let base: MemoryBase;
    let config: BackupConfig;
    let statuses: BackupRunnerStatus[];
    let runner: FirebaseBackupRunner | null;

    const accountPath = (): string =>
        backupPath({ kind: 'account', key: ACCOUNT_ID }) as string;

    /** What Firebase holds under `users/<uid>/<path>`; `null` for nothing. */
    const branchAt = (...path: string[]): unknown => {
        let node: unknown = fake.snapshot();
        for (const part of ['users', session.uid, ...path]) {
            if (typeof node !== 'object' || node === null) return null;
            node = (node as Record<string, unknown>)[part] ?? null;
        }
        return node;
    };

    const checkReads = (): number =>
        fake.requests.filter(
            (request) =>
                request.method === 'GET' &&
                request.path.endsWith(`/${BACKUP_KEY_BRANCH}/check.json`)
        ).length;

    const patches = (): number =>
        fake.requests.filter((request) => request.method === 'PATCH').length;

    /** An account sealed with `sealKey` at its place, as a PC sends it. */
    const sealedAccount = (sealKey: Buffer, by: string, name: string) => {
        const path = accountPath();
        const value = { ...ACCOUNT, name, id: ACCOUNT_ID };
        return { v: seal(value, sealKey, path), at: Date.now(), by };
    };

    /** PC A changes the password: a new key, its check, the accounts sealed again. */
    const changePasswordOnA = (): void => {
        const newKey = randomBytes(32);
        fake.seed(['users', session.uid, BACKUP_KEY_BRANCH], {
            params: newKeyParams(),
            check: keyCheck(newKey),
        });
        fake.seed(
            ['users', session.uid, ...accountPath().split('/')],
            sealedAccount(newKey, 'pc-a', 'Mon IPTV (A)')
        );
    };

    /** The start's read-back done, its first send ended, nothing under way. */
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
                    config = { ...config, session: next };
                },
            },
            createClient: () => new FirebaseRestClient(fake.config),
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

    /** B, started on the old key: its read-back done, its queue empty. */
    const startB = async (): Promise<FirebaseBackupRunner> => {
        const engine = make();
        await engine.start();
        await idle(engine);
        return engine;
    };

    beforeEach(async () => {
        fake = await startFakeFirebase();
        const client = new FirebaseRestClient(fake.config);
        session = await client.signUp('hugo@example.test', 'Tres-Secret-42');
        key = randomBytes(32);
        // The old password's key, as the first sign-in left it, and the
        // account already sent with it.
        fake.seed(['users', session.uid, BACKUP_KEY_BRANCH], {
            params: newKeyParams(),
            check: keyCheck(key),
        });
        fake.seed(
            ['users', session.uid, ...accountPath().split('/')],
            sealedAccount(key, 'pc-b', 'Mon IPTV')
        );
        base = new MemoryBase();
        statuses = [];
        runner = null;
        config = {
            settings: {
                apiKey: fake.config.apiKey,
                databaseUrl: fake.config.databaseUrl,
                email: 'hugo@example.test',
                deviceId: 'pc-b',
            },
            session,
            key,
        };
    });

    afterEach(async () => {
        runner?.stop();
        await fake.close();
    });

    it('B, on the old key after A changed the password, writes nothing, keeps its queue and asks for the password', async () => {
        const engine = await startB();
        changePasswordOnA();
        const before = branchAt('accounts');
        const writesBefore = patches();
        base.put('account', ACCOUNT_ID, { ...ACCOUNT, name: 'Renamed on B' });
        const queueBefore = base.readMarks(100).length;

        engine.changed();
        await waitFor(
            () =>
                engine.status().lastError === 'unreadable' ||
                base.marks.size === 0
        );
        // A loop of retries (every 20 to 40 ms here) would show by now.
        await pause(150);

        expect(branchAt('accounts')).toEqual(before);
        expect(engine.status().state).toBe('needs-backup-key');
        expect(base.readMarks(100)).toHaveLength(queueBefore);
        expect(patches()).toBe(writesBefore);
        expect(engine.status().lastError).toBe('unreadable');

        // No retry of its own, a change or a flush: nothing more is asked.
        const requests = fake.requests.length;
        engine.changed();
        await expect(engine.flushNow()).resolves.toBeNull();
        await pause(150);
        expect(fake.requests.length).toBe(requests);
        expect(base.readMarks(100)).toHaveLength(queueBefore);
    });

    it('B, with the right key, sends as before, the check read first', async () => {
        const engine = await startB();
        const before = branchAt('accounts');
        base.put('account', ACCOUNT_ID, { ...ACCOUNT, name: 'Renamed on B' });

        engine.changed();
        await waitFor(() => base.marks.size === 0);

        expect(branchAt('accounts')).not.toEqual(before);
        expect(engine.status().state).toBe('ready');
        expect(engine.status().lastError).toBeNull();
        // Once at the start, once right before the sealed account left.
        expect(checkReads()).toBe(2);
        const methods = fake.requests
            .filter((request) => request.path.includes('/users/'))
            .map((request) =>
                request.method === 'GET' &&
                request.path.endsWith(`/${BACKUP_KEY_BRANCH}/check.json`)
                    ? 'check'
                    : request.method
            );
        expect(methods.filter((method) => method === 'PATCH')).toHaveLength(1);
        expect(methods[methods.indexOf('PATCH') - 1]).toBe('check');
    });

    it('B, started after A changed the password with nothing sealed to open, asks for it at once and sends nothing', async () => {
        fake.seed(['users', session.uid, 'accounts'], null);
        fake.seed(['users', session.uid, BACKUP_KEY_BRANCH], {
            params: newKeyParams(),
            check: keyCheck(randomBytes(32)),
        });
        base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(60));
        base.put('account', ACCOUNT_ID, { ...ACCOUNT, name: 'Renamed on B' });
        const queueBefore = base.readMarks(100).length;

        const engine = make();
        await engine.start();
        await pause(100);

        expect(engine.status().state).toBe('needs-backup-key');
        expect(engine.status().lastError).toBe('unreadable');
        expect(patches()).toBe(0);
        expect(branchAt('accounts')).toBeNull();
        expect(branchAt('positions')).toBeNull();
        expect(base.readMarks(100)).toHaveLength(queueBefore);
        await expect(engine.flushNow()).resolves.toBeNull();
        expect(patches()).toBe(0);
    });

    it('without network during the check: nothing written, a retry planned, never needs-backup-key', async () => {
        const engine = await startB();
        const before = branchAt('accounts');
        base.put('account', ACCOUNT_ID, { ...ACCOUNT, name: 'Renamed on B' });

        fake.setOffline(true);
        engine.changed();
        await waitFor(() => engine.status().lastError === 'offline');
        await pause(60);
        fake.setOffline(false);
        const back = fake.requests.length;
        expect(branchAt('accounts')).toEqual(before);
        expect(base.marks.size).toBe(1);

        // The retry planned leaves on its own, and checks before writing.
        await waitFor(() => base.marks.size === 0);
        expect(branchAt('accounts')).not.toEqual(before);
        const after = fake.requests.slice(back).map((request) => request.path);
        expect(after[0]).toMatch(/\/backupKey\/check\.json$/);
        expect(
            statuses.some((status) => status.state === 'needs-backup-key')
        ).toBe(false);
        expect(engine.status().state).toBe('ready');
    });

    it('an old account without a check sends without blocking, and never writes one', async () => {
        fake.seed(['users', session.uid, BACKUP_KEY_BRANCH], null);
        const engine = await startB();
        const before = branchAt('accounts');
        base.put('account', ACCOUNT_ID, { ...ACCOUNT, name: 'Renamed on B' });

        engine.changed();
        await waitFor(() => base.marks.size === 0);

        expect(branchAt('accounts')).not.toEqual(before);
        expect(engine.status().state).toBe('ready');
        expect(branchAt(BACKUP_KEY_BRANCH)).toBeNull();
    });

    it('reads the check once at the start, then once per send of an account, never for 10 sends of positions nor an empty queue', async () => {
        const engine = await startB();
        expect(checkReads()).toBe(1);
        await expect(engine.flushNow()).resolves.toMatchObject({ sent: 0 });
        expect(checkReads()).toBe(1);

        // Under 5 min after the start's check: positions, in clear, leave.
        for (let i = 1; i <= 10; i++) {
            base.put('position', k(ACCOUNT_ID, 'vod', '101'), position(i));
            await expect(engine.flushNow()).resolves.toMatchObject({
                sent: 1,
                error: null,
            });
        }
        expect(checkReads()).toBe(1);

        for (let i = 1; i <= 10; i++) {
            base.put('account', ACCOUNT_ID, { ...ACCOUNT, name: `Nom ${i}` });
            await expect(engine.flushNow()).resolves.toMatchObject({
                sent: 1,
                error: null,
            });
        }
        expect(checkReads()).toBe(11);
        expect(patches()).toBe(20);
    });

    it('the sender, told the key changed, removes nothing, not even a put whose row is gone', async () => {
        base.put('account', ACCOUNT_ID, { ...ACCOUNT, name: 'Renamed on B' });
        const goneKey = k(ACCOUNT_ID, 'vod', '999');
        base.marks.set(`position|${goneKey}`, {
            kind: 'position',
            key: goneKey,
            op: 'put',
            changedAt: Date.now(),
            seq: 99,
        });
        const asked: boolean[] = [];

        const result = await sendBackupMarks({
            client: new FirebaseRestClient(fake.config),
            session,
            key,
            deviceId: 'pc-b',
            readMarks: base.readMarks,
            readItem: base.readItem,
            clearMarks: (marks) => marks.forEach(base.clearMark),
            checkKey: (current, sealed) => {
                asked.push(sealed);
                return Promise.resolve({ right: false, session: current });
            },
        });

        expect(result).toEqual({
            sent: 0,
            skipped: 0,
            left: true,
            error: 'unreadable',
        });
        expect(asked).toEqual([true]);
        expect(base.marks.size).toBe(2);
        expect(patches()).toBe(0);
    });

    it('the guard trusts a check under 5 min for a send without a sealed item, never for a sealed one', async () => {
        let clock = 1_000_000;
        const client = new FirebaseRestClient(fake.config);
        const guard = new BackupKeyGuard(client, key, () => clock);

        await expect(guard.check(session, false)).resolves.toMatchObject({
            right: true,
        });
        clock += BACKUP_KEY_FRESH_MS - 1;
        await guard.check(session, false);
        expect(checkReads()).toBe(1);
        await guard.check(session, true);
        expect(checkReads()).toBe(2);
        clock += BACKUP_KEY_FRESH_MS;
        await guard.check(session, false);
        expect(checkReads()).toBe(3);
        // A clock gone back trusts nothing.
        clock -= 3_600_000;
        await guard.check(session, false);
        expect(checkReads()).toBe(4);

        changePasswordOnA();
        clock += 1;
        await expect(guard.check(session, true)).resolves.toMatchObject({
            right: false,
        });
        // Said changed: read again each time, even without a sealed item.
        await expect(guard.check(session, false)).resolves.toMatchObject({
            right: false,
        });
        expect(checkReads()).toBe(6);

        fake.seed(['users', session.uid, BACKUP_KEY_BRANCH], null);
        await expect(guard.check(session, true)).resolves.toMatchObject({
            right: true,
        });
        expect(branchAt(BACKUP_KEY_BRANCH)).toBeNull();

        // The start's test never throws: not read, `null`.
        fake.setOffline(true);
        await expect(guard.atStart(session)).resolves.toBeNull();
        await expect(guard.check(session, true)).rejects.toMatchObject({
            code: 'offline',
        });
    });

    it('the app closed during the check: nothing written, the queue stays', async () => {
        const engine = await startB();
        const before = branchAt('accounts');
        const writesBefore = patches();
        base.put('account', ACCOUNT_ID, { ...ACCOUNT, name: 'Renamed on B' });

        fake.delayNext(150);
        engine.changed();
        await waitFor(() => engine.status().state === 'sending');
        engine.stop();
        await pause(300);

        expect(branchAt('accounts')).toEqual(before);
        expect(patches()).toBe(writesBefore);
        expect(base.marks.size).toBe(1);
        expect(engine.status().state).toBe('off');
    });
});
