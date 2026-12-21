/**
 * The start's read-back again after a failure (`backup-restore-retry.ts`,
 * taken out of `backup-runner.ts` for 3R-FIREBASE-HORLOGE): the delays, the
 * network back, the stop.
 */
import {
    BACKUP_RESTORE_RETRY_FIRST_MS,
    BACKUP_RESTORE_RETRY_MAX_MS,
    BackupRestoreRetry,
} from './backup-restore-retry';

/**
 * The engine's times, short by default; `{}`: none given, the app's own. An
 * object, not two parameters: an `undefined` argument takes the parameter's
 * default — the app's times were never read (the 1st run, 11 Dec 2026).
 */
function setup(
    { firstMs, maxMs }: { firstMs?: number; maxMs?: number } = {
        firstMs: 20,
        maxMs: 70,
    }
) {
    const timers: { run: () => void; ms: number; cleared: boolean }[] = [];
    const run = jest.fn();
    const retry = new BackupRestoreRetry({
        run,
        setTimer: (fire, ms) => {
            const timer = { run: fire, ms, cleared: false };
            timers.push(timer);
            return timer;
        },
        clearTimer: (timer) => {
            (timer as { cleared: boolean }).cleared = true;
        },
        firstMs: () => firstMs,
        maxMs: () => maxMs,
    });
    /** The last timer planned, fired as its delay passed. */
    const fire = (): void => timers[timers.length - 1].run();
    return { retry, run, timers, fire };
}

describe('BackupRestoreRetry', () => {
    it('waits the first delay, doubled at each failure, up to the ceiling', () => {
        const t = setup();
        t.retry.failed();
        t.retry.failed();
        t.retry.failed();
        t.retry.failed();
        expect(t.timers.map((timer) => timer.ms)).toEqual([20, 40, 70, 70]);
        expect(t.run).not.toHaveBeenCalled();
    });

    it("the app's times without the engine's: 30 s, then up to 10 min", () => {
        const t = setup({});
        for (let i = 0; i < 7; i++) t.retry.failed();
        expect(t.timers.map((timer) => timer.ms)).toEqual([
            BACKUP_RESTORE_RETRY_FIRST_MS,
            60_000,
            120_000,
            240_000,
            480_000,
            BACKUP_RESTORE_RETRY_MAX_MS,
            BACKUP_RESTORE_RETRY_MAX_MS,
        ]);
        expect(BACKUP_RESTORE_RETRY_FIRST_MS).toBe(30_000);
        expect(BACKUP_RESTORE_RETRY_MAX_MS).toBe(600_000);
    });

    it('a read-back that worked: the next failure waits the first delay again', () => {
        const t = setup();
        t.retry.failed();
        t.retry.failed();
        t.retry.succeeded();
        t.retry.failed();
        expect(t.timers.map((timer) => timer.ms)).toEqual([20, 40, 20]);
    });

    it('a new failure clears the timer planned before: one read-back at a time', () => {
        const t = setup();
        t.retry.failed();
        t.retry.failed();
        expect(t.timers.map((timer) => timer.cleared)).toEqual([true, false]);
    });

    it('its delay passed: the read-back runs, and none is planned any more', () => {
        const t = setup();
        t.retry.failed();
        t.fire();
        expect(t.run).toHaveBeenCalledTimes(1);
        expect(t.retry.now()).toBe(false);
        expect(t.run).toHaveBeenCalledTimes(1);
    });

    it('the network back: the one planned runs at once, its timer cleared', () => {
        const t = setup();
        t.retry.failed();
        expect(t.retry.now()).toBe(true);
        expect(t.run).toHaveBeenCalledTimes(1);
        expect(t.timers[0].cleared).toBe(true);
        // Once only.
        expect(t.retry.now()).toBe(false);
        expect(t.run).toHaveBeenCalledTimes(1);
    });

    it('the network back with none planned: nothing', () => {
        const t = setup();
        expect(t.retry.now()).toBe(false);
        expect(t.run).not.toHaveBeenCalled();
    });

    it('cancelled (a read-back started, the engine stopped): the timer planned is cleared, once', () => {
        const t = setup();
        t.retry.failed();
        t.retry.cancel();
        expect(t.timers[0].cleared).toBe(true);
        t.timers[0].cleared = false;
        t.retry.cancel();
        expect(t.timers[0].cleared).toBe(false);
        expect(t.retry.now()).toBe(false);
    });
});
