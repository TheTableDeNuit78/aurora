import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * The app says « tu », never « vous » (Hugo, 20 Nov 2026 at 14:08: « je veux
 * "TU" pas "VOUS" »): no French text speaks to the viewer with « vous »,
 * « votre », « vos », « vôtre », nor an imperative in -ez (« Vérifiez »,
 * « Veuillez réessayer »). New texts too, even when a mock-up says « vous ».
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web — as french-only.spec.ts finds them.
// Neither found: the first, whose missing fr.json then fails the test.
const candidates = [
    resolve(process.cwd(), 'apps/web/src/assets/i18n'),
    resolve(process.cwd(), 'src/assets/i18n'),
];
const directory =
    candidates.find((candidate) => existsSync(join(candidate, 'fr.json'))) ??
    candidates[0];

/** Words in -ez that are not a « vous » imperative. */
const NOT_IMPERATIVES = new Set(['assez', 'chez', 'nez', 'rez']);

/** Whether a French text speaks to the viewer with « vous ». */
function saysVous(text: string): boolean {
    if (/(?<!\p{L})(vous|votre|vos|vôtres?)(?!\p{L})/iu.test(text)) {
        return true;
    }
    for (const match of text.matchAll(/(?<!\p{L})(\p{L}{2,}ez)(?!\p{L})/gu)) {
        if (!NOT_IMPERATIVES.has(match[1].toLowerCase())) {
            return true;
        }
    }
    return false;
}

/** Every text of a translation file, as `A.B.C` → its value. */
function texts(node: unknown, prefix = '', found = new Map<string, string>()) {
    if (node && typeof node === 'object') {
        for (const [key, value] of Object.entries(node)) {
            texts(value, prefix ? `${prefix}.${key}` : key, found);
        }
    } else if (typeof node === 'string') {
        found.set(prefix, node);
    }
    return found;
}

describe('French says « tu »', () => {
    it('knows « vous » in each of its forms, and « tu » from it', () => {
        for (const text of [
            'Vérifiez votre connexion',
            'Êtes-vous sûr ?',
            'Vos favoris restent.',
            'Ton compte apporte déjà les vôtres',
            'Veuillez réessayer.',
            'Réessayez.',
            'VOUS AVEZ',
        ]) {
            expect({ text, vous: saysVous(text) }).toEqual({
                text,
                vous: true,
            });
        }
        for (const text of [
            'Vérifie ta connexion',
            'Es-tu sûr ?',
            'Tes favoris restent.',
            'Ton compte apporte déjà les tiennes',
            'Réessaie.',
            'Rien chez toi, assez de place',
            'Vosges',
            'souvent',
        ]) {
            expect({ text, vous: saysVous(text) }).toEqual({
                text,
                vous: false,
            });
        }
    });

    it('never says « vous » in fr.json', () => {
        const french = texts(
            JSON.parse(readFileSync(join(directory, 'fr.json'), 'utf8'))
        );
        expect(french.size).toBeGreaterThan(2000);
        // The phone app's own, over them (`phone-words.ts`).
        const phone = join(directory, '../phone-words/fr.json');
        texts(JSON.parse(readFileSync(phone, 'utf8')), 'phone-words', french);
        const vous = [...french]
            .filter(([, text]) => saysVous(text))
            .map(([key, text]) => `${key}: ${text}`);
        expect(vous).toEqual([]);
    });
});
