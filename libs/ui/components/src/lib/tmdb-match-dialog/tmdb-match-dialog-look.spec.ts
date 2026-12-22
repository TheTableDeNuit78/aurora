import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// « Corriger la correspondance TMDB » was still IPTVnator's: 64 px posters, a
// form's round to tick, a large icon over each explanation, and a box that grew
// and shrank with its content. The reference is the old Aurora's « Choisir la
// bonne fiche » (notes/ecrans-ancien/fiche-film.md:24-64). Hugo, 19 Dec 2026 at
// 01:12: every screen of IPTVnator's is removed or made again. Compiled from
// the real stylesheet, from the workspace root.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const css = compile(
    resolve(
        ROOT,
        'libs/ui/components/src/lib/tmdb-match-dialog/tmdb-match-dialog.component.scss'
    ),
    { loadPaths: [resolve(ROOT, 'node_modules')], quietDeps: true }
)
    .css.replace(/@charset[^;]*;/, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ');

/** All the declarations of the top-level rules naming exactly `selector`. */
function rule(selector: string): string {
    const wide = css.slice(0, css.indexOf('@media'));
    return [...wide.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selectors]) =>
            selectors.split(',').some((one) => one.trim() === selector)
        )
        .map(([, , body]) => body.trim())
        .join(' ');
}

describe('TmdbMatchDialogComponent — its look', () => {
    it('keeps the same height whatever the choice and the number of titles', () => {
        expect(rule(':host')).toContain(
            '--match-list: clamp(200px, 100vh - 430px, 380px);'
        );
        const list = rule('.match-results');
        expect(list).toContain('height: var(--match-list);');
        expect(list).not.toContain('max-height');
        expect(list).toContain('overflow-y: auto;');
        // The field (76 px with its name) and the 12 px under it.
        expect(rule('.match-panel')).toBe(
            'min-height: calc(var(--match-list) + 88px);'
        );
    });

    // 3R-BONNE-FICHE-CHOIX-3PX-F4 (20 Dec 2026): the chosen name turns bold,
    // and the two others moved by 3 px.
    it('keeps each choice as wide as its bold name', () => {
        const room = rule('.match-modes button::after');
        expect(room).toContain('content: attr(data-label);');
        expect(room).toContain('visibility: hidden;');
        expect(room).toContain('height: 0;');
        expect(rule('.match-modes button.is-on')).toContain(
            /font-weight: \d+;/.exec(room)?.[0] ?? 'no weight'
        );
        expect(rule('.match-modes button')).toContain(
            'flex-direction: column;'
        );
    });

    it('puts each title in the old frame, its poster 46 px wide', () => {
        const row = rule('.match-result');
        expect(row).toContain('padding: 9px 12px;');
        expect(row).toContain('border: 1px solid var(--app-separator);');
        expect(row).toContain('border-radius: 9px;');
        const poster = rule('.match-poster');
        expect(poster).toContain('width: 46px;');
        expect(poster).toContain('border-radius: 4px;');
    });

    // A Material dialog's body imposes its grey on everything that inherits.
    it('writes the titles in the app’s own white', () => {
        for (const part of ['.match-result', '.match-current strong']) {
            expect(rule(part)).toContain('color: var(--app-on-surface);');
        }
    });

    // The list clips what goes past it: a ring drawn outside a row is cut.
    it('draws the keyboard’s ring inside the row', () => {
        expect(rule('.match-result:focus-visible')).toContain(
            'outline-offset: -2px;'
        );
    });
});
