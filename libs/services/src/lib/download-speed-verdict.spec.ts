import { judgeSpeedTest } from './download-speed-verdict';

/** Bytes for `mbps` megabits per second over one second. */
const bytesFor = (mbps: number) => (mbps * 1_000_000) / 8;

describe('judgeSpeedTest', () => {
    it.each([
        [40, 'excellent'],
        [39.9, 'good'],
        [15, 'good'],
        [14.9, 'fair'],
        [5, 'fair'],
        [4.9, 'poor'],
        [0, 'poor'],
    ])('%s Mb/s is %s', (mbps, verdict) => {
        expect(judgeSpeedTest(bytesFor(mbps), 1, 0).verdict).toBe(verdict);
    });

    it('turns bytes and seconds into megabits per second', () => {
        expect(
            judgeSpeedTest(40 * 1024 * 1024, 4.8, 0).megabitsPerSecond
        ).toBeCloseTo(69.9, 1);
        expect(judgeSpeedTest(1000, 0, 0).megabitsPerSecond).toBe(0);
    });

    it('says the line is limited now only far under the record of real downloads', () => {
        const record = bytesFor(20);
        // fair: under half the record
        expect(judgeSpeedTest(bytesFor(9.9), 1, record).limitedNow).toBe(true);
        expect(judgeSpeedTest(bytesFor(10), 1, record).limitedNow).toBe(false);
        // poor: under 40 % of the record
        expect(judgeSpeedTest(bytesFor(4), 1, bytesFor(10.1)).limitedNow).toBe(
            true
        );
        expect(judgeSpeedTest(bytesFor(4), 1, bytesFor(10)).limitedNow).toBe(
            false
        );
        // good and excellent are never « limited »
        expect(judgeSpeedTest(bytesFor(15), 1, bytesFor(100)).limitedNow).toBe(
            false
        );
        // no record yet: no note
        expect(judgeSpeedTest(bytesFor(1), 1, 0).limitedNow).toBe(false);
    });
});
