import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * C102 A (Hugo, 21 Nov 2026 at 18:08): the app names a source with the words
 * of its top bar — « playlist » for an M3U source, « compte » for Xtream and
 * Stalker, « source » when a text means any of them. So fr.json never says
 * « liste de lecture », never calls an Xtream or Stalker account a « playlist »
 * or a « liste », and never sends the viewer to « les paramètres de la liste ».
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web — as french-tu.spec.ts finds them.
const candidates = [
    resolve(process.cwd(), 'apps/web/src/assets/i18n'),
    resolve(process.cwd(), 'src/assets/i18n'),
];
const directory =
    candidates.find((candidate) => existsSync(join(candidate, 'fr.json'))) ??
    candidates[0];

const OLD_WORDS: readonly RegExp[] = [
    /(?<!\p{L})listes? de lecture(?!\p{L})/iu,
    /(?<!\p{L})liste\(s\) de lecture(?!\p{L})/iu,
    /(?<!\p{L})playlists? (xtream|stalker)(?!\p{L})/iu,
    /(?<!\p{L})listes? (xtream|stalker|m3u)(?!\p{L})/iu,
    /(?<!\p{L})paramètres de la liste(?!\p{L})/iu,
];

/** Whether a French text names a source with a word C102 A retired. */
function usesOldSourceWord(text: string): boolean {
    return OLD_WORDS.some((pattern) => pattern.test(text));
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

describe('French names a source like the top bar (C102 A)', () => {
    it('knows the retired words, and the words of the bar', () => {
        for (const text of [
            'Ajouter une liste de lecture',
            'Toutes les listes de lecture',
            '28 élément(s) trouvé(s) dans 2 liste(s) de lecture',
            'Ajouter une playlist Xtream Codes',
            'Préférer tes sources EPG pour les playlists Xtream',
            'Listes Xtream',
            'Les listes M3U nécessitent une source EPG',
            'Vérifie les identifiants dans les paramètres de la liste.',
        ]) {
            expect({ text, old: usesOldSourceWord(text) }).toEqual({
                text,
                old: true,
            });
        }
        for (const text of [
            'Ajouter une source',
            'Playlists M3U',
            'Ajouter une playlist M3U',
            'Ajouter un compte Xtream Codes',
            'Paramètres du compte',
            'Liste des chaînes',
            'Rechercher dans cette liste…',
            'Chargement de la playlist média',
        ]) {
            expect({ text, old: usesOldSourceWord(text) }).toEqual({
                text,
                old: false,
            });
        }
    });

    it('never uses a retired word for a source in fr.json', () => {
        const french = texts(
            JSON.parse(readFileSync(join(directory, 'fr.json'), 'utf8'))
        );
        expect(french.size).toBeGreaterThan(2000);
        const old = [...french]
            .filter(([, text]) => usesOldSourceWord(text))
            .map(([key, text]) => `${key}: ${text}`);
        expect(old).toEqual([]);
    });

    // Seen in the exe on 22 Nov 2026: deleting the Xtream account « s » said
    // « « s » supprimée », a feminine left to agree with no word the viewer
    // reads — the viewer deleted a « compte ». The toast names the « source » its
    // « supprimée » agrees with, whatever kind the source is.
    it('names the « source » a removal toast agrees with', () => {
        const french = texts(
            JSON.parse(readFileSync(join(directory, 'fr.json'), 'utf8'))
        );
        for (const key of [
            'WORKSPACE.SOURCES.REMOVED',
            'WORKSPACE.SOURCES.REMOVED_SWITCHED',
        ]) {
            expect({ key, text: french.get(key) }).toEqual({
                key,
                text: expect.stringMatching(
                    /^Source «\u00a0\{\{name\}\}\u00a0» supprimée/
                ),
            });
        }
    });
});
