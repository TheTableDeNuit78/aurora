/**
 * 3R-FIREBASE-HORLOGE (C409 B): the engine measures this PC's clock against
 * Firebase's (`backup-clock.ts`) beside each read-back, waits for it before
 * applying, and gives the gap to the restore, the listening and the sends.
 * A fake client (no server) and fake timers: Firebase's time is set by hand.
 */
import type {
    BackupKind,
    BackupMark,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import { randomBytes } from 'node:crypto';
import { BACKUP_CLOCK_REMEASURE_MS } from './backup-clock';
import type { BackupConfig } from './backup-config';
import { FirebaseBackupRunner } from './backup-runner';
import type {
    BackupRunnerDeps,
    BackupRunnerStatus,
} from './backup-runner-types';
import { FirebaseBackupError } from './firebase-rest-client';
import type { FirebaseSession } from './firebase-rest-client';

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
/** The clock's place in a PATCH under `users/<uid>`. */
const CLOCK_PLACE = 'clock/pc-1';

describe('FirebaseBackupRunner and the clock (3R-FIREBASE-HORLOGE)', () => {
    /** Firebase's time minus this PC's: what the clock's read gives. */
    let ahead: number;
    /** A failure of the clock's write; `null`: it answers. */
    let clockFailure: FirebaseBackupError | null;
    /** Held: the clock's write waits for `releaseClock`. */
    let holdClock: boolean;
    let releaseClock: () => void;
    let session: FirebaseSession;
    let config: BackupConfig;
    let marks: Map<string, BackupMark>;
    let seq: number;
    let statuses: BackupRunnerStatus[];
    let logs: string[];
    let apply: jest.Mock<
        BackupRestoreResult,
        [readonly RemoteBackupItem[], number?]
    >;
    let read: jest.Mock;
    let update: jest.Mock;
    let online: boolean;
    let runner: FirebaseBackupRunner | null;

    const lastStatus = (): BackupRunnerStatus => statuses[statuses.length - 1];
    /** The PATCHes of the clock, then of the backup. */
    const clockWrites = (): unknown[][] =>
        update.mock.calls.filter((call) => CLOCK_PLACE in call[2]);
    const backupWrites = (): unknown[][] =>
        update.mock.calls.filter((call) => !(CLOCK_PLACE in call[2]));

    const putPosition = (id: string): BackupMark => {
        const key = [ACCOUNT_ID, 'vod', id].join(SEP);
        const kind: BackupKind = 'position';
        const mark: BackupMark = {
            kind,
            key,
            op: 'put',
            changedAt: Date.now(),
            seq: ++seq,
        };
        marks.set(key, mark);
        return mark;
    };

    const engine = (over: Partial<BackupRunnerDeps> = {}) => {
        runner = new FirebaseBackupRunner({
            config: { read: () => config, saveSession: () => undefined },
            createClient: () => ({ read, update }),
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
            apply,
            clockFromFirebase: true,
            onStatus: (status) => statuses.push(status),
            log: (message) => logs.push(message),
            ...over,
        });
        return runner;
    };

    const settle = (): Promise<void> => jest.advanceTimersByTimeAsync(0);

    beforeEach(() => {
        jest.useFakeTimers({ now: new Date('2026-12-04T03:00:00Z') });
        ahead = 5_000;
        clockFailure = null;
        holdClock = false;
        releaseClock = () => undefined;
        online = true;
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
        logs = [];
        apply = jest.fn<
            BackupRestoreResult,
            [readonly RemoteBackupItem[], number?]
        >(() => NOTHING);
        read = jest.fn(
            async (current: FirebaseSession, path: readonly string[]) => ({
                value: path[2] === 'clock' ? Date.now() + ahead : null,
                session: current,
            })
        );
        update = jest.fn(
            async (
                current: FirebaseSession,
                _base: readonly string[],
                changes: Record<string, unknown>
            ) => {
                if (CLOCK_PLACE in changes) {
                    if (clockFailure !== null) throw clockFailure;
                    if (holdClock)
                        await new Promise<void>((resolve) => {
                            releaseClock = resolve;
                        });
                }
                return current;
            }
        );
        runner = null;
    });

    afterEach(() => {
        runner?.stop();
        jest.useRealTimers();
    });

    it("at start: Firebase's time written at this PC's place and read; the restore applies with the gap", async () => {
        const readBackHeard = jest.fn(async () => ({
            result: { ...NOTHING, read: 0 },
            marked: 0,
            changed: false,
        }));
        const made = engine({
            createClient: () => ({
                read,
                readBytes: async (current) => ({
                    bytes: Buffer.from('null'),
                    session: current,
                }),
                update,
            }),
            readBackHeard,
        });
        await made.start();
        await settle();

        expect(lastStatus().state).toBe('ready');
        expect(clockWrites()).toEqual([
            [
                session,
                ['users', 'uid-1'],
                { [CLOCK_PLACE]: { '.sv': 'timestamp' } },
            ],
        ]);
        expect(read).toHaveBeenCalledWith(session, [
            'users',
            'uid-1',
            'clock',
            'pc-1',
        ]);
        expect(apply).toHaveBeenCalledTimes(1);
        expect(apply.mock.calls[0][1]).toBe(5_000);
        // The titles heard, read back apart: with it too.
        expect(readBackHeard).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            5_000
        );
        expect(logs).toEqual([]);
    });

    it("the token renewed by the clock's write: the session kept, the next send uses it", async () => {
        const renewed: FirebaseSession = {
            ...session,
            idToken: 'id-token-2',
            expiresAt: Date.now() + 7_200_000,
        };
        const saved: FirebaseSession[] = [];
        let renewOnce = true;
        update.mockImplementation(
            async (
                current: FirebaseSession,
                _base: readonly string[],
                changes: Record<string, unknown>
            ) => {
                if (CLOCK_PLACE in changes && renewOnce) {
                    renewOnce = false;
                    return renewed;
                }
                return current;
            }
        );
        const made = engine({
            config: {
                read: () => config,
                saveSession: (kept: FirebaseSession) => {
                    saved.push(kept);
                },
            },
        });
        await made.start();
        await settle();

        expect(saved).toContain(renewed);
        putPosition('42');
        expect((await made.flushNow())?.error).toBeNull();
        expect(backupWrites()[0][0]).toBe(renewed);
    });

    it("each mark sent is dated by Firebase's clock", async () => {
        const made = engine();
        await made.start();
        await settle();
        const mark = putPosition('42');

        expect((await made.flushNow())?.error).toBeNull();

        const sent = backupWrites();
        expect(sent).toHaveLength(1);
        const places = Object.values(sent[0][2] as Record<string, unknown>);
        expect(places).toHaveLength(1);
        expect(places[0]).toMatchObject({
            at: mark.changedAt + 5_000,
            by: 'pc-1',
        });
    });

    it('the restore applies only once the measure ended — never with the gap of before', async () => {
        holdClock = true;
        const made = engine();
        const starting = made.start();
        await settle();
        // Every branch read: the restore waits for the clock.
        expect(read.mock.calls.length).toBeGreaterThan(1);
        expect(apply).not.toHaveBeenCalled();
        expect(lastStatus().state).toBe('restoring');

        releaseClock();
        await starting;
        await settle();

        expect(apply).toHaveBeenCalledTimes(1);
        expect(apply.mock.calls[0][1]).toBe(5_000);
        expect(lastStatus().state).toBe('ready');
    });

    it('a measure that fails: the start goes on, the gap stays 0, the log says it', async () => {
        clockFailure = new FirebaseBackupError('server');
        const made = engine();
        await made.start();
        await settle();

        expect(lastStatus()).toEqual(
            expect.objectContaining({ state: 'ready', lastError: null })
        );
        expect(apply.mock.calls[0][1]).toBe(0);
        expect(logs).toEqual([
            'Firebase backup: the clock gap could not be measured',
        ]);
        const mark = putPosition('42');
        await made.flushNow();
        const places = Object.values(backupWrites()[0][2] as object);
        expect(places[0]).toMatchObject({ at: mark.changedAt });
    });

    it('a measure that fails after one that worked keeps the gap measured', async () => {
        const made = engine({ isOnline: () => online });
        await made.start();
        await settle();
        clockFailure = new FirebaseBackupError('offline');
        ahead = 9_000;
        online = false;
        await jest.advanceTimersByTimeAsync(5_000);
        online = true;
        await jest.advanceTimersByTimeAsync(5_000);
        expect(clockWrites()).toHaveLength(2);

        const mark = putPosition('42');
        await made.flushNow();
        const places = Object.values(backupWrites()[0][2] as object);
        expect(places[0]).toMatchObject({ at: mark.changedAt + 5_000 });
    });

    it('measured again when the network comes back (a PC woken up)', async () => {
        const made = engine({ isOnline: () => online });
        await made.start();
        await settle();
        expect(clockWrites()).toHaveLength(1);
        online = false;
        await jest.advanceTimersByTimeAsync(5_000);
        expect(clockWrites()).toHaveLength(1);

        ahead = 7_000;
        online = true;
        await jest.advanceTimersByTimeAsync(5_000);

        expect(clockWrites()).toHaveLength(2);
        const mark = putPosition('42');
        await made.flushNow();
        const places = Object.values(backupWrites()[0][2] as object);
        expect(places[0]).toMatchObject({ at: mark.changedAt + 7_000 });
    });

    it('the network back during the start, before any send is planned: nothing breaks, the start ends', async () => {
        holdClock = true;
        const made = engine({ isOnline: () => online });
        const starting = made.start();
        await settle();
        expect(lastStatus().state).toBe('restoring');
        online = false;
        await jest.advanceTimersByTimeAsync(5_000);
        online = true;
        await jest.advanceTimersByTimeAsync(5_000);

        releaseClock();
        await starting;
        await settle();
        expect(
            logs.filter((line) => line.includes('could not be handled'))
        ).toEqual([]);
        expect(lastStatus().state).toBe('ready');
    });

    it('the network back while a sign-in is asked for: no measure (it would be refused)', async () => {
        const made = engine({ isOnline: () => online });
        await made.start();
        await settle();
        update.mockImplementation(
            async (
                current: FirebaseSession,
                _base: readonly string[],
                changes: Record<string, unknown>
            ) => {
                if (CLOCK_PLACE in changes) return current;
                throw new FirebaseBackupError('denied');
            }
        );
        putPosition('42');
        await made.flushNow();
        expect(lastStatus().state).toBe('needs-sign-in');
        expect(clockWrites()).toHaveLength(1);

        online = false;
        await jest.advanceTimersByTimeAsync(5_000);
        online = true;
        await jest.advanceTimersByTimeAsync(5_000);

        expect(clockWrites()).toHaveLength(1);
    });

    it("the listening is given the gap measured: another PC's changes apply with it", async () => {
        const made = engine({ isOnline: () => online });
        // The listening's own host, as backup-runner.key-heard.spec.ts reads it.
        const host = (
            made as unknown as {
                listening: { host: { clockOffset?: () => number } };
            }
        ).listening.host;
        await made.start();
        await settle();
        expect(host.clockOffset?.()).toBe(5_000);

        ahead = 7_000;
        online = false;
        await jest.advanceTimersByTimeAsync(5_000);
        online = true;
        await jest.advanceTimersByTimeAsync(5_000);

        expect(host.clockOffset?.()).toBe(7_000);
    });

    it("the start's read-back again after its own delays: 1 s, then doubled up to its own cap of 1.5 s", async () => {
        let failing = 2;
        read.mockImplementation(
            async (current: FirebaseSession, path: readonly string[]) => {
                if (path[2] !== 'clock' && failing > 0) {
                    failing--;
                    throw new FirebaseBackupError('offline');
                }
                return {
                    value: path[2] === 'clock' ? Date.now() + ahead : null,
                    session: current,
                };
            }
        );
        const made = engine({
            clockFromFirebase: false,
            retryFirstMs: 1_000,
            retryMaxMs: 1_500,
        });
        await made.start();
        await settle();
        expect(failing).toBe(1);
        await jest.advanceTimersByTimeAsync(1_000);
        expect(failing).toBe(0);
        await jest.advanceTimersByTimeAsync(1_499);
        expect(lastStatus().state).not.toBe('ready');
        await jest.advanceTimersByTimeAsync(1);
        expect(lastStatus().state).toBe('ready');
    });

    it('measured again at a send once the last measure is 6 h old, not before', async () => {
        const made = engine();
        await made.start();
        await settle();
        await jest.advanceTimersByTimeAsync(BACKUP_CLOCK_REMEASURE_MS - 1_000);
        putPosition('1');
        await made.flushNow();
        expect(clockWrites()).toHaveLength(1);

        await jest.advanceTimersByTimeAsync(1_000);
        putPosition('2');
        await made.flushNow();
        await settle();

        expect(clockWrites()).toHaveLength(2);
    });

    it('a re-read of an account added waits for a measure under way, and applies with its gap', async () => {
        const made = engine({ isOnline: () => online });
        await made.start();
        await settle();
        expect(apply.mock.calls[0][1]).toBe(5_000);
        online = false;
        await jest.advanceTimersByTimeAsync(5_000);
        holdClock = true;
        ahead = 8_000;
        online = true;
        await jest.advanceTimersByTimeAsync(5_000);
        expect(clockWrites()).toHaveLength(2);

        // A read-back while the measure is held: its apply waits.
        const readBack = (
            made as unknown as {
                readBack: (skipped: readonly string[]) => Promise<unknown>;
            }
        ).readBack([]);
        await settle();
        expect(apply).toHaveBeenCalledTimes(1);

        releaseClock();
        await readBack;
        expect(apply).toHaveBeenCalledTimes(2);
        expect(apply.mock.calls[1][1]).toBe(8_000);
    });

    it('off unless asked: no request of the clock, the gap 0', async () => {
        const made = engine({
            clockFromFirebase: undefined,
            isOnline: () => online,
        });
        await made.start();
        await settle();
        online = false;
        await jest.advanceTimersByTimeAsync(5_000);
        online = true;
        await jest.advanceTimersByTimeAsync(BACKUP_CLOCK_REMEASURE_MS);
        const mark = putPosition('42');
        await made.flushNow();

        expect(clockWrites()).toEqual([]);
        expect(
            read.mock.calls.filter((call) => call[1][2] === 'clock')
        ).toEqual([]);
        expect(apply.mock.calls[0][1]).toBe(0);
        const places = Object.values(backupWrites()[0][2] as object);
        expect(places[0]).toMatchObject({ at: mark.changedAt });
    });

    it('stopped: no measure starts', async () => {
        const made = engine({ isOnline: () => online });
        await made.start();
        await settle();
        made.stop();
        online = false;
        await jest.advanceTimersByTimeAsync(5_000);
        online = true;
        await jest.advanceTimersByTimeAsync(5_000);
        expect(clockWrites()).toHaveLength(1);
    });
});
