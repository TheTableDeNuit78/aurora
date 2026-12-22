import { formatByteAmount, formatByteAmountLike } from './byte-amount';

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
