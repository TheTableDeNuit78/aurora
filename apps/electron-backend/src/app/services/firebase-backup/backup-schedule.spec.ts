import {
    BACKUP_RETRY_MAX_MS,
    BACKUP_SEND_INTERVAL_MS,
    BackupSchedule,
} from './backup-schedule';
import type { BackupSendResult } from './backup-sender';

const OK: BackupSendResult = { sent: 1, skipped: 0, left: false, error: null };
const OFFLINE: BackupSendResult = {
    sent: 0,
    skipped: 0,
    left: true,
    error: 'offline',
};

/** Lets every promise already settled run its continuations. */
const settle = (): Promise<void> =>
    new Promise((resolve) => setImmediate(resolve));

/** A clock whose timers only run when the essay moves it. */
class FakeClock {
    now = 0;
    private count = 0;
    private readonly timers = new Map<
        number,
        { at: number; run: () => void }
    >();

    readonly setTimer = (run: () => void, ms: number): number => {
        const id = ++this.count;
        this.timers.set(id, { at: this.now + ms, run });
        return id;
    };

    readonly clearTimer = (timer: unknown): void => {
        this.timers.delete(timer as number);
    };

    get pending(): number {
        return this.timers.size;
    }

    /** Moves to `to`, running each timer due on the way, the earliest first. */
    async advanceTo(to: number): Promise<void> {
        for (;;) {
            await settle();
            let next: [number, { at: number; run: () => void }] | null = null;
            for (const entry of this.timers)
                if (
                    entry[1].at <= to &&
                    (next === null || entry[1].at < next[1].at)
                )
                    next = entry;
            if (next === null) break;
            this.timers.delete(next[0]);
            this.now = Math.max(this.now, next[1].at);
            next[1].run();
        }
        this.now = Math.max(this.now, to);
        await settle();
    }
}

/**
 * The sends the schedule starts: each one ends when the essay says so
 * (`finish`), or at once with the next scripted result.
 */
class Sends {
    readonly starts: number[] = [];
    active = 0;
    mostAtOnce = 0;
    private readonly ends: Array<(result: BackupSendResult) => void> = [];
    private readonly script: Array<BackupSendResult | 'throw'> = [];
    private manual = false;

    constructor(private readonly clock: FakeClock) {}

    /** Every send waits for `finish` from now on. */
    held(): this {
        this.manual = true;
        return this;
    }

    /** The next sends end at once with these results (then OK). */
    answer(...results: Array<BackupSendResult | 'throw'>): this {
        this.script.push(...results);
        return this;
    }

    readonly send = (): Promise<BackupSendResult> => {
        this.starts.push(this.clock.now);
        this.active++;
        this.mostAtOnce = Math.max(this.mostAtOnce, this.active);
        if (!this.manual) {
            this.active--;
            const next = this.script.shift() ?? OK;
            if (next === 'throw') throw new Error('the base is locked');
            return Promise.resolve(next);
        }
        return new Promise((resolve) =>
            this.ends.push((result) => {
                this.active--;
                resolve(result);
            })
        );
    };

    /** Ends the oldest send under way. */
    async finish(result: Partial<BackupSendResult> = {}): Promise<void> {
        const end = this.ends.shift();
        if (end === undefined) throw new Error('no send under way');
        end({ ...OK, ...result });
        await settle();
    }
}

let clock: FakeClock;
let sends: Sends;
let results: BackupSendResult[];
let schedule: BackupSchedule;

beforeEach(() => {
    clock = new FakeClock();
    sends = new Sends(clock);
    results = [];
    schedule = new BackupSchedule({
        send: sends.send,
        onResult: (result) => results.push(result),
        now: () => clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
    });
});

const gaps = (starts: readonly number[]): number[] =>
    starts.slice(1).map((start, i) => start - starts[i]);

describe('BackupSchedule (3R-FIREBASE)', () => {
    it('sends at most once per 30 s while marks keep arriving', async () => {
        for (let t = 0; t <= 120_000; t += 1_000) {
            await clock.advanceTo(t);
            schedule.changed();
        }
        await clock.advanceTo(120_000);

        expect(BACKUP_SEND_INTERVAL_MS).toBe(30_000);
        expect(sends.starts).toEqual([0, 30_000, 60_000, 90_000, 120_000]);
        expect(sends.mostAtOnce).toBe(1);
    });

    it('sends the first change after a quiet time at once, and nothing when quiet', async () => {
        schedule.changed();
        await clock.advanceTo(0);
        expect(sends.starts).toEqual([0]);

        await clock.advanceTo(10 * 60_000);
        expect(sends.starts).toEqual([0]);
        expect(clock.pending).toBe(0);

        schedule.changed();
        await clock.advanceTo(10 * 60_000);
        expect(sends.starts).toEqual([0, 10 * 60_000]);
    });

    it('sends at once on a stop, even within the 30 s, and drops the planned send', async () => {
        schedule.changed();
        await clock.advanceTo(0);
        await clock.advanceTo(5_000);
        schedule.changed();
        expect(clock.pending).toBe(1);

        const flushed = schedule.flushNow();
        expect(sends.starts).toEqual([0, 5_000]);
        await expect(flushed).resolves.toEqual(OK);

        await clock.advanceTo(120_000);
        expect(sends.starts).toEqual([0, 5_000]);
    });

    it('never sends twice at once: calls during a send make one more, after it', async () => {
        sends.held();
        const first = schedule.flushNow();
        await clock.advanceTo(1_000);
        schedule.changed();
        schedule.changed();
        const second = schedule.flushNow();
        const third = schedule.flushNow();
        expect(sends.starts).toEqual([0]);

        await clock.advanceTo(2_000);
        await sends.finish({ sent: 1 });
        // The stop asked meanwhile goes at once, after the first.
        expect(sends.starts).toEqual([0, 2_000]);
        await expect(first).resolves.toMatchObject({ sent: 1 });

        await sends.finish({ sent: 2 });
        await expect(second).resolves.toMatchObject({ sent: 2 });
        await expect(third).resolves.toMatchObject({ sent: 2 });
        await clock.advanceTo(10 * 60_000);
        expect(sends.starts).toEqual([0, 2_000]);
        expect(sends.mostAtOnce).toBe(1);
    });

    it('sends a change made during a send 30 s after that send started', async () => {
        sends.held();
        void schedule.flushNow();
        await clock.advanceTo(2_000);
        schedule.changed();
        await clock.advanceTo(3_000);
        await sends.finish();
        expect(sends.starts).toEqual([0]);

        await clock.advanceTo(29_999);
        expect(sends.starts).toEqual([0]);
        await clock.advanceTo(30_000);
        expect(sends.starts).toEqual([0, 30_000]);
    });

    it('sends again 30 s later what a send left behind', async () => {
        sends.answer({ ...OK, left: true });
        await schedule.flushNow();
        await clock.advanceTo(10 * 60_000);
        expect(sends.starts).toEqual([0, 30_000]);
    });

    it('tries again 30 s, 1, 2, 4, 8 min later, never more than 10 min, then from 30 s after a success', async () => {
        sends.answer(
            OFFLINE,
            { ...OFFLINE, error: 'timeout' },
            { ...OFFLINE, error: 'server' },
            { ...OFFLINE, error: 'quota' },
            'throw',
            OFFLINE,
            OFFLINE,
            OK,
            OFFLINE
        );
        schedule.changed();
        await clock.advanceTo(40_000);
        // A change does not hasten a planned retry.
        schedule.changed();
        await clock.advanceTo(3_000_000);

        expect(gaps(sends.starts.slice(0, 8))).toEqual([
            30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000,
        ]);
        expect(BACKUP_RETRY_MAX_MS).toBe(600_000);
        expect(results[7]).toEqual(OK);
        expect(results[4]).toMatchObject({ error: 'local' });
        expect(schedule.failuresInRow).toBe(0);

        const quietFrom = clock.now;
        schedule.changed();
        await clock.advanceTo(quietFrom);
        await clock.advanceTo(quietFrom + 30_000);
        // Failed at once, tried again 30 s later: the delays started over.
        expect(sends.starts.slice(8)).toEqual([quietFrom, quietFrom + 30_000]);
    });

    it('tries at once on a stop during the wait, and lengthens the wait if it fails again', async () => {
        sends.answer(OFFLINE, OFFLINE);
        schedule.changed();
        await clock.advanceTo(10_000);
        expect(schedule.failuresInRow).toBe(1);

        await expect(schedule.flushNow()).resolves.toEqual(OFFLINE);
        expect(sends.starts).toEqual([0, 10_000]);
        expect(schedule.failuresInRow).toBe(2);
        await clock.advanceTo(10_000 + 59_999);
        expect(sends.starts).toHaveLength(2);
        await clock.advanceTo(10_000 + 60_000);
        expect(sends.starts).toEqual([0, 10_000, 70_000]);
    });

    it('tells a stop asked during a failing send why its marks still wait', async () => {
        sends.held();
        const first = schedule.flushNow();
        const second = schedule.flushNow();
        await sends.finish(OFFLINE);

        await expect(first).resolves.toEqual(OFFLINE);
        await expect(second).resolves.toEqual(OFFLINE);
        expect(sends.starts).toEqual([0]);
        await clock.advanceTo(30_000);
        expect(sends.starts).toEqual([0, 30_000]);
    });

    it('waits for a sign-in after a refusal, then sends at once', async () => {
        sends.answer({ ...OFFLINE, error: 'signed-out' });
        schedule.changed();
        await clock.advanceTo(0);
        expect(results).toEqual([{ ...OFFLINE, error: 'signed-out' }]);
        expect(schedule.waitingForSignIn).toBe(true);

        schedule.changed();
        await expect(schedule.flushNow()).resolves.toBeNull();
        await clock.advanceTo(3_600_000);
        expect(sends.starts).toEqual([0]);

        await expect(schedule.signedIn()).resolves.toEqual(OK);
        expect(sends.starts).toEqual([0, 3_600_000]);
        expect(schedule.waitingForSignIn).toBe(false);
    });

    it('starts nothing once stopped; a send under way ends normally', async () => {
        sends.held();
        const under = schedule.flushNow();
        schedule.changed();
        const after = schedule.flushNow();
        schedule.stop();
        await expect(after).resolves.toBeNull();

        await sends.finish({ sent: 4 });
        await expect(under).resolves.toMatchObject({ sent: 4 });
        schedule.changed();
        await expect(schedule.flushNow()).resolves.toBeNull();
        await clock.advanceTo(3_600_000);
        expect(sends.starts).toEqual([0]);
    });
});
