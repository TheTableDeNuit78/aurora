import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import {
    createSlowRelaunchState,
    SLOW_RELAUNCH,
    type SlowRelaunchOptions,
    type SlowRelaunchState,
    watchSlowConnection,
} from './download-slow-relaunch';

const MiB = 1024 * 1024;

describe('slow connection relaunch (R6, E3)', () => {
    let readable: PassThrough;
    let state: SlowRelaunchState;

    beforeEach(() => {
        jest.useFakeTimers();
        readable = new PassThrough();
        readable.on('error', () => undefined);
        state = createSlowRelaunchState();
    });
    afterEach(() => {
        readable.destroy();
        jest.runAllTicks();
        jest.useRealTimers();
    });

    const watch = (options: Partial<SlowRelaunchOptions> = {}) =>
        watchSlowConnection(readable, {
            state,
            eligible: true,
            totalBytes: 2048 * MiB,
            remainingBytes: 2048 * MiB,
            ...options,
        });

    /** One sample of the connection: `bytes` arrive, then a second passes. */
    const sample = (bytes: number) => {
        if (bytes > 0) {
            readable.write(Buffer.alloc(Math.round(bytes)));
        }
        jest.runAllTicks();
        jest.advanceTimersByTime(SLOW_RELAUNCH.sampleMs);
        jest.runAllTicks();
    };
    const samples = (count: number, bytes: number) => {
        for (let i = 0; i < count; i++) sample(bytes);
    };

    it('keeps its thresholds: half the speed of the 2nd to 10th second, judged on 10 s, never before 20 s', () => {
        expect(SLOW_RELAUNCH).toMatchObject({
            sampleMs: 1000,
            baselineFrom: 2,
            baselineTo: 10,
            window: 10,
            minAge: 20,
            dropRatio: 0.5,
            recoveryRatio: 1.5,
            probesPerSample: 10,
            maxPausedShare: 0.5,
            minBaselineBytes: 65_536,
            minTotalBytes: 64 * MiB,
            minRemainingBytes: 16 * MiB,
            maxPerDownload: 20,
        });
    });

    it('relaunches, with the reconnectable ETIMEDOUT code, once the last 10 s fall below half the reference', async () => {
        const failure = once(readable, 'error');
        watch();
        samples(15, MiB);
        samples(7, 0.3 * MiB);
        // second 22: the last 10 s hold 3 × 1 + 7 × 0.3 MiB = 0.51 MiB/s.
        expect(readable.destroyed).toBe(false);
        sample(0.3 * MiB);
        // second 23: 2 × 1 + 8 × 0.3 MiB = 0.44 MiB/s, below 0.5.
        expect(readable.destroyed).toBe(true);
        await expect(failure).resolves.toEqual([
            expect.objectContaining({
                code: 'ETIMEDOUT',
                receiving: true,
                slowRelaunch: true,
            }),
        ]);
        expect(state.relaunches).toBe(1);
        expect(state.pendingTriggerRate).toBeCloseTo(0.44 * MiB, -3);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('relaunches a connection that stops dead after a good start, long before the 30 s watchdog', async () => {
        const failure = once(readable, 'error');
        watch();
        samples(15, MiB);
        samples(5, 0);
        // second 20: 5 MiB in the last 10 s, exactly half — not below.
        expect(readable.destroyed).toBe(false);
        sample(0);
        expect(readable.destroyed).toBe(true);
        expect(state.relaunches).toBe(1);
        // Whoever took the account's place may have stopped it.
        await expect(failure).resolves.toEqual([
            expect.objectContaining({ receiving: false }),
        ]);
    });

    it('never relaunches before 20 s', () => {
        watch();
        samples(11, MiB);
        samples(8, 0.1 * MiB);
        expect(readable.destroyed).toBe(false);
        sample(0.1 * MiB);
        expect(readable.destroyed).toBe(true);
    });

    it('lets a steady connection run, its speed varying by a third', () => {
        const onRelaunch = jest.fn();
        watch({ onRelaunch });
        for (let second = 0; second < 120; second++) {
            sample(second % 3 === 0 ? 0.7 * MiB : 1.1 * MiB);
        }
        expect(readable.destroyed).toBe(false);
        expect(onRelaunch).not.toHaveBeenCalled();
        expect(state).toEqual(createSlowRelaunchState());
    });

    it.each([
        ['a response that cannot resume', { eligible: false }],
        [
            'a file under 64 MiB',
            { totalBytes: 63 * MiB, remainingBytes: 63 * MiB },
        ],
        ['an unknown size', { totalBytes: null, remainingBytes: null }],
        ['less than 16 MiB left', { remainingBytes: 15 * MiB }],
    ])('does not watch %s', (_name, options) => {
        watch(options);
        expect(jest.getTimerCount()).toBe(0);
        samples(15, MiB);
        samples(20, 0.1 * MiB);
        expect(readable.destroyed).toBe(false);
    });

    it('does not relaunch near the end of the file', () => {
        watch({ totalBytes: 64 * MiB, remainingBytes: 64 * MiB });
        samples(15, 3 * MiB);
        samples(20, 0.5 * MiB);
        // From second 22 the speed is below half, but under 16 MiB remain.
        expect(readable.destroyed).toBe(false);
    });

    it('ignores a reference under 64 KiB/s', () => {
        watch();
        samples(15, 60 * 1024);
        samples(20, 1024);
        expect(readable.destroyed).toBe(false);
    });

    it('never relaunches while a slow disk pauses the reader', () => {
        watch();
        samples(15, MiB);
        readable.pause();
        samples(15, 0);
        expect(readable.destroyed).toBe(false);
        readable.resume();
        samples(9, 1.2 * MiB);
        expect(readable.destroyed).toBe(false);
    });

    it('still relaunches when short write pauses keep the reader paused under half the time', () => {
        watch();
        samples(15, MiB);
        for (let second = 0; second < 8; second++) {
            // A write buffer full for 400 ms of each second, then drained.
            readable.write(Buffer.alloc(0.1 * MiB));
            readable.pause();
            jest.advanceTimersByTime(400);
            readable.resume();
            jest.advanceTimersByTime(600);
            jest.runAllTicks();
        }
        expect(readable.destroyed).toBe(true);
        expect(state.relaunches).toBe(1);
    });

    it('stops relaunching a download whose relaunch did not bring the speed back', () => {
        state.relaunches = 1;
        state.pendingTriggerRate = 0.44 * MiB;
        watch();
        samples(15, 0.6 * MiB);
        // 0.6 MiB/s is under 1.5 × 0.44: the relaunch did not help.
        expect(state.disabled).toBe(true);
        expect(state.pendingTriggerRate).toBeNull();
        expect(jest.getTimerCount()).toBe(0);
        samples(20, 0.1 * MiB);
        expect(readable.destroyed).toBe(false);
    });

    it('keeps relaunching a download whose relaunch brought the speed back', () => {
        state.relaunches = 1;
        state.pendingTriggerRate = 0.3 * MiB;
        watch();
        samples(15, MiB);
        expect(state.disabled).toBe(false);
        expect(state.pendingTriggerRate).toBeNull();
        samples(10, 0.1 * MiB);
        expect(readable.destroyed).toBe(true);
        expect(state.relaunches).toBe(2);
    });

    it('judges the last relaunch even where it may not relaunch again', () => {
        state.relaunches = 1;
        state.pendingTriggerRate = 0.44 * MiB;
        watch({ remainingBytes: 10 * MiB });
        samples(10, 0.5 * MiB);
        expect(state.disabled).toBe(true);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('relaunches at most 20 times per download', () => {
        state.relaunches = 20;
        watch();
        expect(jest.getTimerCount()).toBe(0);
    });

    it('cleans its timer and listeners when the response ends or is stopped', async () => {
        const stop = watch();
        samples(3, MiB);
        expect(jest.getTimerCount()).toBe(1);
        const ended = once(readable, 'end');
        readable.end();
        jest.runAllTicks();
        await ended;
        expect(jest.getTimerCount()).toBe(0);
        expect(readable.listenerCount('data')).toBe(0);
        stop();
        stop();
    });
});
