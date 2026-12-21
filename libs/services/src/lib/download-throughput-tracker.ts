import { computed, signal } from '@angular/core';
import {
    DownloadThroughputMeter,
    THROUGHPUT_HISTORY_POINTS,
    type ThroughputItem,
} from './download-throughput';

/** The time source and the one-second clock, replaceable in tests. */
export interface ThroughputClock {
    now(): number;
    every(milliseconds: number, run: () => void): () => void;
}

/** Where the record lives between launches (shared by every profile). */
export interface ThroughputRecordStore {
    load(): number;
    save(bytesPerSecond: number): void;
}

export interface DownloadThroughputSnapshot {
    /** Bytes per second of all running transfers. */
    readonly rate: number;
    /** A transfer runs or waits in the queue. */
    readonly busy: boolean;
    readonly activeCount: number;
    /** One point a second, the last three minutes, oldest first. */
    readonly history: readonly number[];
    /** How many points the curve holds when full. */
    readonly capacity: number;
    readonly sessionBytes: number;
    readonly record: number;
}

export interface DownloadThroughputLine {
    readonly rate: number;
    readonly remainingSeconds: number | null;
}

const RECORD_KEY = 'aurora-downloads-record';

export const browserThroughputClock: ThroughputClock = {
    now: () => Date.now(),
    every: (milliseconds, run) => {
        const handle = setInterval(run, milliseconds);
        return () => clearInterval(handle);
    },
};

/** The record in the renderer's storage; unreadable storage is no record. */
export const localThroughputRecordStore: ThroughputRecordStore = {
    load: () => {
        try {
            return Number(globalThis.localStorage?.getItem(RECORD_KEY)) || 0;
        } catch {
            return 0;
        }
    },
    save: (bytesPerSecond) => {
        try {
            globalThis.localStorage?.setItem(
                RECORD_KEY,
                String(Math.round(bytesPerSecond))
            );
        } catch {
            // Storage refused: the record lives until the app closes.
        }
    },
};

/**
 * Feeds the meter with each download list and ticks it once a second, only
 * while a transfer runs or waits (no clock at rest: Hugo, 17 Nov 2026 at
 * 03:32, « faudrait pas rajouter de la lenteur »). The screen reads signals.
 */
export class DownloadThroughputTracker {
    private readonly meter: DownloadThroughputMeter;
    private readonly version = signal(0);
    private stopClock: (() => void) | null = null;

    readonly snapshot = computed<DownloadThroughputSnapshot>(() => {
        this.version();
        return {
            rate: this.meter.globalRate(this.clock.now()),
            busy: this.meter.isBusy,
            activeCount: this.meter.activeCount,
            history: [...this.meter.history],
            capacity: THROUGHPUT_HISTORY_POINTS,
            sessionBytes: this.meter.sessionBytes,
            record: this.meter.record,
        };
    });

    constructor(
        private readonly clock: ThroughputClock = browserThroughputClock,
        private readonly records: ThroughputRecordStore = localThroughputRecordStore
    ) {
        this.meter = new DownloadThroughputMeter(records.load());
    }

    /** Takes a freshly loaded download list. */
    observe(items: readonly ThroughputItem[]): void {
        const now = this.clock.now();
        this.meter.observe(items, now);
        if (this.meter.isBusy) {
            this.stopClock ??= this.clock.every(1_000, () => this.tick());
        } else {
            this.stop();
            // At rest the curve is cleared; it starts again with a transfer.
            this.meter.tick(now);
        }
        this.version.update((value) => value + 1);
    }

    /** Rate and time left of one transfer, refreshed with the snapshot. */
    line(item: ThroughputItem): DownloadThroughputLine {
        this.version();
        const now = this.clock.now();
        return {
            rate: this.meter.itemRate(item.id, now),
            remainingSeconds: this.meter.remainingSeconds(item, now),
        };
    }

    /** Stops the clock (service destroyed). */
    stop(): void {
        this.stopClock?.();
        this.stopClock = null;
    }

    private tick(): void {
        if (this.meter.tick(this.clock.now())) {
            this.records.save(this.meter.record);
        }
        this.version.update((value) => value + 1);
    }
}
