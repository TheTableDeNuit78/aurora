import {
    normalizePreferredTrackLanguage,
    PREFERRED_TRACK_LANGUAGES,
} from './preferred-track-language';

// Idea 36 (C105; Hugo, 22 Nov 2026 at 14:56): the preferred audio and
// subtitle languages are picked in a list, and only its codes are kept.

describe('preferred track languages', () => {
    it('offers French and English first, then 13 more, each once', () => {
        expect(PREFERRED_TRACK_LANGUAGES.slice(0, 2)).toEqual(['fr', 'en']);
        expect(PREFERRED_TRACK_LANGUAGES).toHaveLength(15);
        expect(new Set(PREFERRED_TRACK_LANGUAGES).size).toBe(15);
    });

    it('keeps a code of the list, in lower case', () => {
        expect(normalizePreferredTrackLanguage('fr')).toBe('fr');
        expect(normalizePreferredTrackLanguage(' EN ')).toBe('en');
        expect(normalizePreferredTrackLanguage('zh')).toBe('zh');
    });

    it('turns anything else into « none »', () => {
        for (const value of [
            '',
            'fre',
            'fr-FR',
            'French',
            'xx',
            42,
            null,
            undefined,
        ]) {
            expect(normalizePreferredTrackLanguage(value)).toBe('');
        }
    });
});
