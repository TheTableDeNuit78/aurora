import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The list of a sheet's « ⋯ » and « ⬇ Télécharger ▾ » was still IPTVnator's
// (260 px, #1a1a22, radius 10, a lighter shadow, 18 px grey icons). The old
// sheet's list is `.ctxMenu` and `.ctxItem` (styles.css:7166-7204,
// notes/ecrans-ancien/fiche-film.md:98-109, fiche-serie.md:328-332): 200 px at
// least, the raised #15151c, its #24242e line, radius 9, `0 18px 50px
// rgba(0,0,0,.6)`, 4 px inside, rising 6 px in 130 ms; a row 9 px between its
// 15 px icon and its 13 px words, radius 9, its icon the colour of its words,
// greyed to .45. The Aurora roles are the card menu's (C80 B, Hugo, 19 Nov
// 2026 at 16:25: catalog-card-menu.component.ts). Compiled from the real
// stylesheet, from the workspace root (the web-esm runner has no __dirname).
const ROOT = process.cwd();
const SHEET = resolve(
    ROOT,
    'libs/ui/components/src/lib/detail-ui/vod-more-menu.component.scss'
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

/** The declarations of the first top-level rule naming exactly `selector`. */
function rule(selector: string): string {
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (selectors.split(',').some((s) => s.trim() === selector)) {
            return body.trim();
        }
    }
    return '';
}

describe('VodMoreMenuComponent — the old list’s look', () => {
    it('draws the old frame: 200 px at least, #15151c, radius 9, 4 px inside', () => {
        const menu = rule('.more-menu');
        expect(menu).toContain('min-width: 200px;');
        expect(menu).toContain('padding: 4px;');
        expect(menu).toContain(
            'border: 1px solid var(--app-separator, #24242e);'
        );
        expect(menu).toContain('border-radius: 9px;');
        expect(menu).toContain('background: var(--app-content-bg, #15151c);');
        expect(menu).toContain('color: var(--app-heading-color, #eeeef2);');
        expect(menu).toContain('box-shadow: 0 18px 50px rgba(0, 0, 0, 0.6);');
    });

    it('rises 6 px into view in 130 ms, unless Windows asks for less motion', () => {
        expect(rule('.more-menu')).toContain(
            'animation: vod-more-menu-rise 130ms cubic-bezier(0.2, 0.7, 0.3, 1) -16ms;'
        );
        expect(css).toMatch(
            /@keyframes vod-more-menu-rise \{ from \{ opacity: 0; transform: translateY\(6px\); \} to \{ opacity: 1; transform: none; \} \}/
        );
        expect(css).toMatch(
            /@media \(prefers-reduced-motion: reduce\) \{ \.more-menu \{ animation: none; \} \}/
        );
    });

    it('lays a row out like the old one: 9 px apart, 8px 10px, radius 9, 13 px words 19.5 px high', () => {
        const item = rule('.more-menu__item');
        expect(item).toContain('gap: 9px;');
        expect(item).toContain('padding: 8px 10px;');
        expect(item).toContain('border-radius: 9px;');
        expect(item).toContain('font-size: 13px;');
        expect(item).toContain('line-height: 1.5;');
        // The mobile app, 3.31: 48 px under a finger, and there only.
        expect(item).not.toContain('min-height');
        expect(css).toContain(
            '@media (hover: none) and (pointer: coarse) { .more-menu__item { min-height: 48px; } }'
        );
        expect(rule('.more-menu__item:hover:not(:disabled)')).toBe(
            'background: var(--app-card-hover-bg, #24242e); outline: none;'
        );
        expect(rule('.more-menu__item:disabled')).toBe(
            'cursor: default; opacity: 0.45;'
        );
    });

    it('draws a 15 px icon in the colour of its words', () => {
        expect(rule('.more-menu__icon')).toBe(
            'flex: 0 0 auto; width: 15px; height: 15px; font-size: 15px; ' +
                'line-height: 15px; color: currentColor;'
        );
    });
});
