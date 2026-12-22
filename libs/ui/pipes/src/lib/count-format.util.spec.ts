import { formatCount } from './count-format.util';

describe('formatCount', () => {
    it('groups thousands in French with a no-break space, never U+202F', () => {
        expect(formatCount(40000, 'fr')).toBe('40\u00a0000');
        expect(formatCount(106174, 'fr')).toBe('106\u00a0174');
        expect(formatCount(40000, 'fr')).not.toContain('\u202f');
    });

    it('groups thousands in the language shown', () => {
        expect(formatCount(40000, 'en')).toBe('40,000');
        expect(formatCount(40000, 'de')).toBe('40.000');
    });

    it('leaves small counts as they are', () => {
        expect(formatCount(0, 'fr')).toBe('0');
        expect(formatCount(999, 'fr')).toBe('999');
    });

    it('takes the app’s own language codes', () => {
        // « zhtw » alone is refused by Intl (a 4-letter subtag).
        expect(formatCount(40000, 'zhtw')).toBe(
            new Intl.NumberFormat('zh-Hant').format(40000)
        );
        expect(formatCount(40000, undefined)).toBe('40,000');
    });

    it('never throws on a language code Intl refuses', () => {
        expect(formatCount(40000, 'abcd')).toBe('40,000');
    });
});
