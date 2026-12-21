import { PREFERRED_TRACK_LANGUAGES } from '@iptvnator/shared/interfaces';
import { trackLanguageOptions } from './settings-track-languages';

// Idea 36 (C105; Hugo, 22 Nov 2026 at 14:56): the two lists of Settings →
// Playback, named in the app's language.
describe('trackLanguageOptions', () => {
    it('starts with « none », then the 15 languages in the list order', () => {
        const options = trackLanguageOptions('fr', 'Aucune');

        expect(options[0]).toEqual({ code: '', label: 'Aucune' });
        expect(options.slice(1).map((option) => option.code)).toEqual([
            ...PREFERRED_TRACK_LANGUAGES,
        ]);
    });

    it('names each language in French, with a capital letter', () => {
        const labels = trackLanguageOptions('fr', 'Aucune').map(
            (option) => option.label
        );

        expect(labels.slice(0, 5)).toEqual([
            'Aucune',
            'Français',
            'Anglais',
            'Espagnol',
            'Allemand',
        ]);
        expect(labels).toContain('Japonais');
    });

    it('names them in English when the app is in English', () => {
        const labels = trackLanguageOptions('en', 'None').map(
            (option) => option.label
        );

        expect(labels.slice(0, 3)).toEqual(['None', 'French', 'English']);
        expect(labels).toContain('Chinese');
    });

    it('keeps the codes when the language cannot be read', () => {
        const options = trackLanguageOptions('', 'None');

        expect(options[1]).toEqual({ code: 'fr', label: 'Fr' });
    });
});
