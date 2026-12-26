import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// A movie's or a series' sheet scrolls in this shell, and the old Aurora's
// sheet scrolled in its page (`.content`), whose scrollbar was the old page
// bar (`styles.css:416-471`, D566): 16px, a #75757f thumb inset by 3px (10px
// seen), 56px long at least. The shell had the app-wide 6px bar (D3, Hugo,
// 24 Nov 2026 at 20:23). Under the top bar (C263 a, 1 Dec 2026), its track
// starts below the bar and the Back pill (`--detail-under-bar`, set by the
// workspace; 0 elsewhere). Compiled from the real stylesheet, so the
// mixin's output (`libs/ui/styles/_page-scrollbar.scss`) is what is read.
// From the workspace root, as `apps/web/src/m3-theme.spec.ts`: the web-esm
// runner loads this spec as an ES module, where `__dirname` does not exist.
const ROOT = process.cwd();
const SHEET = resolve(
    ROOT,
    'libs/ui/components/src/lib/portal-detail-shell/portal-detail-shell.component.scss'
);
// Resolve the compiler from the Angular builder that already owns its version
// (as `apps/web/src/m3-theme.spec.ts` does).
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

describe('PortalDetailShellComponent — the sheet’s scrollbar', () => {
    it('lets the sheet draw its own scrollbar, its gutter kept', () => {
        expect(declarations(':host')).toContain('scrollbar-width: auto;');
        expect(declarations(':host')).toContain('scrollbar-color: auto;');
        expect(declarations(':host')).toContain('scrollbar-gutter: stable;');
    });

    it('is 16px wide, its track below what the bar covers', () => {
        expect(declarations(':host::-webkit-scrollbar')).toBe(
            'width: 16px; height: 16px;'
        );
        expect(declarations(':host::-webkit-scrollbar-track')).toBe(
            'background: transparent; margin-top: var(--detail-under-bar);'
        );
        // The workspace's measure, 0 where the sheet is not under the bar;
        // focus scrolling stops under it.
        expect(declarations(':host')).toContain(
            '--detail-under-bar: var(--workspace-sheet-top, 0px);'
        );
        expect(declarations(':host')).toContain(
            'scroll-padding-top: var(--detail-under-bar);'
        );
        expect(declarations(':host::-webkit-scrollbar-corner')).toBe(
            'background: transparent;'
        );
    });

    it('draws the old thumb: #75757f, inset by 3px, 56px long at least', () => {
        expect(declarations(':host::-webkit-scrollbar-thumb')).toBe(
            'min-width: 56px; min-height: 56px; border: 3px solid transparent; ' +
                'border-radius: 8px; background: none; ' +
                'box-shadow: inset 0 0 0 8px var(--app-scroll-thumb, #75757f);'
        );
    });

    it('lightens it when hovered and takes the iris when dragged', () => {
        expect(declarations(':host::-webkit-scrollbar-thumb:hover')).toBe(
            'border-width: 2px; background: none; ' +
                'box-shadow: inset 0 0 0 8px var(--app-muted-color, #9494a4);'
        );
        expect(declarations(':host::-webkit-scrollbar-thumb:active')).toBe(
            'border-width: 2px; background: none; box-shadow: inset 0 0 0 8px ' +
                'var(--app-iris-focus-ring, var(--app-selection-color, #7c5cff));'
        );
    });

    it('styles no other scrollbar inside the sheet', () => {
        const others = rules.filter((rule) =>
            rule.selectors.some(
                (s) =>
                    s.includes('::-webkit-scrollbar') && !s.startsWith(':host')
            )
        );

        expect(others).toEqual([]);
    });
});
