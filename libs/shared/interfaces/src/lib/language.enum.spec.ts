import {
    DEFAULT_APP_LANGUAGE,
    Language,
    normalizeAppLanguage,
} from './language.enum';

describe('normalizeAppLanguage', () => {
    it.each([
        ['fr', Language.FRENCH],
        [' FR ', Language.FRENCH],
        ['en', Language.ENGLISH],
        [' EN ', Language.ENGLISH],
        ['unsupported', Language.FRENCH],
        [undefined, Language.FRENCH],
        [null, Language.FRENCH],
        ['', Language.FRENCH],
    ])('normalizes saved language %p', (input, expected) => {
        expect(normalizeAppLanguage(input)).toBe(expected);
        expect(normalizeAppLanguage(expected)).toBe(expected);
    });

    it('keeps only French and English for the interface', () => {
        expect(Object.values(Language).sort()).toEqual(['en', 'fr']);
    });

    // Choice C33 A (Hugo, 16 Nov 2026): Aurora opens in French.
    it('opens in French by default', () => {
        expect(DEFAULT_APP_LANGUAGE).toBe(Language.FRENCH);
    });

    // Aurora no longer ships these: a setting saved by an older version
    // opens in French instead of asking for a missing translation file.
    it.each(['de', 'pt', 'pt-BR', 'pt_pt', 'zhtw', 'ary', 'by'])(
        'falls back to French for the retired language %p',
        (code) => {
            expect(normalizeAppLanguage(code)).toBe(Language.FRENCH);
        }
    );
});
