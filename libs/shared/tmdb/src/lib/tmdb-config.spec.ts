import { Language } from '@iptvnator/shared/interfaces';
import { tmdbSearchLanguageForTitle, toTmdbLanguage } from './tmdb-config';

describe('toTmdbLanguage', () => {
    it('maps app languages to TMDB codes', () => {
        expect(toTmdbLanguage(Language.FRENCH)).toBe('fr-FR');
        expect(toTmdbLanguage(Language.ENGLISH)).toBe('en-US');
    });

    // The metadata language is a content language: Aurora's interface keeps
    // French and English only, the TV app still offers these
    // (libs/tv/util/src/settings-draft.ts `metadataLanguages`).
    it.each([
        ['en', 'en-US'],
        ['ru', 'ru-RU'],
        ['de', 'de-DE'],
        ['uk', 'uk-UA'],
        ['fr', 'fr-FR'],
        ['es', 'es-ES'],
        ['it', 'it-IT'],
    ])('keeps the content language %s as %s', (input, expected) => {
        expect(toTmdbLanguage(input)).toBe(expected);
    });

    it('keeps the codes older versions saved', () => {
        expect(toTmdbLanguage('zhtw')).toBe('zh-TW');
        expect(toTmdbLanguage('by')).toBe('be-BY');
        expect(toTmdbLanguage(' ARY ')).toBe('ar-MA');
    });

    it.each([
        ['pt', 'pt-BR'],
        ['pt-BR', 'pt-BR'],
        ['PT_br', 'pt-BR'],
        ['pt-PT', 'pt-PT'],
    ])('maps Portuguese %s to %s', (input, expected) => {
        expect(toTmdbLanguage(input)).toBe(expected);
    });

    it('falls back to en-US for unknown values', () => {
        expect(toTmdbLanguage(undefined)).toBe('en-US');
        expect(toTmdbLanguage('xx')).toBe('en-US');
    });
});

describe('tmdbSearchLanguageForTitle', () => {
    it('keeps Ukrainian for Cyrillic and Latin titles', () => {
        expect(tmdbSearchLanguageForTitle('Тіні забутих предків', 'uk')).toBe(
            'uk-UA'
        );
        expect(tmdbSearchLanguageForTitle('The Matrix', 'uk')).toBe('uk-UA');
    });

    it('uses the app language for Latin titles', () => {
        expect(tmdbSearchLanguageForTitle('The Matrix', 'de')).toBe('de-DE');
        expect(tmdbSearchLanguageForTitle('The Matrix', Language.FRENCH)).toBe(
            'fr-FR'
        );
    });

    it('switches to ru-RU for Cyrillic titles when the app language is not Cyrillic-based', () => {
        expect(
            tmdbSearchLanguageForTitle('Ирония судьбы', Language.ENGLISH)
        ).toBe('ru-RU');
        expect(
            tmdbSearchLanguageForTitle('Ирония судьбы', Language.FRENCH)
        ).toBe('ru-RU');
        expect(tmdbSearchLanguageForTitle('Ирония судьбы', 'de')).toBe('ru-RU');
    });

    it('keeps Cyrillic-based app languages for Cyrillic titles', () => {
        expect(tmdbSearchLanguageForTitle('Ирония судьбы', 'ru')).toBe('ru-RU');
        expect(tmdbSearchLanguageForTitle('Ірония лёсу', 'by')).toBe('be-BY');
    });
});
