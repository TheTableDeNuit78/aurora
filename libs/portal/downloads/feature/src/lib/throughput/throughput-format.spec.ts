import {
    formatByteAmount,
    formatByteAmountLike,
    formatMegabits,
    formatRemaining,
} from './throughput-format';

describe('formatByteAmountLike', () => {
    const GIB = 1024 ** 3;

    it('writes the part received in the unit of the total (« 0,4 Go sur 2,6 Go »)', () => {
        expect(formatByteAmountLike(0.4 * GIB, 'GB', 'fr')).toEqual({
            value: '0,4',
            unit: 'GB',
        });
        expect(formatByteAmountLike(0.1 * GIB, 'GB', 'fr')).toEqual({
            value: '0,1',
            unit: 'GB',
        });
    });

    it('keeps its own unit below a tenth of the total’s (« 12 Mo sur 2,6 Go »)', () => {
        expect(formatByteAmountLike(12 * 1024 ** 2, 'GB', 'fr')).toEqual({
            value: '12',
            unit: 'MB',
        });
        expect(formatByteAmountLike(0.04 * GIB, 'GB', 'fr').unit).toBe('MB');
    });

    it('keeps its own unit when already as large, and nothing as zero', () => {
        expect(formatByteAmountLike(3 * GIB, 'MB', 'fr')).toEqual({
            value: '3',
            unit: 'GB',
        });
        expect(formatByteAmountLike(1.5 * GIB, 'GB', 'fr')).toEqual({
            value: '1,5',
            unit: 'GB',
        });
        expect(formatByteAmountLike(undefined, 'GB', 'fr')).toEqual({
            value: '0',
            unit: 'B',
        });
        expect(formatByteAmountLike(-5, 'GB', 'fr')).toEqual({
            value: '0',
            unit: 'B',
        });
    });
});

// The validated mock-up Telechargements-B writes « 8,4 Mo/s », « 67 Mb/s »,
// « 1,2 Go sur 3,1 Go » and « reste 3 min 48 ».

const MB = 1024 ** 2;

describe('formatByteAmount', () => {
    it('writes a size in its unit with a decimal comma in French', () => {
        expect(formatByteAmount(8.4 * MB, 'fr')).toEqual({
            value: '8,4',
            unit: 'MB',
        });
        expect(formatByteAmount(1.2 * 1024 ** 3, 'fr')).toEqual({
            value: '1,2',
            unit: 'GB',
        });
        expect(formatByteAmount(8.4 * MB, 'en')).toEqual({
            value: '8.4',
            unit: 'MB',
        });
    });

    it('counts 1 KB as 1024 B, like the sizes of the queue', () => {
        expect(formatByteAmount(1000, 'fr')).toEqual({
            value: '1 000',
            unit: 'B',
        });
        expect(formatByteAmount(1024, 'fr')).toEqual({
            value: '1',
            unit: 'KB',
        });
    });

    it('never writes "1024 KB": it moves to the next unit', () => {
        expect(formatByteAmount(1024 * 1023.97, 'fr')).toEqual({
            value: '1',
            unit: 'MB',
        });
    });

    it('stops at the largest unit', () => {
        expect(formatByteAmount(3 * 1024 ** 5, 'en')).toEqual({
            value: '3,072',
            unit: 'TB',
        });
    });

    it('writes nothing measured as zero bytes', () => {
        for (const bytes of [0, -5, Number.NaN, undefined]) {
            expect(formatByteAmount(bytes, 'fr')).toEqual({
                value: '0',
                unit: 'B',
            });
        }
    });

    it('still writes a number for an unknown language tag', () => {
        expect(formatByteAmount(2 * MB, 'not a language!').unit).toBe('MB');
    });
});

describe('formatMegabits', () => {
    it('writes megabits the way internet plans do (1 Mb = 10^6 bits)', () => {
        expect(formatMegabits(8_400_000, 'fr')).toBe('67');
        expect(formatMegabits(525_000, 'fr')).toBe('4,2');
        expect(formatMegabits(0, 'fr')).toBe('0');
        expect(formatMegabits(Number.NaN, 'fr')).toBe('0');
    });
});

describe('formatRemaining', () => {
    it('writes minutes and two-digit seconds ("3 min 48", "3 min 05")', () => {
        expect(formatRemaining(228)).toEqual({
            kind: 'minutes',
            minutes: 3,
            seconds: '48',
        });
        expect(formatRemaining(185)).toEqual({
            kind: 'minutes',
            minutes: 3,
            seconds: '05',
        });
    });

    it('writes hours and minutes from one hour ("1 h 12", "1 h 05")', () => {
        expect(formatRemaining(4_320)).toEqual({
            kind: 'hours',
            hours: 1,
            minutes: '12',
        });
        expect(formatRemaining(3_600)).toEqual({
            kind: 'hours',
            hours: 1,
            minutes: '00',
        });
        expect(formatRemaining(3_900)).toEqual({
            kind: 'hours',
            hours: 1,
            minutes: '05',
        });
    });

    it('writes seconds under a minute, rounded up ("1 s" before the end, never "0 s")', () => {
        expect(formatRemaining(45)).toEqual({ kind: 'seconds', seconds: 45 });
        expect(formatRemaining(0.2)).toEqual({ kind: 'seconds', seconds: 1 });
        expect(formatRemaining(59.5)).toEqual({
            kind: 'minutes',
            minutes: 1,
            seconds: '00',
        });
    });

    it('writes a broken time as zero seconds', () => {
        expect(formatRemaining(-5)).toEqual({ kind: 'seconds', seconds: 0 });
        expect(formatRemaining(Number.NaN)).toEqual({
            kind: 'seconds',
            seconds: 0,
        });
    });
});
