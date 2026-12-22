/**
 * 3R-FIREBASE-HORLOGE (C409 B): the gap of this PC's clock to Firebase's,
 * measured by a write of Firebase's own time and its read (`backup-clock.ts`).
 */
import {
    BACKUP_CLOCK_MAX_GAP_MS,
    BACKUP_CLOCK_MAX_ROUND_TRIP_MS,
    BACKUP_CLOCK_REMEASURE_MS,
    BackupClock,
    measureBackupClock,
    nextBackupClockGap,
} from './backup-clock';
import type { BackupClockSample } from './backup-clock';
import type { BackupClient } from './backup-runner-types';
import { FirebaseBackupError } from './firebase-rest-client';
import type { FirebaseSession } from './firebase-rest-client';

const SESSION: FirebaseSession = {
    uid: 'u1',
    email: 'hugo@example.test',
    idToken: 'tok-1',
    refreshToken: 'refresh-1',
    expiresAt: 9_999_999_999_999,
};
const RENEWED: FirebaseSession = { ...SESSION, idToken: 'tok-2' };

/** `now()` gives each of `times` in turn, then the last one. */
function clockOf(...times: number[]): () => number {
    let i = 0;
    return () => times[Math.min(i++, times.length - 1)];
}

function clientOf(
    value: unknown,
    sessions: { update?: FirebaseSession[]; read?: FirebaseSession } = {}
) {
    const renewals = [...(sessions.update ?? [])];
    const update = jest.fn(
        async (session: FirebaseSession) => renewals.shift() ?? session
    );
    const read = jest.fn(async (session: FirebaseSession) => ({
        value,
        session: sessions.read ?? session,
    }));
    return {
        update,
        read,
        client: { update, read } as unknown as BackupClient,
    };
}

describe('measureBackupClock', () => {
    it("writes Firebase's time at its place, reads it: the gap to the middle of the write", async () => {
        const t = clientOf(1_900);
        const onSession = jest.fn();
        const gap = await measureBackupClock({
            client: t.client,
            session: SESSION,
            onSession,
            deviceId: 'pc.1',
            now: clockOf(1_000, 1_200),
        });
        // Written at 1 000-1 200 by this PC: 1 100; Firebase said 1 900.
        expect(gap).toEqual({ offsetMs: 800, roundTripMs: 200 });
        expect(t.update).toHaveBeenCalledTimes(1);
        expect(t.update).toHaveBeenCalledWith(SESSION, ['users', 'u1'], {
            'clock/pc%2E1': { '.sv': 'timestamp' },
        });
        // The read path's segments go through firebaseKey in the client.
        expect(t.read).toHaveBeenCalledWith(SESSION, [
            'users',
            'u1',
            'clock',
            'pc.1',
        ]);
        expect(onSession).not.toHaveBeenCalled();
    });

    it('a PC ahead of Firebase: a negative gap', async () => {
        const t = clientOf(600);
        const gap = await measureBackupClock({
            client: t.client,
            session: SESSION,
            onSession: jest.fn(),
            deviceId: 'pc',
            now: clockOf(1_000, 1_200),
        });
        expect(gap).toEqual({ offsetMs: -500, roundTripMs: 200 });
    });

    it('a token renewed by the write: kept, and the write made again (its round trip alone)', async () => {
        const t = clientOf(2_550, { update: [RENEWED] });
        const onSession = jest.fn();
        const gap = await measureBackupClock({
            client: t.client,
            session: SESSION,
            onSession,
            deviceId: 'pc',
            // 1st write 1 000-1 500 (with the renewal), 2nd 2 000-2 100.
            now: clockOf(1_000, 1_500, 2_000, 2_100),
        });
        expect(gap).toEqual({ offsetMs: 500, roundTripMs: 100 });
        expect(t.update).toHaveBeenCalledTimes(2);
        expect(t.update.mock.calls[1][0]).toBe(RENEWED);
        expect(t.read.mock.calls[0][0]).toBe(RENEWED);
        expect(onSession).toHaveBeenCalledTimes(1);
        expect(onSession).toHaveBeenCalledWith(RENEWED);
    });

    it('a session renewed again by the 2nd write or by the read: kept each time', async () => {
        const third: FirebaseSession = { ...SESSION, idToken: 'tok-3' };
        const fourth: FirebaseSession = { ...SESSION, idToken: 'tok-4' };
        const t = clientOf(2_050, { update: [RENEWED, third], read: fourth });
        const onSession = jest.fn();
        await measureBackupClock({
            client: t.client,
            session: SESSION,
            onSession,
            deviceId: 'pc',
            now: clockOf(1_000, 1_500, 2_000, 2_100),
        });
        expect(onSession.mock.calls.map((c) => c[0])).toEqual([
            RENEWED,
            third,
            fourth,
        ]);
        expect(t.read.mock.calls[0][0]).toBe(third);
    });

    it.each([
        ['nothing written', null],
        ['the server value itself', { '.sv': 'timestamp' }],
        ['a text', '1900'],
        ['not finite', Number.POSITIVE_INFINITY],
        ['not a number', Number.NaN],
    ])('an answer that is not a time (%s): not taken', async (_, value) => {
        const t = clientOf(value);
        const gap = await measureBackupClock({
            client: t.client,
            session: SESSION,
            onSession: jest.fn(),
            deviceId: 'pc',
            now: clockOf(1_000, 1_200),
        });
        expect(gap).toBeNull();
    });

    it('a write slower than the limit: not taken; at the limit: taken', async () => {
        const at = (answered: number) =>
            measureBackupClock({
                client: clientOf(1_000 + answered / 2).client,
                session: SESSION,
                onSession: jest.fn(),
                deviceId: 'pc',
                now: clockOf(1_000, 1_000 + answered),
            });
        await expect(at(BACKUP_CLOCK_MAX_ROUND_TRIP_MS)).resolves.toEqual({
            offsetMs: 0,
            roundTripMs: BACKUP_CLOCK_MAX_ROUND_TRIP_MS,
        });
        await expect(
            at(BACKUP_CLOCK_MAX_ROUND_TRIP_MS + 2)
        ).resolves.toBeNull();
    });

    it("this PC's clock gone back during the write: not taken", async () => {
        const gap = await measureBackupClock({
            client: clientOf(1_000).client,
            session: SESSION,
            onSession: jest.fn(),
            deviceId: 'pc',
            now: clockOf(1_000, 999),
        });
        expect(gap).toBeNull();
    });

    it('a gap beyond a day: not taken; a day exactly, either way: taken', async () => {
        const gapOf = (firebaseTime: number) =>
            measureBackupClock({
                client: clientOf(firebaseTime).client,
                session: SESSION,
                onSession: jest.fn(),
                deviceId: 'pc',
                now: clockOf(1_000, 1_000),
            });
        const day = BACKUP_CLOCK_MAX_GAP_MS;
        await expect(gapOf(1_000 + day)).resolves.toEqual({
            offsetMs: day,
            roundTripMs: 0,
        });
        await expect(gapOf(1_000 - day)).resolves.toEqual({
            offsetMs: -day,
            roundTripMs: 0,
        });
        await expect(gapOf(1_000 + day + 1)).resolves.toBeNull();
        await expect(gapOf(1_000 - day - 1)).resolves.toBeNull();
    });

    it('hours are taken, in figures: a PC 2 h behind Firebase (two systems, one keeping UTC)', async () => {
        const gap = await measureBackupClock({
            client: clientOf(1_000 + 7_200_000).client,
            session: SESSION,
            onSession: jest.fn(),
            deviceId: 'pc',
            now: clockOf(1_000, 1_000),
        });
        expect(gap).toEqual({ offsetMs: 7_200_000, roundTripMs: 0 });
    });

    it("a Firebase error is the client's, thrown", async () => {
        const t = clientOf(1_000);
        t.update.mockRejectedValueOnce(new FirebaseBackupError('offline'));
        await expect(
            measureBackupClock({
                client: t.client,
                session: SESSION,
                onSession: jest.fn(),
                deviceId: 'pc',
                now: clockOf(1_000, 1_100),
            })
        ).rejects.toMatchObject({ code: 'offline' });
        expect(t.read).not.toHaveBeenCalled();
    });
});

describe('nextBackupClockGap', () => {
    it("keeps the last gap while the measure's error covers it; else takes the new one", () => {
        // Round trip 100 ms: the true gap is within 50 ms (+1 ms rounding).
        const sample = (offsetMs: number) => ({ offsetMs, roundTripMs: 100 });
        expect(nextBackupClockGap(0, sample(51))).toBe(0);
        expect(nextBackupClockGap(0, sample(-51))).toBe(0);
        expect(nextBackupClockGap(0, sample(52))).toBe(52);
        expect(nextBackupClockGap(0, sample(-52))).toBe(-52);
        expect(nextBackupClockGap(800, sample(760))).toBe(800);
        expect(nextBackupClockGap(800, sample(700))).toBe(700);
        // A round trip of 0: only the rounding's 1 ms.
        expect(nextBackupClockGap(0, { offsetMs: 1, roundTripMs: 0 })).toBe(0);
        expect(nextBackupClockGap(0, { offsetMs: 2, roundTripMs: 0 })).toBe(2);
    });

    it('two clocks that agree: 0, whatever the round trip', async () => {
        // Firebase's time anywhere during the write, by the same clock.
        for (const [sent, written, answered] of [
            [1_000, 1_000, 1_300],
            [1_000, 1_300, 1_300],
            [1_000, 1_151, 1_301],
            [1_000, 1_001, 1_001],
        ]) {
            const sample = await measureBackupClock({
                client: clientOf(written).client,
                session: SESSION,
                onSession: jest.fn(),
                deviceId: 'pc',
                now: clockOf(sent, answered),
            });
            expect(sample).not.toBeNull();
            expect(nextBackupClockGap(0, sample as BackupClockSample)).toBe(0);
        }
    });
});

describe('BackupClock', () => {
    function setup(now: () => number = () => 10_000) {
        const logs: string[] = [];
        const onSession = jest.fn();
        let client: BackupClient | null = null;
        const clock = new BackupClock({
            now,
            log: (message) => logs.push(message),
            client: () => client,
            session: () => SESSION,
            onSession,
            deviceId: () => 'pc',
        });
        /** A measure with this client (`null`: the engine stopped, or off). */
        const measure = (next: BackupClient | null): Promise<void> => {
            client = next;
            return clock.measure();
        };
        return { clock, logs, onSession, measure };
    }

    it('0 before any measure; the gap measured after', async () => {
        const t = setup();
        expect(t.clock.offsetMs).toBe(0);
        // now() is 10 000 throughout: Firebase at 10 750 → +750.
        const c = clientOf(10_750);
        await t.measure(c.client);
        expect(t.clock.offsetMs).toBe(750);
        expect(t.logs).toEqual([]);
        // The host's session and place: the engine's.
        expect(c.update).toHaveBeenCalledWith(SESSION, ['users', 'u1'], {
            'clock/pc': { '.sv': 'timestamp' },
        });
    });

    it("a session renewed by the measure goes to the host's onSession", async () => {
        const t = setup();
        await t.measure(clientOf(10_750, { update: [RENEWED] }).client);
        expect(t.onSession).toHaveBeenCalledWith(RENEWED);
    });

    it('without a client (stopped, or off): nothing asked, not tried, at once', async () => {
        const t = setup();
        await expect(t.measure(null)).resolves.toBe(undefined);
        expect(t.clock.stale()).toBe(true);
        expect(t.clock.offsetMs).toBe(0);
        expect(t.logs).toEqual([]);
    });

    it('a measure that fails keeps the last gap, logs, and never rejects', async () => {
        const t = setup();
        await t.measure(clientOf(10_750).client);
        const failing = clientOf(0);
        failing.update.mockRejectedValueOnce(
            new FirebaseBackupError('offline')
        );
        await expect(t.measure(failing.client)).resolves.toBe(undefined);
        expect(t.clock.offsetMs).toBe(750);
        expect(t.logs).toEqual(['the clock gap could not be measured']);
    });

    it('an answer not taken keeps the last gap, and says so', async () => {
        const t = setup();
        await t.measure(clientOf(10_750).client);
        await t.measure(clientOf('broken').client);
        expect(t.clock.offsetMs).toBe(750);
        expect(t.logs).toEqual([
            'the clock gap was not taken: the last one stays',
        ]);
    });

    it('one measure at a time: a 2nd call joins the one under way', async () => {
        const t = setup();
        let release: (s: FirebaseSession) => void = () => undefined;
        const c = clientOf(10_300);
        c.update.mockImplementationOnce(
            () =>
                new Promise<FirebaseSession>((resolve) => {
                    release = resolve;
                })
        );
        const first = t.measure(c.client);
        const second = t.measure(c.client);
        expect(second).toBe(first);
        release(SESSION);
        await first;
        expect(c.update).toHaveBeenCalledTimes(1);
        expect(t.clock.offsetMs).toBe(300);
        // Ended: a new one starts.
        await t.measure(c.client);
        expect(c.update).toHaveBeenCalledTimes(2);
    });

    it('settled: at once without a measure, the one under way else', async () => {
        const t = setup();
        let settled = false;
        await t.clock.settled();
        let release: (s: FirebaseSession) => void = () => undefined;
        const c = clientOf(10_400);
        c.update.mockImplementationOnce(
            () =>
                new Promise<FirebaseSession>((resolve) => {
                    release = resolve;
                })
        );
        void t.measure(c.client);
        const waiting = t.clock.settled().then(() => {
            settled = true;
        });
        await Promise.resolve();
        expect(settled).toBe(false);
        release(SESSION);
        await waiting;
        expect(settled).toBe(true);
        expect(t.clock.offsetMs).toBe(400);
    });

    it('stale: never tried, then again once the last try is 6 h old (failed or not)', async () => {
        let now = 10_000;
        const t = setup(() => now);
        expect(t.clock.stale()).toBe(true);
        const failing = clientOf(0);
        failing.update.mockRejectedValueOnce(
            new FirebaseBackupError('offline')
        );
        await t.measure(failing.client);
        expect(t.clock.stale()).toBe(false);
        now += BACKUP_CLOCK_REMEASURE_MS - 1;
        expect(t.clock.stale()).toBe(false);
        now += 1;
        expect(t.clock.stale()).toBe(true);
    });

    it('not stale an hour after a try, in figures: the next send does not measure again', async () => {
        let now = 10_000;
        const t = setup(() => now);
        await t.measure(clientOf(10_000).client);
        now += 3_600_000;
        expect(t.clock.stale()).toBe(false);
    });
});
