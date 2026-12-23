import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DEFAULT_APP_LANGUAGE } from '@iptvnator/shared/interfaces';

/*
 * Aurora's interface is French only (Hugo, 17 Nov 2026 at 01:28: « Il faudrait
 * que le français se lance au démarrage, qu'il n'y ait pas de problème, qu'il
 * manque pas des mots »). en.json stays, unseen: read only if fr.json fails to
 * load (app-date-locales.ts), and the language of the E2E expectations. No
 * fallback is read at the launch: a key missing in French would show raw, so
 * the third test below holds it. tools/i18n/check-drift.mjs guards the
 * same keys, but only `pnpm run i18n:validate` runs it; this runs with the
 * app's tests.
 */
// The web tests run as ES modules (no __dirname): from the workspace root, as
// Nx runs them, or from apps/web.
const directory = [
    resolve(process.cwd(), 'apps/web/src/assets/i18n'),
    resolve(process.cwd(), 'src/assets/i18n'),
].find((candidate) => existsSync(join(candidate, 'fr.json')))!;
const read = (language: string) =>
    JSON.parse(readFileSync(join(directory, `${language}.json`), 'utf8'));

/** Every leaf of a translation file, as `A.B.C` → its value. */
function leaves(node: unknown, prefix = ''): Map<string, unknown> {
    const found = new Map<string, unknown>();
    if (node && typeof node === 'object' && !Array.isArray(node)) {
        for (const [key, value] of Object.entries(node)) {
            const path = prefix ? `${prefix}.${key}` : key;
            for (const [leaf, text] of leaves(value, path)) {
                found.set(leaf, text);
            }
        }
    } else {
        found.set(prefix, node);
    }
    return found;
}

describe('French-only interface', () => {
    it('opens in French', () => {
        expect(DEFAULT_APP_LANGUAGE).toBe('fr');
    });

    it('ships the French file and the hidden English fallback only', () => {
        expect(readdirSync(directory).sort()).toEqual(['en.json', 'fr.json']);
    });

    it('misses no word in French: every English key has a French text', () => {
        const english = leaves(read('en'));
        const french = leaves(read('fr'));
        const missing = [...english.keys()].filter(
            (key) =>
                typeof french.get(key) !== 'string' ||
                (french.get(key) as string).trim() === ''
        );
        expect(missing).toEqual([]);
        const extra = [...french.keys()].filter((key) => !english.has(key));
        expect(extra).toEqual([]);
        expect(english.size).toBeGreaterThan(2000);
    });
});
