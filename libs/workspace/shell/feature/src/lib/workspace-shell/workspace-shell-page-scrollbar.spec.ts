import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The home page's scrollbar, the old Aurora's (D566; accueil.md « Focus,
// barre de défilement »): 16px, a #75757f thumb inset by 3px (10px seen),
// 56px long at least, its track starting under the bar's band as the old
// `.content`'s did 90px down. Its rows already had it (`.rail__track`); the
// page itself had the shell-wide 6px bar, its track from the window's top.
// Compiled from the real stylesheet, so the mixin's output is what is read.
const ROOT = resolve(__dirname, '../../../../../../..');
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

const css = compile(resolve(__dirname, 'workspace-shell.component.scss'), {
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

const PAGE = '.workspace-shell.content-under-bar .workspace-content';

describe('WorkspaceShellComponent — the home page’s scrollbar', () => {
    it('lets the page draw its own scrollbar, whatever it inherits', () => {
        expect(declarations(PAGE)).toContain('scrollbar-width: auto;');
        expect(declarations(PAGE)).toContain('scrollbar-color: auto;');
    });

    it('is 16px wide, its track starting under the bar', () => {
        expect(declarations(`${PAGE}::-webkit-scrollbar`)).toBe(
            'width: 16px; height: 16px;'
        );
        expect(declarations(`${PAGE}::-webkit-scrollbar-track`)).toBe(
            'background: transparent; margin-top: var(--workspace-bar-band);'
        );
        expect(declarations(`${PAGE}::-webkit-scrollbar-corner`)).toBe(
            'background: transparent;'
        );
    });

    // Its colour is a shadow, never a background: Chromium paints a round
    // background inside a clear border in a group of its own, in each tile it
    // crosses, with a drawing program that the graphics card compiled during
    // the first wheel down Films (5-MOLETTE-FILMS-1RE-DESCENTE-CARTE-F8).
    it('draws the old thumb: #75757f, inset by 3px, 56px long at least', () => {
        expect(declarations(`${PAGE}::-webkit-scrollbar-thumb`)).toBe(
            'min-width: 56px; min-height: 56px; border: 3px solid transparent; ' +
                'border-radius: 8px; background: none; ' +
                'box-shadow: inset 0 0 0 8px var(--app-scroll-thumb, #75757f);'
        );
    });

    it('lightens it when hovered and takes the iris when dragged', () => {
        expect(declarations(`${PAGE}::-webkit-scrollbar-thumb:hover`)).toBe(
            'border-width: 2px; background: none; ' +
                'box-shadow: inset 0 0 0 8px var(--app-muted-color, #9494a4);'
        );
        expect(declarations(`${PAGE}::-webkit-scrollbar-thumb:active`)).toBe(
            'border-width: 2px; background: none; box-shadow: inset 0 0 0 8px ' +
                'var(--app-iris-focus-ring, var(--app-selection-color, #7c5cff));'
        );
    });

    // C114 (Hugo, 24 Nov 2026 at 16:00: « Oui »): every other page has the
    // same bar since (`pages-scrollbar.spec.ts`), Settings by the shell's
    // scroller; no other box of the shell draws one of its own.
    it('gives no other box of the shell a scrollbar of its own', () => {
        const others = rules.filter((rule) =>
            rule.selectors.some(
                (s) =>
                    s.includes('::-webkit-scrollbar') &&
                    !s.startsWith(PAGE) &&
                    !s.startsWith('.workspace-content::-webkit-scrollbar')
            )
        );

        expect(others).toEqual([]);
    });
});
