import { languageDisplayNames } from './language-display-names';

describe('languageDisplayNames', () => {
    it('names a language in French, then in English', () => {
        expect(languageDisplayNames('fr')?.('en')).toBe('anglais');
        expect(languageDisplayNames('fr')?.('pt-BR')).toBe(
            'portugais brésilien'
        );
        expect(languageDisplayNames('en')?.('fr')).toBe('French');
    });

    it('names nothing it cannot: an unknown or malformed code', () => {
        const name = languageDisplayNames('fr');

        expect(name?.('xx')).toBeUndefined();
        expect(name?.('12')).toBeUndefined();
        expect(name?.('')).toBeUndefined();
    });

    it('gives no namer for a locale that is not one', () => {
        expect(languageDisplayNames('')).toBeNull();
        expect(languageDisplayNames('not a locale')).toBeNull();
    });
});
