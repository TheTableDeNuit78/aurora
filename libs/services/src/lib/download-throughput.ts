/**
 * Download throughput of the downloads screen.
 *
 * Hugo, 17 Nov 2026 at 03:37: the downloads screen shows "a graph of your
 * connection" and "how many MB per second you do".
 *
 * Measured on the renderer, from the progress the main process already
 * publishes: each active transfer writes its byte count every 500 ms
 * (`download-transfer.ts` `progressThrottleMs`) and pings the window, which
 * reloads the list. A rate is taken over a sliding window of a few seconds,
 * not from one update to the next, so that the delay of one update (database
 * write, IPC, reload) weighs a few milliseconds over seconds, not over 500 ms.
 * Pure and clock-free: the caller passes the time.
 */

import type { DownloadStatus } from './downloads.models';

export interface ThroughputItem {
    readonly id: number;
    readonly status: DownloadStatus;
    readonly bytesDownloaded?: number;
    readonly totalBytes?: number;
}

/** A rate covers this much time, so one late update weighs little. */
export const THROUGHPUT_WINDOW_MS = 3_000;
/** Without a new update for this long, a rate decays instead of freezing. */
export const THROUGHPUT_STALE_MS = 1_000;
/** One point per second: the last three minutes. */
export const THROUGHPUT_HISTORY_POINTS = 180;
/** The first points of a run measure too short a time to set a record. */
export const THROUGHPUT_RECORD_WARMUP_POINTS = 3;

interface Sample {
    readonly at: number;
    readonly bytes: number;
}

interface Seen {
    readonly bytes: number;
    readonly status: DownloadStatus;
}

function validBytes(value: number | undefined): number | null {
    return value !== undefined && Number.isFinite(value) && value >= 0
        ? value
        : null;
}

export class DownloadThroughputMeter {
    private readonly samples = new Map<number, Sample[]>();
    private readonly seen = new Map<number, Seen>();
    private readonly points: number[] = [];
    private session = 0;
    private best: number;
    private running = 0;
    private waiting = 0;

    constructor(initialRecord = 0) {
        this.best =
            Number.isFinite(initialRecord) && initialRecord > 0
                ? initialRecord
                : 0;
    }

    /** Transfers receiving bytes now. */
    get activeCount(): number {
        return this.running;
    }

    /** True while a transfer runs or waits in the queue: the clock ticks. */
    get isBusy(): boolean {
        return this.running + this.waiting > 0;
    }

    /** Bytes received since the app started (all profiles). */
    get sessionBytes(): number {
        return this.session;
    }

    /** The best one-second total ever measured, in bytes per second. */
    get record(): number {
        return this.best;
    }

    /** The global rate, one point per second, oldest first. */
    get history(): readonly number[] {
        return this.points;
    }

    /** Takes a freshly loaded download list, received at `now`. */
    observe(items: readonly ThroughputItem[], now: number): void {
        const present = new Set<number>();
        let running = 0;
        let waiting = 0;
        for (const item of items) {
            present.add(item.id);
            if (item.status === 'queued') waiting += 1;
            // Counted before its bytes: a transfer that just started is running.
            if (item.status === 'downloading') running += 1;
            const bytes = validBytes(item.bytesDownloaded);
            if (bytes === null) {
                this.samples.delete(item.id);
                continue;
            }
            const previous = this.seen.get(item.id);
            if (
                previous &&
                (previous.status === 'downloading' ||
                    item.status === 'downloading') &&
                bytes > previous.bytes
            ) {
                this.session += bytes - previous.bytes;
            }
            this.seen.set(item.id, { bytes, status: item.status });
            if (item.status !== 'downloading') {
                this.samples.delete(item.id);
                continue;
            }
            const list = this.samples.get(item.id) ?? [];
            const last = list[list.length - 1];
            if (last && bytes < last.bytes) {
                // Restarted from a lower offset (reconnect, retry): a new run.
                list.length = 0;
            }
            if (list.length === 0 || bytes !== list[list.length - 1].bytes) {
                // Only a change is a measurement: an unchanged count reloaded
                // for another transfer's update says nothing about its time.
                list.push({ at: now, bytes });
            }
            this.prune(list, now);
            this.samples.set(item.id, list);
        }
        for (const id of [...this.seen.keys()]) {
            if (!present.has(id)) this.seen.delete(id);
        }
        for (const id of [...this.samples.keys()]) {
            if (!present.has(id)) this.samples.delete(id);
        }
        this.running = running;
        this.waiting = waiting;
    }

    /** Bytes per second of one transfer at `now`; 0 when not measurable. */
    itemRate(id: number, now: number): number {
        const list = this.samples.get(id);
        if (!list) return 0;
        this.prune(list, now);
        if (list.length < 2) return 0;
        const first = list[0];
        const last = list[list.length - 1];
        const end = now - last.at <= THROUGHPUT_STALE_MS ? last.at : now;
        const span = end - first.at;
        return span > 0 ? ((last.bytes - first.bytes) * 1000) / span : 0;
    }

    /** Sum of the transfers' rates at `now`. */
    globalRate(now: number): number {
        let total = 0;
        for (const id of this.samples.keys()) total += this.itemRate(id, now);
        return total;
    }

    /**
     * Seconds left for one transfer at its current rate; null without a known
     * total or without a rate.
     */
    remainingSeconds(item: ThroughputItem, now: number): number | null {
        const total = validBytes(item.totalBytes);
        const bytes = validBytes(item.bytesDownloaded) ?? 0;
        const rate = this.itemRate(item.id, now);
        if (total === null || total <= 0 || rate <= 0) return null;
        return Math.max(0, Math.ceil((total - bytes) / rate));
    }

    /**
     * One clock tick (every second while busy). Adds a history point; at rest
     * the curve is cleared and starts again with the next transfer. Returns
     * true when the record changed, so the caller saves it once.
     */
    tick(now: number): boolean {
        if (!this.isBusy) {
            this.points.length = 0;
            return false;
        }
        const rate = Math.round(this.globalRate(now));
        this.points.push(rate);
        if (this.points.length > THROUGHPUT_HISTORY_POINTS) this.points.shift();
        if (
            this.points.length > THROUGHPUT_RECORD_WARMUP_POINTS &&
            rate > this.best
        ) {
            this.best = rate;
            return true;
        }
        return false;
    }

    /** Keeps the samples of the window, plus the newest one before it. */
    private prune(list: Sample[], now: number): void {
        const start = now - THROUGHPUT_WINDOW_MS;
        while (list.length > 1 && list[1].at <= start) list.shift();
    }
}
