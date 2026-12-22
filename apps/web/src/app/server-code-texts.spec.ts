import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * C531 (Hugo, 16 Dec 2026 at 17:58: « 531 fait tes avis » — « Jeton d'accès
 * requis » : « Remplacer par la case du code »). The PC shows an access code
 * (Settings → Server, « Code du téléphone ») and the phone types it in the
 * code field: every text of that field says « code », never IPTVnator's
 * « jeton » / « token », and never names the IPTVNATOR_ACCESS_TOKEN setting
 * of IPTVnator's Docker server. The PC's hint names the phone's field by the
 * very label the phone shows.
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web — as french-tu.spec.ts finds them.
const roots = [process.cwd(), resolve(process.cwd(), '../..')];
const root =
    roots.find((candidate) =>
        existsSync(join(candidate, 'apps/web/src/assets/i18n/fr.json'))
    ) ?? roots[0];

type Texts = Record<string, unknown>;
const read = (language: 'fr' | 'en'): Texts =>
    JSON.parse(
        readFileSync(
            join(root, `apps/web/src/assets/i18n/${language}.json`),
            'utf8'
        )
    );

/** The value at a dotted key, or undefined. */
function at(texts: Texts, dotted: string): unknown {
    let value: unknown = texts;
    for (const part of dotted.split('.')) {
        if (value === null || typeof value !== 'object') return undefined;
        value = (value as Texts)[part];
    }
    return value;
}

/** What the code field and the PC's code show, on the phone and the PC. */
const FIELD_KEYS = [
    'SOURCE_SYNC.TOKEN_PHONE',
    'SOURCE_SYNC.TOKEN_HINT_PHONE',
    'SOURCE_SYNC.SAVED_TOKEN',
    'SOURCE_SYNC.SAVED_INSTANCE_CHANGED',
    'SOURCE_SYNC.LOCKED',
    'SOURCE_SYNC.LOCKED_SCAN_QR',
    'SOURCE_SYNC.STATE_locked',
    'HOSTED_SERVER.PHONE_CODE',
    'HOSTED_SERVER.PHONE_CODE_HINT',
];

describe('the words of the code field (C531)', () => {
    const fr = read('fr');
    const en = read('en');

    it('has each text, in French and in English', () => {
        for (const texts of [fr, en]) {
            const missing = FIELD_KEYS.filter(
                (key) => typeof at(texts, key) !== 'string'
            );
            expect(missing).toEqual([]);
        }
    });

    it('says « code », never a token nor IPTVnator’s setting', () => {
        const words = (texts: Texts, word: RegExp) =>
            FIELD_KEYS.filter((key) => word.test(String(at(texts, key))));
        expect(words(fr, /jeton/i)).toEqual([]);
        expect(words(en, /token/i)).toEqual([]);
        for (const texts of [fr, en]) {
            expect(words(texts, /IPTVNATOR/i)).toEqual([]);
            expect(words(texts, /code/i)).toEqual(FIELD_KEYS);
        }
    });

    it('names the phone’s field, on the PC, by the label the phone shows', () => {
        for (const texts of [fr, en]) {
            expect(at(texts, 'HOSTED_SERVER.PHONE_CODE_HINT')).toContain(
                `→ ${at(texts, 'SOURCE_SYNC.TOKEN_PHONE')}.`
            );
        }
        expect(at(fr, 'SOURCE_SYNC.TOKEN_PHONE')).toBe('Code d’accès');
    });

    it('says the same refusal in the banner’s state and in the field’s message', () => {
        for (const texts of [fr, en]) {
            expect(at(texts, 'SOURCE_SYNC.STATE_locked')).toBe(
                at(texts, 'SOURCE_SYNC.LOCKED')
            );
        }
        expect(at(fr, 'SOURCE_SYNC.LOCKED')).toBe(
            'Ce code n’est pas le bon. Tape le code d’accès affiché sur le PC, dans Réglages → Serveur.'
        );
    });
});

/** Every text of a language, by its dotted key. */
function allTexts(value: unknown, key = ''): Array<[string, string]> {
    if (typeof value === 'string') return [[key, value]];
    if (value === null || typeof value !== 'object') return [];
    const found: Array<[string, string]> = [];
    for (const [part, inner] of Object.entries(value as Texts))
        found.push(...allTexts(inner, key ? `${key}.${part}` : part));
    return found;
}

/*
 * 3R-C531-A-CONNEXION-DIT-DOCKER-F5 (the 5th window, 17 Dec 2026, seen on the
 * captures of C531 (3/n)): Docker is gone from Aurora (cec5f45e9,
 * 3R-DOCKER-RETIRER, C315 a — Hugo, 3 Dec 2026 at 13:57) and a device's
 * server is Aurora open on a PC. Settings → Server, « Connexion de cet
 * appareil », still said IPTVnator's « Connecte-toi à Aurora exécuté avec
 * Docker sur ton serveur domestique ou NAS ».
 */
describe('the server is a PC, never Docker (3R-C531-A-CONNEXION-DIT-DOCKER-F5)', () => {
    const fr = read('fr');
    const en = read('en');

    it('names neither Docker nor a NAS, in any text', () => {
        for (const texts of [fr, en]) {
            const named = allTexts(texts)
                .filter(([, text]) => /docker|\bNAS\b/i.test(text))
                .map(([key]) => key);
            expect(named).toEqual([]);
        }
    });

    it('says, on the server section, Aurora open on a PC', () => {
        expect(at(fr, 'SOURCE_SYNC.DESCRIPTION')).toBe(
            'Connecte-toi à Aurora ouvert sur un PC de ton réseau pour partager les sources entre appareils.'
        );
        expect(at(en, 'SOURCE_SYNC.DESCRIPTION')).toBe(
            'Connect to Aurora open on a PC on your network to share sources between devices.'
        );
    });
});
