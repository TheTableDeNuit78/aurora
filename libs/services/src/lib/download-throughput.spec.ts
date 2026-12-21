import {
    DownloadThroughputMeter,
    type ThroughputItem,
} from './download-throughput';

// Hugo, 17 Nov 2026 at 03:37: the downloads screen shows "a graph of your
// connection" and "how many MB per second you do".

const MB = 1024 ** 2;
const RATE = 2 * MB;

function item(
    id: number,
    bytesDownloaded: number,
    status: ThroughputItem['status'] = 'downloading',
    totalBytes?: number
): ThroughputItem {
    return { id, status, bytesDownloaded, totalBytes };
}

/** One transfer at `rate`, reported every 500 ms like the main process. */
function feedSteady(
    meter: DownloadThroughputMeter,
    to: number,
    { id = 1, rate = RATE, from = 0, startBytes = 0 } = {}
): void {
    for (let at = from; at <= to; at += 500) {
        meter.observe([item(id, startBytes + (rate * (at - from)) / 1000)], at);
    }
}

describe('DownloadThroughputMeter', () => {
    it('measures a steady transfer at its true rate', () => {
        const meter = new DownloadThroughputMeter();
        feedSteady(meter, 5_000);

        expect(meter.itemRate(1, 5_000)).toBeCloseTo(RATE, 6);
        expect(meter.globalRate(5_000)).toBeCloseTo(RATE, 6);
        expect(meter.activeCount).toBe(1);
    });

    it('keeps one late update from swaying the rate (a window of seconds, not update to update)', () => {
        const meter = new DownloadThroughputMeter();
        feedSteady(meter, 4_000);
        // The update measured at 4 500 ms reaches the window 20 ms late.
        meter.observe([item(1, (RATE * 4_500) / 1000)], 4_520);

        const error = Math.abs(meter.itemRate(1, 4_520) / RATE - 1);
        // From one update to the next, it would be 500 / 520: 3.8 % off.
        expect(error).toBeLessThan(0.01);
    });

    it('takes a count reloaded for another transfer as no measurement', () => {
        const meter = new DownloadThroughputMeter();
        // Transfer 2 reports every 500 ms; transfer 1's reports, 250 ms later,
        // reload the list with transfer 2's count unchanged.
        for (let at = 0; at <= 2_500; at += 500) {
            const second = item(2, (RATE * at) / 1000);
            meter.observe([item(1, at * 1000), second], at);
            meter.observe([item(1, at * 1000 + 1), second], at + 250);
        }

        expect(meter.itemRate(2, 2_760)).toBeCloseTo(RATE, 6);
    });

    it('decays to nothing when the updates stop (a stalled stream)', () => {
        const meter = new DownloadThroughputMeter();
        feedSteady(meter, 3_000);

        expect(meter.itemRate(1, 3_500)).toBeCloseTo(RATE, 6);
        const decaying = meter.itemRate(1, 4_500);
        expect(decaying).toBeLessThan(RATE * 0.6);
        expect(decaying).toBeGreaterThan(0);
        expect(meter.itemRate(1, 6_100)).toBe(0);
    });

    it('starts a new run when the count goes down (reconnect, retry), never a negative rate', () => {
        const meter = new DownloadThroughputMeter();
        feedSteady(meter, 3_000);
        meter.observe([item(1, 1 * MB)], 3_500);

        expect(meter.itemRate(1, 3_500)).toBe(0);
        meter.observe([item(1, 2 * MB)], 4_000);
        expect(meter.itemRate(1, 4_000)).toBeCloseTo(RATE, 6);
    });

    it('leaves paused and queued transfers out of the rate and the count', () => {
        const meter = new DownloadThroughputMeter();
        for (let at = 0; at <= 3_000; at += 500) {
            meter.observe(
                [
                    item(1, (RATE * at) / 1000),
                    item(2, 5 * MB, 'paused'),
                    item(3, 0, 'queued'),
                ],
                at
            );
        }

        expect(meter.activeCount).toBe(1);
        expect(meter.globalRate(3_000)).toBeCloseTo(RATE, 6);

        for (let at = 3_500; at <= 6_000; at += 500) {
            meter.observe(
                [
                    item(1, (RATE * at) / 1000),
                    item(2, 5 * MB + (MB * (at - 3_500)) / 1000),
                ],
                at
            );
        }
        expect(meter.activeCount).toBe(2);
        expect(meter.globalRate(6_000)).toBeCloseTo(RATE + MB, 6);
    });

    it('adds one point a second while busy, keeps three minutes, and clears at rest', () => {
        const meter = new DownloadThroughputMeter();
        feedSteady(meter, 1_000);
        for (let second = 1; second <= 200; second += 1) {
            meter.tick(1_000 + second);
        }
        // Three minutes, one point a second.
        expect(meter.history.length).toBe(180);

        // Only a queued transfer: still busy, the curve goes on at zero.
        meter.observe([item(2, 0, 'queued')], 2_000);
        meter.tick(2_001);
        expect(meter.isBusy).toBe(true);
        expect(meter.history.length).toBe(180);
        expect(meter.history[meter.history.length - 1]).toBe(0);

        meter.observe([], 3_000);
        expect(meter.isBusy).toBe(false);
        expect(meter.tick(3_001)).toBe(false);
        expect(meter.history).toEqual([]);
    });

    it('counts the bytes received while watched, and only those', () => {
        const meter = new DownloadThroughputMeter();
        // Already at 500 MB when first seen (started before): not counted.
        meter.observe(
            [
                item(1, 500 * MB),
                item(2, 100 * MB, 'paused'),
                item(3, 0, 'queued'),
            ],
            0
        );
        expect(meter.sessionBytes).toBe(0);

        meter.observe(
            [
                item(1, 501 * MB),
                item(2, 100 * MB, 'paused'),
                item(3, 0, 'queued'),
            ],
            500
        );
        expect(meter.sessionBytes).toBe(1 * MB);

        // The last chunk of a finished transfer counts; a queued one starts.
        meter.observe(
            [
                item(1, 502 * MB, 'completed'),
                item(2, 100 * MB, 'paused'),
                item(3, 1 * MB),
            ],
            1_000
        );
        expect(meter.sessionBytes).toBe(3 * MB);

        // A retry from zero is no negative count.
        meter.observe([item(3, 0)], 1_500);
        expect(meter.sessionBytes).toBe(3 * MB);
    });

    it('counts a transfer without a known count as running, and skips a broken count', () => {
        const meter = new DownloadThroughputMeter();
        meter.observe([{ id: 1, status: 'downloading' }, item(2, 5 * MB)], 0);
        expect(meter.activeCount).toBe(2);
        expect(meter.isBusy).toBe(true);

        meter.observe([{ id: 1, status: 'downloading' }, item(2, -1)], 500);
        meter.observe(
            [{ id: 1, status: 'downloading' }, item(2, Number.NaN)],
            750
        );
        meter.observe(
            [{ id: 1, status: 'downloading' }, item(2, 6 * MB)],
            1_000
        );

        expect(meter.sessionBytes).toBe(1 * MB);
        expect(meter.itemRate(2, 1_000)).toBe(0);
        expect(meter.itemRate(1, 1_000)).toBe(0);
    });

    it('forgets the transfers that left the list', () => {
        const meter = new DownloadThroughputMeter();
        meter.observe([item(1, 10 * MB)], 0);
        meter.observe([], 500);
        meter.observe([item(1, 12 * MB)], 1_000);

        expect(meter.sessionBytes).toBe(0);
        expect(meter.itemRate(1, 1_000)).toBe(0);
    });

    it('sets the record after the warm-up, and says so once per change', () => {
        const meter = new DownloadThroughputMeter();
        const changes: boolean[] = [];
        for (let second = 1; second <= 5; second += 1) {
            feedSteady(meter, second * 1_000, {
                from: (second - 1) * 1_000,
                startBytes: RATE * (second - 1),
            });
            changes.push(meter.tick(second * 1_000));
        }

        expect(changes).toEqual([false, false, false, true, false]);
        expect(meter.record).toBe(Math.round(RATE));
    });

    it('starts from the saved record, and ignores a broken one', () => {
        const kept = new DownloadThroughputMeter(10 * MB);
        for (let second = 1; second <= 5; second += 1) {
            feedSteady(kept, second * 1_000, {
                from: (second - 1) * 1_000,
                startBytes: RATE * (second - 1),
            });
            expect(kept.tick(second * 1_000)).toBe(false);
        }
        expect(kept.record).toBe(10 * MB);

        expect(new DownloadThroughputMeter(Number.NaN).record).toBe(0);
        expect(new DownloadThroughputMeter(-1).record).toBe(0);
    });

    it('gives the time left at the current rate, and nothing without a total or a rate', () => {
        const meter = new DownloadThroughputMeter();
        feedSteady(meter, 3_000);
        const running = item(1, 6 * MB, 'downloading', 10 * MB);

        expect(meter.remainingSeconds(running, 3_000)).toBe(2);
        // A last byte still to come is a second left, never "0 s".
        expect(
            meter.remainingSeconds(
                item(1, 10 * MB - 1, 'downloading', 10 * MB),
                3_000
            )
        ).toBe(1);
        expect(
            meter.remainingSeconds(item(1, 6 * MB, 'downloading'), 3_000)
        ).toBeNull();
        expect(
            meter.remainingSeconds(item(9, 0, 'queued', 10 * MB), 3_000)
        ).toBeNull();
    });
});
