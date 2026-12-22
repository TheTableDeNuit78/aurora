import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    REMOTE_CONTROL_TRANSLATIONS,
    resolveRemoteControlLanguage,
} from './remote-control-language';

describe('resolveRemoteControlLanguage', () => {
    it.each([
        [['fr'], 'fr', 'fr'],
        [['fr-FR', 'en'], 'fr', 'fr-FR'],
        [['FR_ca'], 'fr', 'FR-ca'],
        [['en-GB'], 'en', 'en-GB'],
        // Aurora no longer ships German, Portuguese, Chinese…: the next
        // preferred language with a translation wins.
        [['de-DE', 'fr-FR'], 'fr', 'fr-FR'],
        [['pt-BR', 'zh-TW', 'en-US'], 'en', 'en-US'],
    ])(
        'maps %j to the %s translation',
        (languages, translation, documentLanguage) => {
            expect(resolveRemoteControlLanguage(languages)).toEqual({
                translation,
                documentLanguage,
            });
        }
    );

    it('skips languages without a translation', () => {
        expect(resolveRemoteControlLanguage(['sv-SE', 'fr-BE'])).toEqual({
            translation: 'fr',
            documentLanguage: 'fr-BE',
        });
    });

    // Choice C33 A (Hugo, 16 Nov 2026): Aurora opens in French.
    it('falls back to French', () => {
        expect(resolveRemoteControlLanguage(['sv-SE'])).toEqual({
            translation: 'fr',
            documentLanguage: 'fr',
        });
        expect(resolveRemoteControlLanguage([])).toEqual({
            translation: 'fr',
            documentLanguage: 'fr',
        });
        expect(resolveRemoteControlLanguage(['de-DE', 'pt-BR'])).toEqual({
            translation: 'fr',
            documentLanguage: 'fr',
        });
    });

    it('lists exactly the translation files the page loads', () => {
        const directory = resolve(
            __dirname,
            '../../../../../../apps/web/src/assets/i18n'
        );
        const files = readdirSync(directory)
            .filter((file) => file.endsWith('.json'))
            .map((file) => file.replace(/\.json$/, ''))
            .sort();

        expect([...REMOTE_CONTROL_TRANSLATIONS].sort()).toEqual(files);
    });
});
