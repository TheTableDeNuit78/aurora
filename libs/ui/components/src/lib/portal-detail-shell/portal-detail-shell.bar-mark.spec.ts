import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 3R-FICHE-DEFILE (Hugo, 1 Dec 2026 at 03:31: « tu vois la séparation entre la
// fiche, la zone retour et tout en haut »; seen at 04:50 on Allen's sheet
// scrolled by 330px: the summary ran under the still transparent bar). The
// bar drops its background only while the top of the sheet's text is below
// it: a one-pixel mark at the top of the hero's clear zone, which the sheet
// watches instead of its whole hero. Compiled from the real stylesheet, from
// the workspace root (the web-esm runner has no `__dirname`), as
// `portal-detail-shell-page-scrollbar.spec.ts` does.
const ROOT = process.cwd();
const SHEET = resolve(
    ROOT,
    'libs/ui/components/src/lib/portal-detail-shell/portal-detail-shell.component.scss'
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
}).css.replace(/\/\*[\s\S]*?\*\//g, '');

const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
    ([, selectors, body]) => ({
        selectors: selectors.split(',').map((s) => s.trim()),
        body: body.replace(/\s+/g, ' ').trim(),
    })
);

/** Every declaration of the rules that name exactly this selector. */
function declarations(selector: string): string {
    return rules
        .filter((rule) => rule.selectors.includes(selector))
        .map((rule) => rule.body)
        .join(' ');
}

describe('PortalDetailShellComponent — the bar mark (3R-FICHE-DEFILE)', () => {
    it('sits one pixel at the top of the clear zone, where the title and the summary start', () => {
        const mark = declarations('.shell__bar-mark');
        expect(mark).toContain('position: absolute;');
        // The bar and the Back pill the hero's text clears (content-hero:
        // `padding: calc(20px + var(--detail-under-bar))`).
        expect(mark).toContain('top: var(--detail-under-bar);');
        expect(mark).toContain('left: 0;');
        expect(mark).toContain('width: 1px;');
        expect(mark).toContain('height: 1px;');
        expect(mark).toContain('pointer-events: none;');
        // Placed from the hero's top, not from a farther ancestor.
        expect(declarations('.shell__hero')).toContain('position: relative;');
    });

    it('is gone while the hero is collapsed, so the bar keeps its background over the player', () => {
        expect(
            declarations('.shell__hero--collapsed .shell__bar-mark')
        ).toContain('display: none;');
    });
});
