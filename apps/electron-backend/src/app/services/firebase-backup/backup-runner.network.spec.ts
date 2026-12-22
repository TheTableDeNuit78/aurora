/**
 * 3R-FIREBASE-HORS-LIGNE-ETAT: the engine and the PC's network. Hugo,
 * 3 Dec 2026: « j'ai pas eu hors ligne sur mon ecran » — the network lost
 * is said at once (« Hors ligne : tout est gardé sur le PC »); back, what
 * waited leaves within seconds, not after up to 10 min. A fake client (no
 * server) and fake timers: `isOnline` and Firebase's answers are set by hand.
 */
import type {
    BackupKind,
    BackupMark,
    BackupRestoreResult,
} from '@iptvnator/shared/database';
import { randomBytes } from 'node:crypto';
import type { BackupConfig } from './backup-config';
import { FirebaseBackupRunner } from './backup-runner';
import type { BackupClient, BackupRunnerStatus } from './backup-runner-types';
import { FirebaseBackupError } from './firebase-rest-client';
import type {
    FirebaseErrorCode,
    FirebaseSession,
} from './firebase-rest-client';

const SEP = String.fromCharCode(0x1f);
const ACCOUNT_ID = 'acc-1';
const NOTHING: BackupRestoreResult = {
    applied: 0,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
};

describe('FirebaseBackupRunner and the network (3R-FIREBASE-HORS-LIGNE-ETAT)', () => {
    let online: boolean;
    /** What Firebase answers: `null` = it answers; a code = it fails so. */
    let failure: FirebaseErrorCode | null;
    let session: FirebaseSession;
    let config: BackupConfig;
    let marks: Map<string, BackupMark>;
    let seq: number;
    let statuses: BackupRunnerStatus[];
    let isOnline: jest.Mock<boolean, []>;
    let read: jest.Mock<Promise<{ value: null; session: FirebaseSession }>, []>;
    let update: jest.Mock<Promise<FirebaseSession>, []>;
    let client: BackupClient;
    let runner: FirebaseBackupRunner | null;

    const lastStatus = (): BackupRunnerStatus => statuses[statuses.length - 1];

    /** A position written on this PC: its mark waits in the queue. */
    const putPosition = (id: string): void => {
        const key = [ACCOUNT_ID, 'vod', id].join(SEP);
        const kind: BackupKind = 'position';
        marks.set(key, {
            kind,
            key,
            op: 'put',
            changedAt: Date.now(),
            seq: ++seq,
        });
    };

    const engine = (): FirebaseBackupRunner => {
        runner = new FirebaseBackupRunner({
            config: { read: () => config, saveSession: () => undefined },
            createClient: () => client,
            readMarks: (limit) =>
                [...marks.values()]
                    .sort((a, b) => a.seq - b.seq)
                    .slice(0, limit),
            readItem: () => ({ seconds: 60, duration: 6000 }),
            clearMark: (mark) => {
                const here = marks.get(mark.key);
                if (here === undefined || here.seq !== mark.seq) return false;
                return marks.delete(mark.key);
            },
            localAccountIds: () => [ACCOUNT_ID],
            apply: () => NOTHING,
            isOnline,
            onStatus: (status) => statuses.push(status),
        });
        return runner;
    };

    /** The promises settle; the clock does not move. */
    const settle = (): Promise<void> => jest.advanceTimersByTimeAsync(0);

    beforeEach(() => {
        jest.useFakeTimers({ now: new Date('2026-12-04T03:00:00Z') });
        online = true;
        failure = null;
        session = {
            uid: 'uid-1',
            email: 'hugo@example.test',
            idToken: 'id-token',
            refreshToken: 'refresh-token',
            expiresAt: Date.now() + 3_600_000,
        };
        config = {
            settings: {
                apiKey: 'api-key',
                databaseUrl: 'https://backup.example.test',
                email: 'hugo@example.test',
                deviceId: 'pc-1',
            },
            session,
            key: randomBytes(32),
        };
        marks = new Map();
        seq = 0;
        statuses = [];
        isOnline = jest.fn<boolean, []>(() => online);
        read = jest.fn(async () => {
            if (failure !== null) throw new FirebaseBackupError(failure);
            return { value: null, session };
        });
        update = jest.fn(async () => {
            if (failure !== null) throw new FirebaseBackupError(failure);
            return session;
        });
        client = { read, update };
        runner = null;
    });

    afterEach(() => {
        runner?.stop();
        jest.useRealTimers();
    });

    /** Started online, the read-back done and the queue (empty) sent. */
    const started = async (): Promise<FirebaseBackupRunner> => {
        const made = engine();
        await made.start();
        await settle();
        expect(lastStatus()).toEqual(
            expect.objectContaining({ state: 'ready', lastError: null })
        );
        return made;
    };

    it('says « Hors ligne » within 5 s of the network lost, before any send failed', async () => {
        await started();

        online = false;
        failure = 'offline';
        await jest.advanceTimersByTimeAsync(5_000);

        expect(lastStatus().lastError).toBe('offline');
        expect(lastStatus().state).toBe('ready');
        expect(update).not.toHaveBeenCalled();
    });

    it('says « À jour » again once the network is back, when no send failed', async () => {
        await started();
        online = false;
        await jest.advanceTimersByTimeAsync(5_000);
        expect(lastStatus().lastError).toBe('offline');

        online = true;
        await jest.advanceTimersByTimeAsync(5_000);

        expect(lastStatus().lastError).toBeNull();
        expect(update).not.toHaveBeenCalled();
    });

    it('sends what waited within 5 s of the network back, not at the next retry', async () => {
        const made = await started();
        online = false;
        failure = 'offline';
        await jest.advanceTimersByTimeAsync(5_000);
        // The film closed offline: the send fails, retried at 30 s, then 1 min.
        putPosition('42');
        expect((await made.flushNow())?.error).toBe('offline');
        await jest.advanceTimersByTimeAsync(30_000);
        const n = update.mock.calls.length;
        expect(n).toBe(2);
        expect(lastStatus().lastError).toBe('offline');

        online = true;
        failure = null;
        await jest.advanceTimersByTimeAsync(5_000);

        expect(update).toHaveBeenCalledTimes(n + 1);
        expect(lastStatus().lastError).toBeNull();
        expect(marks.size).toBe(0);
        // The retry once planned at 1 min is gone: nothing more leaves.
        await jest.advanceTimersByTimeAsync(600_000);
        expect(update).toHaveBeenCalledTimes(n + 1);
    });

    it('reads Firebase back at once when the network returns after a failed start', async () => {
        online = false;
        failure = 'offline';
        const made = engine();
        await made.start();
        const r = read.mock.calls.length;
        expect(r).toBeGreaterThan(0);
        expect(lastStatus()).toEqual(
            expect.objectContaining({
                state: 'restoring',
                lastError: 'offline',
            })
        );
        await jest.advanceTimersByTimeAsync(5_000);
        expect(lastStatus().lastError).toBe('offline');

        online = true;
        failure = null;
        await jest.advanceTimersByTimeAsync(5_000);

        // 10 s after the start: the retry was planned at 30 s.
        expect(read.mock.calls.length).toBeGreaterThan(r);
        expect(lastStatus()).toEqual(
            expect.objectContaining({ state: 'ready', lastError: null })
        );
        // The read-back planned before is gone: not read again at 30 s.
        const after = read.mock.calls.length;
        await jest.advanceTimersByTimeAsync(60_000);
        expect(read.mock.calls.length).toBe(after);
    });

    it('signed in again while a failed start waits for its retry: one read-back, the one planned dropped', async () => {
        // 3R-FIREBASE-RELECTURE-DOUBLE-MINUTERIE-F5: the sign-in reads back
        // at once; the read-back planned before never runs a 2nd time.
        failure = 'offline';
        const made = engine();
        await made.start();
        expect(lastStatus().state).toBe('restoring');

        failure = null;
        await made.signedIn();
        await settle();
        expect(lastStatus()).toEqual(
            expect.objectContaining({ state: 'ready', lastError: null })
        );
        const reads = read.mock.calls.length;
        const seen = statuses.length;

        // The retry was planned at 30 s: nothing is read back again.
        await jest.advanceTimersByTimeAsync(60_000);
        expect(read.mock.calls.length).toBe(reads);
        expect(statuses.slice(seen).map((s) => s.state)).not.toContain(
            'restoring'
        );
    });

    it('a network back without internet: one send per return, then the retries as before', async () => {
        const made = await started();
        failure = 'offline';
        putPosition('42');
        await made.flushNow();
        expect(update).toHaveBeenCalledTimes(1);

        // It blinks: lost, back, lost, back — within 15 s; still no internet.
        online = false;
        await jest.advanceTimersByTimeAsync(5_000);
        online = true;
        await jest.advanceTimersByTimeAsync(5_000);
        expect(update).toHaveBeenCalledTimes(2);
        online = false;
        await jest.advanceTimersByTimeAsync(5_000);
        online = true;
        await jest.advanceTimersByTimeAsync(5_000);
        expect(update).toHaveBeenCalledTimes(3);

        // Three failures in a row: the next retry 2 min after, never sooner.
        await jest.advanceTimersByTimeAsync(110_000);
        expect(update).toHaveBeenCalledTimes(3);
        expect(lastStatus().lastError).toBe('offline');
    });

    it('a send that works lowers « Hors ligne », whatever the reading said', async () => {
        const made = await started();
        online = false;
        await jest.advanceTimersByTimeAsync(5_000);
        expect(lastStatus().lastError).toBe('offline');

        putPosition('42');
        expect((await made.flushNow())?.error).toBeNull();

        expect(lastStatus().lastError).toBeNull();
    });

    it('never says « Hors ligne » over a sign-in asked for', async () => {
        const made = await started();
        failure = 'denied';
        putPosition('42');
        await made.flushNow();
        expect(lastStatus().state).toBe('needs-sign-in');

        online = false;
        await jest.advanceTimersByTimeAsync(5_000);

        expect(lastStatus().lastError).toBe('denied');
        expect(made.status().lastError).toBe('denied');
    });

    it('stops reading the network with the engine', async () => {
        const made = await started();
        await jest.advanceTimersByTimeAsync(10_000);
        const n = isOnline.mock.calls.length;
        expect(n).toBe(2);

        made.stop();
        online = false;
        await jest.advanceTimersByTimeAsync(60_000);

        expect(isOnline).toHaveBeenCalledTimes(n);
        expect(lastStatus().lastError).toBeNull();
    });
});
