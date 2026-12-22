import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/*
 * The « Bibliothèque » left the bar for good (C215 a, Hugo, 29 Nov 2026 at
 * 20:48), and its section with it (R3-sections-library). Its text,
 * PORTALS.SIDEBAR.LIBRARY, stayed in en.json and fr.json with nothing to read
 * it (found at the end of series 3, 30 Nov 2026). Hugo, 30 Nov 2026 at 03:57:
 * « si tu peux vraiment supprimer sans erreur, sans autre chose, supprime ».
 * MAIN, RECENTLY_ADDED and FAVORITES had no reader either: they left with
 * every other such text on his word of 18 Dec 2026 at 02:09 (« le code mort,
 * on supprime »), and tools/i18n/check-unused.mjs now refuses any.
 */
// From the workspace root, as Nx runs the tests, or from apps/web.
const roots = [process.cwd(), resolve(process.cwd(), '../..')];
const root =
    roots.find((candidate) =>
        existsSync(join(candidate, 'apps/web/src/assets/i18n/en.json'))
    ) ?? roots[0];

function sources(directory: string, out: string[] = []): string[] {
    for (const name of readdirSync(directory)) {
        if (name === 'node_modules' || name.startsWith('.')) continue;
        const path = join(directory, name);
        if (statSync(path).isDirectory()) sources(path, out);
        else if (/\.(ts|html)$/.test(name) && !/\.spec\.ts$/.test(name)) {
            out.push(path);
        }
    }
    return out;
}

describe('The Bibliothèque leaves no text behind (C215 a)', () => {
    it.each(['en', 'fr'] as const)(
        'has no PORTALS.SIDEBAR.LIBRARY in %s.json',
        (language) => {
            const texts = JSON.parse(
                readFileSync(
                    join(root, `apps/web/src/assets/i18n/${language}.json`),
                    'utf8'
                )
            ) as { PORTALS: { SIDEBAR: Record<string, string> } };
            expect(Object.keys(texts.PORTALS.SIDEBAR)).not.toContain('LIBRARY');
            // The bar's other texts are still there.
            expect(Object.keys(texts.PORTALS.SIDEBAR)).toEqual(
                expect.arrayContaining([
                    'MOVIES',
                    'LIVE_TV',
                    'SERIES',
                    'SEARCH',
                ])
            );
        }
    );

    it('has no reader of PORTALS.SIDEBAR.LIBRARY in the app', () => {
        const readers = [
            ...sources(join(root, 'libs')),
            ...sources(join(root, 'apps/web/src/app')),
        ].filter((path) =>
            readFileSync(path, 'utf8').includes('PORTALS.SIDEBAR.LIBRARY')
        );
        expect(readers).toEqual([]);
    });
});
