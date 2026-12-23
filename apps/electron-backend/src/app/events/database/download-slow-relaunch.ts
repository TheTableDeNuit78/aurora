import type { Readable } from 'node:stream';
import { acceptsByteRanges } from './download-resume-validation';
import type { DownloadTask } from './download-task';

/**
 * R6 (C209, E3): relaunch a connection whose throughput collapsed.
 *
 * Some Xtream providers slow a connection down once it has run for a while;
 * a fresh connection resumed with `Range` gets the full speed again. The
 * account allows one connection and the provider keeps the most recent one,
 * so a relaunch replaces the slow connection instead of adding a second.
 *
 * The relaunch reuses the ordinary interruption path: the response is
 * destroyed with the reconnectable `ETIMEDOUT` code, the transfer keeps its
 * partial, and `transferWithReconnects` resumes it with all its checks
 * (overlap proof, 416, totals, stall budget).
 *
 * A connection that stops dead after a good start counts as collapsed too:
 * it is relaunched within seconds instead of after the 30 s inactivity
 * watchdog, which still covers every connection this one does not judge.
 * It never fires on a response that cannot resume, on a small file, near the
 * end of the file, while a slow disk holds the reader paused, or again once a
 * relaunch did not bring the speed back.
 */
export const SLOW_RELAUNCH = {
    sampleMs: 1000,
    /** The reference speed: from the 2nd to the 10th sample of the connection. */
    baselineFrom: 2,
    baselineTo: 10,
    /** The current speed: the last 10 samples. */
    window: 10,
    /**
     * Bytes in the last 2 samples: it still receives. One that stopped dead
     * is relaunched on its 6th silent sample, its window still above 0.
     */
    receivingWindow: 2,
    /** No relaunch before the 20th sample. */
    minAge: 20,
    /** Relaunch when the current speed falls below half the reference. */
    dropRatio: 0.5,
    /** A relaunch helped when the next reference is 1.5× the speed it left. */
    recoveryRatio: 1.5,
    /** The reader's state is probed this many times per sample. */
    probesPerSample: 10,
    /**
     * A span where more than this share of the probes found the reader paused
     * measures the disk, not the server. Pause events cannot tell them apart:
     * `pipe` pauses the reader for every chunk larger than the write buffer
     * (node 24, 64 KiB chunks: paused 96 % of the time from a pause to its
     * resume when the network is the bottleneck, 97 % when the disk is),
     * while the probes find it paused 8 % against 98 % of the time.
     */
    maxPausedShare: 0.5,
    /**
     * Below 64 KiB per sample the reference proves nothing. It also keeps a
     * relaunch far above the reconnect loop's 64 KiB progress threshold, so a
     * relaunch never spends that loop's stall budget.
     */
    minBaselineBytes: 65_536,
    minTotalBytes: 64 * 1024 * 1024,
    minRemainingBytes: 16 * 1024 * 1024,
    maxPerDownload: 20,
};

export type SlowRelaunchLimits = typeof SLOW_RELAUNCH;

/** Kept on the download across its connections, once it relaunched one. */
export interface SlowRelaunchState {
    relaunches: number;
    /** The speed that triggered the last relaunch, until the next connection judges it. */
    pendingTriggerRate: number | null;
    /** A relaunch did not bring the speed back: no more for this download. */
    disabled: boolean;
}

export interface SlowRelaunchOptions {
    state: SlowRelaunchState;
    /** The response can be resumed with `Range` and the download allows it. */
    eligible: boolean;
    /** Bytes of the entity still to come when the response starts; null if unknown. */
    remainingBytes: number | null;
    totalBytes: number | null;
    /** Called just before the response is destroyed for a relaunch. */
    onRelaunch?: (state: SlowRelaunchState) => void;
    limits?: SlowRelaunchLimits;
}

export class SlowConnectionError extends Error {
    readonly code = 'ETIMEDOUT';
    readonly slowRelaunch = true;

    constructor(
        baseline: number,
        current: number,
        /** Slow, not stopped: nobody had taken its place yet. */
        readonly receiving: boolean
    ) {
        super(
            `Download connection relaunched: its speed fell from ${Math.round(baseline)} to ${Math.round(current)} bytes per sample`
        );
        this.name = 'SlowConnectionError';
    }
}

export function createSlowRelaunchState(): SlowRelaunchState {
    return { relaunches: 0, pendingTriggerRate: null, disabled: false };
}

/**
 * The watcher of one response of a download. `limits` is passed by the
 * transfer so a test can shrink the thresholds of the module it imports.
 */
export function watchDownloadSpeed(
    readable: Readable,
    task: Pick<DownloadTask, 'slowRelaunch'>,
    response: { status: number; headers: unknown },
    totalBytes: number | null,
    startOffset: number,
    limits: SlowRelaunchLimits
): () => void {
    return watchSlowConnection(readable, {
        state: task.slowRelaunch ?? createSlowRelaunchState(),
        eligible: acceptsByteRanges(response.status, response.headers),
        totalBytes,
        remainingBytes: totalBytes === null ? null : totalBytes - startOffset,
        onRelaunch: (state) => {
            task.slowRelaunch = state;
        },
        limits,
    });
}

export function watchSlowConnection(
    readable: Readable,
    options: SlowRelaunchOptions
): () => void {
    const { state } = options;
    const limits = options.limits ?? SLOW_RELAUNCH;
    const judgesPrevious = state.pendingTriggerRate !== null;
    const watches =
        options.eligible &&
        !state.disabled &&
        state.relaunches < limits.maxPerDownload &&
        options.totalBytes !== null &&
        options.totalBytes >= limits.minTotalBytes &&
        options.remainingBytes !== null &&
        options.remainingBytes >= limits.minRemainingBytes;
    if (
        (!watches && !judgesPrevious) ||
        readable.destroyed ||
        readable.readableEnded ||
        readable.closed
    ) {
        return () => undefined;
    }

    let bytes = 0;
    // samples[k]: bytes received after k samples; pausedShare[k]: the share
    // of the probes of sample k that found the reader paused.
    const samples: number[] = [0];
    const pausedShare: number[] = [0];
    let probes = 0;
    let pausedProbes = 0;
    let baseline: number | null = null;
    let stopped = false;

    const onData = (chunk: Buffer | string) => {
        bytes += Buffer.isBuffer(chunk)
            ? chunk.length
            : Buffer.byteLength(chunk);
    };
    const pausedTooLong = (from: number, to: number) =>
        pausedShare.slice(from + 1, to + 1).reduce((sum, s) => sum + s, 0) >
        (to - from) * limits.maxPausedShare;

    const judgeBaseline = () => {
        const from = limits.baselineFrom;
        const to = limits.baselineTo;
        if (pausedTooLong(from, to)) {
            return;
        }
        baseline = (samples[to] - samples[from]) / (to - from);
        if (state.pendingTriggerRate !== null) {
            if (baseline < state.pendingTriggerRate * limits.recoveryRatio) {
                state.disabled = true;
            }
            state.pendingTriggerRate = null;
        }
    };

    const probe = () => {
        if (stopped || readable.destroyed) {
            return;
        }
        probes += 1;
        if (readable.readableFlowing === false) {
            pausedProbes += 1;
        }
        if (probes < limits.probesPerSample) {
            return;
        }
        samples.push(bytes);
        pausedShare.push(pausedProbes / probes);
        probes = 0;
        pausedProbes = 0;
        judge();
    };

    const judge = () => {
        const sample = samples.length - 1;
        if (sample === limits.baselineTo) {
            judgeBaseline();
            if (!watches || state.disabled) {
                stop();
                return;
            }
        }
        if (
            !watches ||
            baseline === null ||
            baseline < limits.minBaselineBytes ||
            sample < limits.minAge
        ) {
            return;
        }
        const from = sample - limits.window;
        if (pausedTooLong(from, sample)) {
            return;
        }
        const current = (samples[sample] - samples[from]) / limits.window;
        const remaining = (options.remainingBytes ?? 0) - bytes;
        if (
            current >= baseline * limits.dropRatio ||
            remaining < limits.minRemainingBytes
        ) {
            return;
        }
        state.relaunches += 1;
        state.pendingTriggerRate = current;
        const error = new SlowConnectionError(
            baseline,
            current,
            samples[sample] > samples[sample - limits.receivingWindow]
        );
        stop();
        options.onRelaunch?.(state);
        readable.destroy(error);
    };

    const timer = setInterval(
        probe,
        Math.max(1, Math.round(limits.sampleMs / limits.probesPerSample))
    );
    timer.unref();
    function stop() {
        if (stopped) {
            return;
        }
        stopped = true;
        clearInterval(timer);
        readable.removeListener('data', onData);
        readable.removeListener('end', stop);
        readable.removeListener('close', stop);
    }
    readable.on('data', onData);
    readable.once('end', stop);
    readable.once('close', stop);
    return stop;
}
