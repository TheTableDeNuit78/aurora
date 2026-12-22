/**
 * 3R-FIREBASE-HORS-LIGNE-ETAT: `retryNow()` — the network came back, the
 * retry planned after a failure leaves now (not after 30 s… 10 min); nothing
 * else is hastened. Fake timers: nothing waits for real.
 */
import { BackupSchedule } from './backup-schedule';
import type { BackupSendResult } from './backup-sender';
import type { BackupSendErrorCode } from './backup-sender';

const OK: BackupSendResult = { sent: 1, skipped: 0, left: false, error: null };

const failed = (error: BackupSendErrorCode): BackupSendResult => ({
    sent: 0,
    skipped: 0,
    left: true,
    error,
});

/** The promises settle; the clock does not move. */
const settle = (): Promise<void> => jest.advanceTimersByTimeAsync(0);

/** Each send answers the next result given, the last one after. */
function sendsAnswering(...results: BackupSendResult[]) {
    let index = 0;
    return jest.fn<Promise<BackupSendResult>, []>(async () => {
        const result = results[Math.min(index, results.length - 1)];
        index++;
        return result;
    });
}

function scheduleOf(send: () => Promise<BackupSendResult>): BackupSchedule {
    return new BackupSchedule({ send, now: () => Date.now() });
}

describe('BackupSchedule.retryNow (3R-FIREBASE-HORS-LIGNE-ETAT)', () => {
    let schedule: BackupSchedule | null = null;

    beforeEach(() => {
        jest.useFakeTimers({ now: new Date('2026-12-04T03:00:00Z') });
    });

    afterEach(() => {
        schedule?.stop();
        schedule = null;
        jest.useRealTimers();
    });

    it('sends the planned retry at once, without waiting for its 30 s', async () => {
        const send = sendsAnswering(failed('offline'), OK);
        schedule = scheduleOf(send);
        await schedule.flushNow();
        expect(send).toHaveBeenCalledTimes(1);
        expect(schedule.failuresInRow).toBe(1);

        schedule.retryNow();
        await settle();

        expect(send).toHaveBeenCalledTimes(2);
        expect(schedule.failuresInRow).toBe(0);
        // The retry planned at 30 s was the one sent: never a second one.
        await jest.advanceTimersByTimeAsync(600_000);
        expect(send).toHaveBeenCalledTimes(2);
    });

    it('failing again, plans the next step of the retries (no tight loop)', async () => {
        const send = sendsAnswering(failed('offline'), failed('offline'), OK);
        schedule = scheduleOf(send);
        await schedule.flushNow();

        schedule.retryNow();
        await settle();
        expect(send).toHaveBeenCalledTimes(2);
        expect(schedule.failuresInRow).toBe(2);

        // The next retry: 1 min after, not before.
        await jest.advanceTimersByTimeAsync(59_000);
        expect(send).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(1_000);
        expect(send).toHaveBeenCalledTimes(3);
    });

    it('(guard) keeps the 30 s cadence when no send failed', async () => {
        const send = sendsAnswering(OK);
        schedule = scheduleOf(send);
        await schedule.flushNow();
        schedule.changed();

        schedule.retryNow();
        await settle();

        expect(send).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(30_000);
        expect(send).toHaveBeenCalledTimes(2);
    });

    it('sends nothing while a sign-in is awaited', async () => {
        const send = sendsAnswering(failed('offline'), failed('denied'));
        schedule = scheduleOf(send);
        await schedule.flushNow();
        await jest.advanceTimersByTimeAsync(30_000);
        expect(send).toHaveBeenCalledTimes(2);
        expect(schedule.waitingForSignIn).toBe(true);

        schedule.retryNow();
        await settle();

        expect(send).toHaveBeenCalledTimes(2);
    });

    it('sends nothing once stopped', async () => {
        const send = sendsAnswering(failed('offline'), OK);
        schedule = scheduleOf(send);
        await schedule.flushNow();
        schedule.stop();

        schedule.retryNow();
        await settle();

        expect(send).toHaveBeenCalledTimes(1);
    });

    it('never starts a second send while one is under way', async () => {
        let enVol = 0;
        let mostEnVol = 0;
        let release: (result: BackupSendResult) => void = () => undefined;
        const send = jest.fn<Promise<BackupSendResult>, []>();
        send.mockImplementationOnce(async () => failed('offline'));
        send.mockImplementation(async () => {
            enVol++;
            mostEnVol = Math.max(mostEnVol, enVol);
            const result = await new Promise<BackupSendResult>((resolve) => {
                release = resolve;
            });
            enVol--;
            return result;
        });
        schedule = scheduleOf(send);
        await schedule.flushNow();
        // A stop (the film closed) sends at once, even with a retry planned.
        const flushed = schedule.flushNow();
        await settle();
        expect(schedule.sending).toBe(true);

        schedule.retryNow();
        await settle();
        expect(enVol).toBe(1);

        release(OK);
        await flushed;
        expect(mostEnVol).toBe(1);
        expect(send).toHaveBeenCalledTimes(2);
    });
});
