import type {
    BackupKind,
    BackupMark,
    BackupRestoreResult,
} from '@iptvnator/shared/database';
import type { BackupConfig } from './backup-config';
import { newKeyParams, openSealed, seal } from './backup-crypto';
import type { BackupKeyParams } from './backup-crypto';
import { obtainBackupKey } from './backup-key';
import { changeBackupPassword } from './backup-password-change';
import { FirebaseBackupRunner } from './backup-runner';
import type { BackupRunnerStatus } from './backup-runner';
import { backupPath } from './backup-sender';
import { FirebaseRestClient } from './firebase-rest-client';
import type { FirebaseSession } from './firebase-rest-client';
import { startFakeFirebase, type FakeFirebase } from './testing/fake-firebase';

jest.setTimeout(20_000);

/**
 * 3R-FIREBASE-CHANGER-MDP, two PCs against the fake Firebase (real HTTP on
 * 127.0.0.1, the real client): A changes the password; B, on the old key,
 * writes nothing more and asks for it; the new one opens the sealed account
 * on B (`obtainBackupKey` then `openSealed`), the old one no longer signs in;
 * nothing in clear is touched. B, its token ended meanwhile, also asks to
 * sign in again, writes nothing and keeps its queue.
 */

const EMAIL = 'hugo@example.test';
const OLD = 'Ancien-Secret-41';
const NEW = 'Nouveau-Secret-42';
const ACCOUNT_ID = 'acc-1';
const SEP = String.fromCharCode(0x1f); // BACKUP_KEY_SEPARATOR (backup-sender.ts:56-57)
const ACCOUNT: Record<string, unknown> = {
    name: 'Mon IPTV',
    serverUrl: 'http://iptv.example.test',
    username: 'hugo',
    password: 'motdepasse',
};
const quick = (): BackupKeyParams => ({ ...newKeyParams(), n: 16384 });

type Tree = Record<string, unknown>;

/** The queue of PC B, in memory. */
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
            changedAt: 1_000 + this.seq,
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
        if (this.marks.get(id)?.seq !== mark.seq) return false;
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

async function waitFor(
    what: string,
    check: () => boolean,
    ms = 6000
): Promise<void> {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end)
            throw new Error(`waitFor: ${what} not reached in ${ms} ms`);
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
}

describe('« Changer le mot de passe » on A, B open meanwhile (3R-FIREBASE-CHANGER-MDP)', () => {
    let fake: FakeFirebase;
    let uid: string;
    let key: Buffer;
    let base: MemoryBase;
    let config: BackupConfig;
    let statuses: BackupRunnerStatus[];
    let runner: FirebaseBackupRunner | null;

    const accountPath = (): string =>
        backupPath({ kind: 'account', key: ACCOUNT_ID }) as string;

    const userTree = (): Tree =>
        ((fake.snapshot() as Tree)['users'] as Tree)[uid] as Tree;

    const writes = (): number =>
        fake.requests.filter((request) =>
            ['PUT', 'PATCH', 'DELETE'].includes(request.method)
        ).length;

    beforeEach(async () => {
        fake = await startFakeFirebase();
        const clientA = new FirebaseRestClient(fake.config);
        const sessionA = await clientA.signUp(EMAIL, OLD);
        uid = sessionA.uid;
        key = (
            await obtainBackupKey({
                client: clientA,
                session: sessionA,
                password: OLD,
                newParams: quick,
            })
        ).key;
        // The account sealed with the old key, a favorite and a title
        // heard in clear, as the PCs sent them.
        const path = accountPath();
        fake.seed(['users', uid, ...path.split('/')], {
            v: seal({ ...ACCOUNT, id: ACCOUNT_ID }, key, path),
            at: Date.now(),
            by: 'pc-a',
        });
        const favoritePath = backupPath({
            kind: 'favorite',
            key: [ACCOUNT_ID, 'live', '1'].join(SEP),
        }) as string;
        const heardPath = backupPath({
            kind: 'heard',
            key: [ACCOUNT_ID, 'movie', '101'].join(SEP),
        }) as string;
        fake.seed(['users', uid, ...favoritePath.split('/')], {
            v: { title: 'France 2' },
            at: Date.now(),
            by: 'pc-a',
        });
        fake.seed(['users', uid, ...heardPath.split('/')], {
            v: { title: 'Le Film' },
            at: Date.now(),
            by: 'pc-a',
        });
        base = new MemoryBase();
        statuses = [];
        runner = null;
    });

    afterEach(async () => {
        runner?.stop();
        await fake.close();
    });

    /** B, signed in with the old password: its start done, its queue empty. */
    const startB = async (
        session: FirebaseSession
    ): Promise<FirebaseBackupRunner> => {
        config = {
            settings: {
                apiKey: fake.config.apiKey,
                databaseUrl: fake.config.databaseUrl,
                email: EMAIL,
                deviceId: 'pc-b',
            },
            session,
            key,
        };
        const engine = new FirebaseBackupRunner({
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
        });
        runner = engine;
        await engine.start();
        await waitFor(
            'B ready after its first send',
            () =>
                statuses.some((status) => status.state === 'sending') &&
                engine.status().state === 'ready'
        );
        return engine;
    };

    it('B stops writing and asks for the password; the new one opens the same backup on B, the old one is refused', async () => {
        const clientB = new FirebaseRestClient(fake.config);
        const engine = await startB(await clientB.signIn(EMAIL, OLD));
        const snapshotBefore = userTree();
        // The favorite and the title heard are where the PCs put them.
        expect(snapshotBefore['favorites']).toEqual(expect.any(Object));
        expect(snapshotBefore['heard']).toEqual(expect.any(Object));

        const result = await changeBackupPassword({
            client: new FirebaseRestClient(fake.config),
            email: EMAIL,
            oldPassword: OLD,
            newPassword: NEW,
            newParams: quick,
        });

        // B's next sealed send: the check read first, no longer its key.
        const writesAfterChange = writes();
        base.put('account', ACCOUNT_ID, { ...ACCOUNT, name: 'Renamed on B' });
        engine.changed();
        await waitFor(
            'B stopped on the old key, or its mark sent',
            () =>
                engine.status().lastError === 'unreadable' ||
                base.marks.size === 0
        );
        const statusB = engine.status();
        expect(statusB.lastError).toBe('unreadable');
        expect(base.marks.size).toBe(1);
        expect(statusB.state).toBe('needs-backup-key');
        expect(statuses[statuses.length - 1]).toMatchObject({
            state: 'needs-backup-key',
            lastError: 'unreadable',
        });
        expect(writes()).toBe(writesAfterChange);
        // A loop of retries (every 20 to 40 ms here) would show by now.
        await new Promise((resolve) => setTimeout(resolve, 150));
        const requestsWhileWaiting = fake.requests.length;
        engine.changed();
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(fake.requests.length).toBe(requestsWhileWaiting);
        expect(writes()).toBe(writesAfterChange);
        expect(engine.status().state).toBe('needs-backup-key');
        expect(base.marks.size).toBe(1);
        expect(engine.status().lastError).toBe('unreadable');

        await expect(clientB.signIn(EMAIL, OLD)).rejects.toMatchObject({
            code: 'wrong-credentials',
        });
        const signedB = await clientB.signIn(EMAIL, NEW);
        const { key: keyB } = await obtainBackupKey({
            client: clientB,
            session: signedB,
            password: NEW,
        });
        expect(keyB.equals(result.key)).toBe(true);

        const snapshotAfter = userTree();
        const accountPlace = (snapshotAfter['accounts'] as Tree)[
            accountPath().split('/')[1]
        ] as { v: unknown };
        const originalAccount = { ...ACCOUNT, id: ACCOUNT_ID };
        expect(openSealed(accountPlace.v, keyB, accountPath())).toEqual(
            originalAccount
        );
        expect(snapshotAfter['favorites']).toEqual(snapshotBefore['favorites']);
        expect(snapshotAfter['heard']).toEqual(snapshotBefore['heard']);
        // The old key no longer opens what A wrote.
        expect(() => openSealed(accountPlace.v, key, accountPath())).toThrow(
            'Backup encryption: unreadable'
        );
    });

    it('B, its token ended after the change: asks to sign in again, writes nothing, keeps its queue', async () => {
        const clientB = new FirebaseRestClient(fake.config);
        const engine = await startB(await clientB.signIn(EMAIL, OLD));
        await changeBackupPassword({
            client: new FirebaseRestClient(fake.config),
            email: EMAIL,
            oldPassword: OLD,
            newPassword: NEW,
            newParams: quick,
        });
        fake.expireTokens();
        const writesAfterChange = writes();
        base.put('account', ACCOUNT_ID, { ...ACCOUNT, name: 'Renamed on B' });
        engine.changed();
        await waitFor(
            'B stopped after the change, or its mark sent',
            () =>
                engine.status().state === 'needs-sign-in' ||
                engine.status().state === 'needs-backup-key' ||
                base.marks.size === 0
        );
        expect(engine.status().state).toBe('needs-sign-in');
        expect(engine.status().lastError).toBe('signed-out');
        expect(writes()).toBe(writesAfterChange);
        expect(base.marks.size).toBe(1);
    });
});
