/**
 * `BackupManualSends` alone (3R-FIREBASE-ANNULER-ENVOI-F5,
 * 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5): the survivors of its first Stryker run
 * (8 Dec 2026, 21:29), each one pinned here — the click's answer, the stop
 * a send rides on, the timer always cleared, two clicks or two sends that
 * never mix.
 */
import type { BackupSchedule } from './backup-schedule';
import type { BackupSendResult } from './backup-sender';
import {
    BackupManualSends,
    type BackupManualSendPorts,
} from './backup-manual-send';

const DONE: BackupSendResult = {
    sent: 2,
    skipped: 0,
    left: false,
    error: null,
};
const CANCELLED: BackupSendResult = {
    sent: 1,
    skipped: 0,
    left: true,
    error: null,
    cancelled: true,
};

interface Deferred {
    readonly promise: Promise<BackupSendResult | null>;
    resolve(value: BackupSendResult | null): void;
    reject(error: Error): void;
}

function deferred(): Deferred {
    let resolve: (value: BackupSendResult | null) => void = () => undefined;
    let reject: (error: Error) => void = () => undefined;
    const promise = new Promise<BackupSendResult | null>((ok, ko) => {
        resolve = ok;
        reject = ko;
    });
    return { promise, resolve, reject };
}

/** A bench: the schedule's sends are answered by hand, timers by hand. */
function bench(withSchedule = true) {
    const sends: Deferred[] = [];
    const flushNow = jest.fn(() => {
        const next = deferred();
        sends.push(next);
        return next.promise;
    });
    const schedule = { flushNow } as unknown as BackupSchedule;
    const timers: { run: () => void; ms: number; id: number }[] = [];
    let nextId = 0;
    const setTimer = jest.fn((run: () => void, ms: number): unknown => {
        nextId += 1;
        timers.push({ run, ms, id: nextId });
        return nextId;
    });
    const clearTimer = jest.fn((timer: unknown): void => {
        void timer;
    });
    const publish = jest.fn((): void => undefined);
    const ports: BackupManualSendPorts = {
        schedule: () => (withSchedule ? schedule : null),
        limitMs: () => 5000,
        setTimer,
        clearTimer,
        publish,
    };
    return {
        sends,
        flushNow,
        timers,
        setTimer,
        clearTimer,
        publish,
        manual: new BackupManualSends(ports),
    };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('BackupManualSends', () => {
    it('a send nobody clicked: running, not stopped, no key read first', () => {
        const { manual } = bench();
        const turn = manual.begin();
        expect(turn.stopped()).toBe(false);
        expect(turn.checkFirst).toBe(false);
        expect(manual.sending()).toBe(true);
        expect(manual.shown('ready')).toBe('sending');
        turn.end();
        expect(manual.sending()).toBe(false);
        expect(manual.shown('ready')).toBe('ready');
    });

    it('shows « sending » only on a ready engine with a send under way', () => {
        const { manual } = bench();
        expect(manual.shown('ready')).toBe('ready');
        manual.begin();
        expect(manual.shown('error')).toBe('error');
        expect(manual.shown('ready')).toBe('sending');
        manual.cancel();
        expect(manual.shown('ready')).toBe('ready');
    });

    it('an older send ending leaves the newer one running', () => {
        const { manual } = bench();
        const first = manual.begin();
        const second = manual.begin();
        first.end();
        expect(manual.sending()).toBe(true);
        second.end();
        expect(manual.sending()).toBe(false);
    });

    it('the click rides on the next send only: its key read first, once', async () => {
        const { manual, sends } = bench();
        const answer = manual.send();
        const taken = manual.begin();
        expect(taken.checkFirst).toBe(true);
        expect(taken.stopped()).toBe(false);
        const other = manual.begin();
        expect(other.checkFirst).toBe(false);
        sends[0].resolve(DONE);
        await expect(answer).resolves.toBe(DONE);
    });

    it('cancelled before its send started: that send stops at once', async () => {
        const { manual } = bench();
        const answer = manual.send();
        expect(manual.cancel()).toBe(true);
        await expect(answer).resolves.toBe('cancelled');
        const turn = manual.begin();
        expect(turn.checkFirst).toBe(true);
        expect(turn.stopped()).toBe(true);
        expect(manual.sending()).toBe(false);
    });

    it('answers « cancelled » when the send says it was cancelled', async () => {
        const { manual, sends, clearTimer, timers } = bench();
        const answer = manual.send();
        sends[0].resolve(CANCELLED);
        await expect(answer).resolves.toBe('cancelled');
        expect(clearTimer).toHaveBeenCalledWith(timers[0].id);
    });

    it('a send that answers nothing answers null at once, timer cleared', async () => {
        const { manual, sends, clearTimer, timers } = bench();
        const answer = manual.send();
        sends[0].resolve(null);
        await expect(answer).resolves.toBeNull();
        expect(clearTimer).toHaveBeenCalledTimes(1);
        expect(clearTimer).toHaveBeenCalledWith(timers[0].id);
    });

    it('a send that fails answers null at once and lets the click go', async () => {
        const { manual, sends, clearTimer, timers } = bench();
        const answer = manual.send();
        sends[0].reject(new Error('gone'));
        await expect(answer).resolves.toBeNull();
        expect(clearTimer).toHaveBeenCalledWith(timers[0].id);
        expect(manual.begin().checkFirst).toBe(false);
    });

    it('answers once: a cancel then the send ending clears the timer once', async () => {
        const { manual, sends, clearTimer } = bench();
        const answer = manual.send();
        manual.cancel();
        sends[0].resolve(DONE);
        await expect(answer).resolves.toBe('cancelled');
        await settle();
        expect(clearTimer).toHaveBeenCalledTimes(1);
    });

    it('the wait passed: null, the send goes on; an older send ending keeps the newer click', async () => {
        const { manual, sends, timers } = bench();
        const first = manual.send();
        expect(timers[0].ms).toBe(5000);
        timers[0].run();
        await expect(first).resolves.toBeNull();
        const second = manual.send();
        sends[0].resolve(DONE);
        await settle();
        const turn = manual.begin();
        expect(turn.checkFirst).toBe(true);
        sends[1].resolve(DONE);
        await expect(second).resolves.toBe(DONE);
    });

    it('without a schedule: null, nothing asked, no timer', async () => {
        const { manual, flushNow, setTimer } = bench(false);
        await expect(manual.send()).resolves.toBeNull();
        await expect(manual.flush()).resolves.toBeNull();
        expect(flushNow).not.toHaveBeenCalled();
        expect(setTimer).not.toHaveBeenCalled();
    });

    it('cancel: true for a send running alone, or a click waiting alone', () => {
        const running = bench().manual;
        running.begin();
        expect(running.cancel()).toBe(true);
        expect(running.cancel()).toBe(false);

        const waiting = bench().manual;
        void waiting.send();
        expect(waiting.cancel()).toBe(true);
        expect(waiting.cancel()).toBe(false);

        expect(bench().manual.cancel()).toBe(false);
    });

    it('cancelSend says the status again only when it stopped something', () => {
        const { manual, publish } = bench();
        expect(manual.cancelSend()).toBe(false);
        expect(publish).not.toHaveBeenCalled();
        manual.begin();
        expect(manual.cancelSend()).toBe(true);
        expect(publish).toHaveBeenCalledTimes(1);
    });

    it('flush: the send result, null when it fails, the timer always cleared', async () => {
        const { manual, sends, clearTimer, timers } = bench();
        const ok = manual.flush();
        sends[0].resolve(DONE);
        await expect(ok).resolves.toBe(DONE);
        expect(clearTimer).toHaveBeenLastCalledWith(timers[0].id);

        const failed = manual.flush();
        sends[1].reject(new Error('gone'));
        await expect(failed).resolves.toBe(null);
        expect(clearTimer).toHaveBeenLastCalledWith(timers[1].id);
        expect(clearTimer).toHaveBeenCalledTimes(2);
    });

    it('flush: the wait passed, null', async () => {
        const { manual, timers } = bench();
        const waited = manual.flush();
        timers[0].run();
        await expect(waited).resolves.toBe(null);
    });
});
