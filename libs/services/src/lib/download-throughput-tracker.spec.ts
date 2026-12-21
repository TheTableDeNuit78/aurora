import { computed } from '@angular/core';
import {
    DownloadThroughputTracker,
    localThroughputRecordStore,
    type ThroughputClock,
    type ThroughputRecordStore,
} from './download-throughput-tracker';
import type { ThroughputItem } from './download-throughput';

// Hugo, 17 Nov 2026 at 03:37 (the rate and its curve) and at 03:32
// (« faudrait pas rajouter de la lenteur »: no clock at rest).

const MB = 1024 ** 2;

class FakeClock implements ThroughputClock {
    time = 0;
    runs: (() => void)[] = [];
    started = 0;
    stopped = 0;

    now(): number {
        return this.time;
    }

    every(milliseconds: number, run: () => void): () => void {
        expect(milliseconds).toBe(1_000);
        this.started += 1;
        this.runs.push(run);
        return () => {
            this.stopped += 1;
            this.runs = this.runs.filter((candidate) => candidate !== run);
        };
    }

    /** Moves the time on and fires the running clocks once. */
    second(): void {
        this.time += 1_000;
        for (const run of [...this.runs]) run();
    }
}

class MemoryRecords implements ThroughputRecordStore {
    saved: number[] = [];

    constructor(private readonly initial = 0) {}

    load(): number {
        return this.initial;
    }

    save(bytesPerSecond: number): void {
        this.saved.push(bytesPerSecond);
    }
}

function downloading(bytes: number, total?: number): ThroughputItem {
    return {
        id: 1,
        status: 'downloading',
        bytesDownloaded: bytes,
        totalBytes: total,
    };
}

describe('DownloadThroughputTracker', () => {
    it('starts no clock at rest, one while busy, and stops it when all is done', () => {
        const clock = new FakeClock();
        const tracker = new DownloadThroughputTracker(
            clock,
            new MemoryRecords()
        );

        tracker.observe([
            { id: 2, status: 'completed', bytesDownloaded: 5 * MB },
        ]);
        expect(clock.started).toBe(0);
        expect(tracker.snapshot().activeCount).toBe(0);
        expect(tracker.snapshot().busy).toBe(false);

        // Waiting in the queue is busy at once, before the first second.
        tracker.observe([{ id: 3, status: 'queued' }]);
        expect(tracker.snapshot().busy).toBe(true);
        expect(clock.started).toBe(1);
        tracker.observe([]);
        expect(tracker.snapshot().busy).toBe(false);
        clock.started = 0;
        clock.stopped = 0;

        tracker.observe([downloading(0)]);
        expect(tracker.snapshot().activeCount).toBe(1);
        tracker.observe([downloading(MB)]);
        expect(clock.started).toBe(1);
        expect(clock.runs.length).toBe(1);
        clock.second();
        expect(tracker.snapshot().history.length).toBe(1);

        tracker.observe([
            { id: 1, status: 'completed', bytesDownloaded: 2 * MB },
        ]);
        expect(clock.stopped).toBe(1);
        expect(clock.runs.length).toBe(0);
        expect(tracker.snapshot().history).toEqual([]);
    });

    it('updates the snapshot each second and with each list', () => {
        const clock = new FakeClock();
        const tracker = new DownloadThroughputTracker(
            clock,
            new MemoryRecords()
        );

        tracker.observe([downloading(0)]);
        expect(tracker.snapshot().rate).toBe(0);
        for (let second = 1; second <= 3; second += 1) {
            clock.time = second * 1_000 - 1;
            tracker.observe([downloading(2 * MB * second)]);
            const points = tracker.snapshot().history.length;
            clock.second();
            expect(tracker.snapshot().history.length).toBe(points + 1);
        }

        const snapshot = tracker.snapshot();
        expect(snapshot.history.length).toBe(3);
        expect(snapshot.capacity).toBe(180);
        expect(snapshot.activeCount).toBe(1);
        expect(snapshot.sessionBytes).toBe(6 * MB);
        expect(Math.abs(snapshot.rate / (2 * MB) - 1)).toBeLessThan(0.01);
    });

    it('saves the record once each time it is beaten', () => {
        const clock = new FakeClock();
        const records = new MemoryRecords(MB);
        const tracker = new DownloadThroughputTracker(clock, records);

        tracker.observe([downloading(0)]);
        for (let second = 1; second <= 6; second += 1) {
            tracker.observe([downloading(2 * MB * second)]);
            clock.second();
        }

        expect(records.saved.length).toBe(1);
        expect(records.saved[0]).toBe(tracker.snapshot().record);
        expect(tracker.snapshot().record).toBeGreaterThan(MB);
    });

    it('gives one transfer its rate and time left', () => {
        const clock = new FakeClock();
        const tracker = new DownloadThroughputTracker(
            clock,
            new MemoryRecords()
        );

        for (let second = 0; second <= 2; second += 1) {
            clock.time = second * 1_000;
            tracker.observe([downloading(MB * second, 10 * MB)]);
        }

        const line = tracker.line(downloading(2 * MB, 10 * MB));
        expect(line.rate).toBe(MB);
        expect(line.remainingSeconds).toBe(8);
    });

    it('refreshes a line read by the screen with each list', () => {
        const clock = new FakeClock();
        const tracker = new DownloadThroughputTracker(
            clock,
            new MemoryRecords()
        );
        const shown = computed(() => tracker.line(downloading(0)).rate);

        tracker.observe([downloading(0)]);
        expect(shown()).toBe(0);
        clock.time = 1_000;
        tracker.observe([downloading(MB)]);

        expect(shown()).toBe(MB);
    });

    it('stops its clock on demand (service destroyed)', () => {
        const clock = new FakeClock();
        const tracker = new DownloadThroughputTracker(
            clock,
            new MemoryRecords()
        );
        tracker.observe([downloading(0)]);

        tracker.stop();
        tracker.stop();

        expect(clock.stopped).toBe(1);
        expect(clock.runs.length).toBe(0);
    });
});

describe('localThroughputRecordStore', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it('keeps the record between launches', () => {
        localThroughputRecordStore.save(1234.6);

        expect(localStorage.getItem('aurora-downloads-record')).toBe('1235');
        expect(localThroughputRecordStore.load()).toBe(1235);
    });

    it('reads a missing or broken record as none', () => {
        expect(localThroughputRecordStore.load()).toBe(0);
        localStorage.setItem('aurora-downloads-record', 'abc');
        expect(localThroughputRecordStore.load()).toBe(0);
    });

    it('survives a storage that refuses to read or write', () => {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('denied');
        });

        expect(localThroughputRecordStore.load()).toBe(0);
        expect(() => localThroughputRecordStore.save(10)).not.toThrow();
    });
});
