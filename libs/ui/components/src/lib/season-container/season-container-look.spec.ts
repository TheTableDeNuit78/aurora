import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 4.4 (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »): the season
// list's look against the old sheet (notes/ecrans-ancien/fiche-serie.md),
// compiled from the real stylesheet, from the workspace root.
const ROOT = process.cwd();
const SHEET = resolve(
    ROOT,
    'libs/ui/components/src/lib/season-container/season-container.component.scss'
);
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const css = compile(SHEET, {
    loadPaths: [resolve(ROOT, 'node_modules')],
    quietDeps: true,
})
    .css.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ');

/** The declarations of the first rule naming exactly `selector`. */
function rule(selector: string): string {
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (selectors.split(',').some((s) => s.trim() === selector)) {
            return body.trim();
        }
    }
    return '';
}

describe('SeasonContainerComponent — the old sheet’s look', () => {
    // Point 19: a search that finds no episode left the old list simply
    // empty, no sentence on screen (fiche-serie.md:446-448). Ours keeps the
    // sentence for screen readers (`role="status"`), hidden as the old
    // `.srOnly` was (CSS:5580-5590).
    it('writes nothing on screen when a search finds no episode, yet tells screen readers', () => {
        const none = rule('.episode-search__none');
        for (const declaration of [
            'position: absolute',
            'width: 1px',
            'height: 1px',
            'overflow: hidden',
            'clip: rect(0, 0, 0, 0)',
            'white-space: nowrap',
        ]) {
            expect(none).toContain(declaration);
        }
    });

    it('keeps the partial search’s note on screen', () => {
        const partial = rule('.episode-search__partial');
        expect(partial).toContain('font-size: 13px');
        expect(partial).not.toContain('clip');
    });
});
