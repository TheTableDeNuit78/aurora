import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * The welcome screen with no account (3B-BIENVENUE-MAQUETTE, C343 1b + 2a):
 * its texts come from fr.json and en.json. Its padlock and its title are the
 * mock-up's words (C270), word for word; every key the screen reads exists in
 * both languages (a missing one would show its raw name), and no key sits
 * there that nothing reads.
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web — as french-tu.spec.ts finds them.
const roots = [process.cwd(), resolve(process.cwd(), '../..')];
const root =
    roots.find((candidate) =>
        existsSync(join(candidate, 'apps/web/src/assets/i18n/fr.json'))
    ) ?? roots[0];
const i18n = join(root, 'apps/web/src/assets/i18n');
const screen = join(
    root,
    'libs/playlist/shared/ui/src/lib/recent-playlists/welcome-account'
);

type Texts = Record<string, unknown>;
const read = (language: 'fr' | 'en'): Texts =>
    JSON.parse(readFileSync(join(i18n, `${language}.json`), 'utf8'));
const source = (file: string) => readFileSync(join(screen, file), 'utf8');

/** The value at a dotted key, or undefined. */
function at(texts: Texts, dotted: string): unknown {
    let value: unknown = texts;
    for (const part of dotted.split('.')) {
        if (value === null || typeof value !== 'object') return undefined;
        value = (value as Texts)[part];
    }
    return value;
}

/** Every WELCOME.ACCOUNT key the screen reads, by its full name. */
function keysRead(): string[] {
    const keys = new Set<string>();
    const html = source('welcome-account.component.html');
    const component = source('welcome-account.component.ts');
    for (const text of [html, component]) {
        for (const match of text.matchAll(
            /'(WELCOME\.ACCOUNT\.[A-Z0-9_]+)'/g
        )) {
            keys.add(match[1]);
        }
    }
    // The logic names its keys bare, behind `K = 'WELCOME.ACCOUNT.'`: every
    // quoted upper-case name in it is one of them.
    const logic = source('welcome-account.logic.ts');
    expect(logic).toContain("const K = 'WELCOME.ACCOUNT.';");
    for (const match of logic.matchAll(/'([A-Z][A-Z0-9_]+)'/g)) {
        keys.add(`WELCOME.ACCOUNT.${match[1]}`);
    }
    return [...keys].sort();
}

describe('the welcome screen texts (3B-BIENVENUE-MAQUETTE)', () => {
    const fr = read('fr');
    const en = read('en');

    it('says the padlock and the title word for word, in French', () => {
        expect(at(fr, 'WELCOME.ACCOUNT.LOCK')).toBe(
            "Serveur, identifiant et mot de passe ne vont qu'à ton fournisseur\u00a0; ta sauvegarde Firebase les chiffre."
        );
        expect(at(fr, 'WELCOME.ACCOUNT.TITLE')).toBe('Ajoute ton abonnement.');
    });

    // C360 c (Hugo, 5 Dec 2026 at 02:48: « C360C »): the French box says what
    // the filter really does — it hides what carries another language and
    // keeps what carries no label (content-language.util.ts) — under the very
    // name of the setting, with the real way back (Settings ▸ General). It used
    // to promise « en VF », which nothing guarantees.
    it('says what the French box really does, under the setting name (C360 c)', () => {
        expect(at(fr, 'WELCOME.ACCOUNT.FRENCH_ONLY')).toBe(
            "N'afficher que le français"
        );
        expect(at(fr, 'WELCOME.ACCOUNT.FRENCH_ONLY_HINT')).toBe(
            "— cache ce qui porte une autre langue («\u00a0EN -\u00a0», «\u00a0AR -\u00a0»). Ce qui n'a pas d'étiquette reste. Tu peux le défaire dans Réglages ▸ Général."
        );
        expect(at(en, 'WELCOME.ACCOUNT.FRENCH_ONLY_HINT')).toBe(
            '— hides what carries another language (“EN - ”, “AR - ”). Anything without a label stays. You can undo it in Settings ▸ General.'
        );
        for (const texts of [fr, en]) {
            // The same name as in Settings, never a second one…
            expect(at(texts, 'WELCOME.ACCOUNT.FRENCH_ONLY')).toBe(
                at(texts, 'SETTINGS.SHOW_FRENCH_CONTENT_ONLY')
            );
            // …and the way back names the page the setting is on.
            expect(at(texts, 'WELCOME.ACCOUNT.FRENCH_ONLY_HINT')).toContain(
                at(texts, 'SETTINGS.GENERAL') as string
            );
        }
        // No promise of a French version: nothing guarantees it.
        expect(at(fr, 'WELCOME.ACCOUNT.FRENCH_ONLY_HINT')).not.toMatch(
            /\bVF\b/
        );
    });

    it('has every key the screen reads, in French and in English', () => {
        const keys = keysRead();
        // the template, the component and the logic together: 64 keys
        expect(keys.length).toBe(64);
        const missing = (texts: Texts) =>
            keys.filter((key) => typeof at(texts, key) !== 'string');
        expect(missing(fr)).toEqual([]);
        expect(missing(en)).toEqual([]);
    });

    it('keeps no WELCOME.ACCOUNT key that nothing reads', () => {
        const read = new Set(keysRead());
        for (const texts of [fr, en]) {
            const block = at(texts, 'WELCOME.ACCOUNT') as Texts;
            const unused = Object.keys(block)
                .map((name) => `WELCOME.ACCOUNT.${name}`)
                .filter((key) => !read.has(key));
            expect(unused).toEqual([]);
        }
    });

    it('keeps the shared keys it borrows: the eye and the M3U refusals', () => {
        for (const texts of [fr, en]) {
            for (const key of [
                'HOME.SHOW_PASSWORD',
                'HOME.URL_UPLOAD.ERROR_401',
                'HOME.URL_UPLOAD.ERROR_403',
                'HOME.URL_UPLOAD.ERROR_404',
                'HOME.URL_UPLOAD.ERROR_413',
            ]) {
                expect(typeof at(texts, key)).toBe('string');
            }
        }
    });
});
