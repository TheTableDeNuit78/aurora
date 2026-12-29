import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The Direct grid's scrollbar, the old Aurora's (D566; direct.md « La barre de
// défilement »): 16px, a #75757f thumb inset by 3px (10px seen), 56px long at
// least, dragged in the iris. It had Chromium's thin bar and its arrows
// (`scrollbar-width: thin`, which also makes Chromium ignore any styled one).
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

const css = compile(resolve(__dirname, 'live-stream-layout.component.scss'), {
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

const GRID = 'app-grid-list.live-all-items-grid';

describe('LiveStreamLayoutComponent — the grid’s scrollbar', () => {
    it('lets the grid draw the old scrollbar, not the thin one', () => {
        const grid = declarations(GRID);

        expect(grid).toContain('scrollbar-width: auto;');
        expect(grid).toContain('scrollbar-color: auto;');
        expect(grid).not.toContain('scrollbar-width: thin');
    });

    it('is 16px wide with the old #75757f thumb', () => {
        expect(declarations(`${GRID}::-webkit-scrollbar`)).toBe(
            'width: 16px; height: 16px;'
        );
        expect(declarations(`${GRID}::-webkit-scrollbar-track`)).toBe(
            'background: transparent; margin-top: 0px;'
        );
        expect(declarations(`${GRID}::-webkit-scrollbar-corner`)).toBe(
            'background: transparent;'
        );
        expect(declarations(`${GRID}::-webkit-scrollbar-thumb`)).toBe(
            'min-width: 56px; min-height: 56px; border: 3px solid transparent; ' +
                'border-radius: 8px; background: none; ' +
                'box-shadow: inset 0 0 0 8px var(--app-scroll-thumb, #75757f);'
        );
    });

    it('lightens it when hovered and takes the iris when dragged', () => {
        expect(declarations(`${GRID}::-webkit-scrollbar-thumb:hover`)).toBe(
            'border-width: 2px; background: none; ' +
                'box-shadow: inset 0 0 0 8px var(--app-muted-color, #9494a4);'
        );
        expect(declarations(`${GRID}::-webkit-scrollbar-thumb:active`)).toBe(
            'border-width: 2px; background: none; box-shadow: inset 0 0 0 8px ' +
                'var(--app-iris-focus-ring, var(--app-selection-color, #7c5cff));'
        );
    });
});

// The categories open (the showcase): the old body (`.catMain`) 20px clear
// of the 7px handle, and the grid ending at the content's edge, its
// scrollbar by the tiles (direct.md « L'agencement »).
describe('LiveStreamLayoutComponent — the showcase’s body', () => {
    const SHOWCASE = '.live-all-items-content--showcase';

    it('starts the toolbar and the grid 20px clear of the handle', () => {
        expect(declarations(SHOWCASE)).toMatch(
            /--catalog-aside: calc\(\s*var\(--catalog-gutter\) \+ var\(--catalog-column-width, 260px\) \+ 7px \+ 20px\s*\);/
        );
    });

    it('ends the grid at the content’s edge, room kept for the ring and the lift', () => {
        expect(declarations(`${SHOWCASE} > ${GRID}`)).toBe(
            'margin: -8px var(--catalog-gutter) 0 0; ' +
                'padding: 8px 6px 24px var(--catalog-aside);'
        );
        expect(
            declarations(`${SHOWCASE} > ${GRID}::-webkit-scrollbar-track`)
        ).toBe('margin-top: 8px;');
    });
});
