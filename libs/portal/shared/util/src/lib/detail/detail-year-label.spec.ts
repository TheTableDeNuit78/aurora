import { detailYearLabel } from './detail-year-label';

describe('detailYearLabel', () => {
    it('reads the year out of any provider date shape', () => {
        // Day-first dates are why this is a search, not a fixed slice:
        // the first four characters of '31-03-1999' render '31-0'
        expect(detailYearLabel('31-03-1999')).toBe('1999');
        expect(detailYearLabel('1999-03-31')).toBe('1999');
        expect(detailYearLabel('1976')).toBe('1976');
    });

    it('has no label for a date stating no usable year', () => {
        // '0000-00-00' is the providers' "no date" placeholder
        expect(detailYearLabel('0000-00-00')).toBeNull();
        expect(detailYearLabel('0000')).toBeNull();
        expect(detailYearLabel('unknown')).toBeNull();
        expect(detailYearLabel('')).toBeNull();
        expect(detailYearLabel(undefined)).toBeNull();
        expect(detailYearLabel(null)).toBeNull();
    });
});
