import { formatMegabits, formatRemaining } from './throughput-format';

// The validated mock-up Telechargements-B writes « 8,4 Mo/s », « 67 Mb/s »,
// « 1,2 Go sur 3,1 Go » and « reste 3 min 48 ».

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
