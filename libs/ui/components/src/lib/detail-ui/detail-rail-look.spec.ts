import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 4.2 f (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »). A sheet's
// rows (« Titres similaires », the cast) scrolled sideways with no bar at all,
// IPTVnator's `scrollbar-width: none`. The old row (`.relatedRow .rowScroll`,
// styles.css:3129-3135) kept a thin one, and never set a `scrollbar-color`
// (styles.css:421): the system's thin bar. `auto` here, so that nothing a
// parent sets (`.app-scrollbar`) colours it. Compiled from the real
// stylesheet, from the workspace root.
const ROOT = process.cwd();
const SHEET = resolve(
    ROOT,
    'libs/ui/components/src/lib/detail-ui/detail-rail.component.scss'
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

/**
 * The sheet without its `@media` blocks, by balanced braces: the rules every
 * screen gets. A phone held upright hides the bar on purpose (the mocks'
 * `.rang`, 3R-TEL-FICHE-FILM-F5) — `detail-rows-phone.spec.ts` reads that block.
 */
function outsideMedia(text: string): string {
    let outside = '';
    let from = 0;
    for (let at = text.indexOf('@media', from); at >= 0;) {
        outside += text.slice(from, at);
        let end = text.indexOf('{', at) + 1;
        for (let depth = 1; end < text.length && depth > 0; end++) {
            if (text[end] === '{') depth++;
            if (text[end] === '}') depth--;
        }
        from = end;
        at = text.indexOf('@media', from);
    }
    return outside + text.slice(from);
}

/** The declarations of the first top-level rule naming exactly `selector`. */
function rule(selector: string): string {
    for (const [, selectors, body] of outsideMedia(css).matchAll(
        /([^{}]+)\{([^{}]*)\}/g
    )) {
        if (selectors.split(',').some((s) => s.trim() === selector)) {
            return body.trim();
        }
    }
    return '';
}

describe('DetailRailComponent — the old row’s thin bar', () => {
    it('keeps a thin bar of the system’s colours under the row', () => {
        const scroller = rule('.rail__scroller');
        expect(scroller).toContain('overflow-x: auto');
        expect(scroller).toContain('scrollbar-width: thin');
        expect(scroller).toContain('scrollbar-color: auto');
        expect(scroller).not.toContain('scrollbar-width: none');
    });

    it('no longer hides the bar for the older engines either', () => {
        expect(rule('.rail__scroller::-webkit-scrollbar')).not.toContain(
            'display: none'
        );
    });
});
