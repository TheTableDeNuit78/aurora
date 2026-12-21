import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
    editMenuStrings,
    ENGLISH_EDIT_MENU_STRINGS,
    ENGLISH_NATIVE_STRINGS,
    nativeStrings,
    readEditMenuStrings,
    readNativeStrings,
    resetNativeStringsForTests,
} from './native-strings';

jest.mock('electron', () => ({
    app: {
        isPackaged: false,
        // No web build there: the translations come from the sources.
        getAppPath: jest.fn(() =>
            require('node:path').resolve('missing-build/electron-backend')
        ),
    },
}));

describe('native strings', () => {
    const sources = resolve('apps/web/src/assets/i18n');

    afterEach(() => resetNativeStringsForTests());

    it('reads every dialog text in French, none left in English', () => {
        const french = readNativeStrings(sources, 'fr');
        // A text legitimately the same in French may stay so only when the
        // i18n baseline lists it with this very English text — « Playlists »
        // since C102 A (Hugo, 21 Nov 2026: an M3U is a « playlist »). Any
        // other English text still fails, and so does a changed one.
        const baseline: Record<string, string> =
            JSON.parse(
                readFileSync(
                    resolve('tools/i18n/identical-en-baseline.json'),
                    'utf8'
                )
            ).fr ?? {};
        const exempted: string[] = [];
        for (const name of Object.keys(ENGLISH_NATIVE_STRINGS) as Array<
            keyof typeof ENGLISH_NATIVE_STRINGS
        >) {
            const key = `NATIVE.${name
                .replace(/[A-Z]/g, (letter) => `_${letter}`)
                .toUpperCase()}`;
            if (baseline[key] === ENGLISH_NATIVE_STRINGS[name]) {
                exempted.push(name);
                continue;
            }
            expect([name, french[name]]).not.toEqual([
                name,
                ENGLISH_NATIVE_STRINGS[name],
            ]);
        }
        expect(exempted).toEqual(['playlistFiles']);
        expect(french.allFiles).toBe('Tous les fichiers');
        expect(french.localEpgDetail).toContain('{{path}}');
        expect(french.localEpgDetail).not.toContain('IPTVnator');
    });

    it('keeps en.json equal to the English fallback', () => {
        expect(readNativeStrings(sources, 'en')).toEqual(
            ENGLISH_NATIVE_STRINGS
        );
    });

    it('falls back to English text by text, and when the file is missing', () => {
        const directory = mkdtempSync(join(tmpdir(), 'native-strings-'));
        try {
            writeFileSync(
                join(directory, 'fr.json'),
                JSON.stringify({ NATIVE: { ALLOW: 'Autoriser', CANCEL: ' ' } })
            );
            expect(readNativeStrings(directory, 'fr')).toEqual({
                ...ENGLISH_NATIVE_STRINGS,
                allow: 'Autoriser',
            });
            expect(readNativeStrings(directory, 'de')).toEqual(
                ENGLISH_NATIVE_STRINGS
            );
        } finally {
            rmSync(directory, { recursive: true, force: true });
        }
    });

    it('shows Aurora in French, read once per run', () => {
        const first = nativeStrings();
        expect(first.selectDownloadFolder).toBe(
            'Choisir le dossier des téléchargements'
        );
        expect(nativeStrings()).toBe(first);
    });

    it('names the right-click menu of a text field in French', () => {
        expect(readEditMenuStrings(sources, 'fr')).toEqual({
            cut: 'Couper',
            copy: 'Copier',
            paste: 'Coller',
            selectAll: 'Tout sélectionner',
        });
        expect(readEditMenuStrings(sources, 'en')).toEqual(
            ENGLISH_EDIT_MENU_STRINGS
        );
        expect(readEditMenuStrings('/nowhere', 'fr')).toEqual(
            ENGLISH_EDIT_MENU_STRINGS
        );
        expect(editMenuStrings().cut).toBe('Couper');
        expect(editMenuStrings()).toBe(editMenuStrings());
    });

    it('has one NATIVE key per text, the same in French and English', () => {
        const keys = (language: string) =>
            Object.keys(
                JSON.parse(
                    readFileSync(join(sources, `${language}.json`), 'utf8')
                ).NATIVE
            ).sort();
        expect(keys('fr')).toEqual(keys('en'));
        expect(keys('fr')).toHaveLength(
            Object.keys(ENGLISH_NATIVE_STRINGS).length
        );
    });
});
