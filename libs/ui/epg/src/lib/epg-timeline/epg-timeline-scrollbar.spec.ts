import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The programme ribbon beside Direct's player scrolls sideways only: the old
// Aurora's 16px bar, as every one of Direct (direct.md « La barre de
// défilement (toutes) ») and the Home's rails. It wore the shared thin one
// (`.app-scrollbar`: 10px, and its `overflow-y: scroll !important`, which
// kept an empty 10px column on its right) — 1-d, window 1, 27 Nov 2026.
// Compiled from the real stylesheet, so the mixin's output is read. From the
// workspace root, as `portal-detail-shell-page-scrollbar.spec.ts`: the
// web-esm runner loads this spec as an ES module, where `__dirname` does not
// exist.
const ROOT = process.cwd();
const DIR = resolve(ROOT, 'libs/ui/epg/src/lib/epg-timeline');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const rules = [
    ...compile(resolve(DIR, 'epg-timeline.component.scss'), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    })
        .css.replace(/\/\*[\s\S]*?\*\//g, '')
        .matchAll(/([^{}]+)\{([^{}]*)\}/g),
].map(([, selectors, body]) => ({
    selectors: selectors.split(',').map((s) => s.trim()),
    body: body.replace(/\s+/g, ' ').trim(),
}));

/** Every declaration of the rules that name exactly this selector. */
function declarations(selector: string): string {
    return rules
        .filter((rule) => rule.selectors.includes(selector))
        .map((rule) => rule.body)
        .join(' ');
}

const RIBBON = 'div.epg-timeline__ribbon';

describe('The programme ribbon: its scrollbar', () => {
    it('no longer wears the shared thin bar, nor its forced vertical one', () => {
        const template = readFileSync(
            resolve(DIR, 'epg-timeline.component.html'),
            'utf8'
        );
        const ribbon = /<div\s+#ribbon\s+class="([^"]*)"/.exec(template);
        expect(ribbon?.[1]).toBe('epg-timeline__ribbon');
        expect(declarations('.epg-timeline__ribbon')).toContain(
            'overflow-y: hidden;'
        );
    });

    it('draws the old 16px bar, not the thin one', () => {
        const body = declarations(RIBBON);
        expect(body).toContain('scrollbar-width: auto;');
        expect(body).toContain('scrollbar-color: auto;');
        expect(declarations(`${RIBBON}::-webkit-scrollbar`)).toBe(
            'width: 16px; height: 16px;'
        );
        expect(declarations(`${RIBBON}::-webkit-scrollbar-thumb`)).toBe(
            'min-width: 56px; min-height: 56px; border: 3px solid transparent; ' +
                'border-radius: 8px; background-color: var(--app-scroll-thumb, #75757f); ' +
                'background-clip: content-box;'
        );
    });
});
