import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The channel list beside the player, on Direct: the old Aurora's scrollbar,
// as every one of Direct (direct.md « La barre de défilement (toutes) »: 16px,
// a #75757f thumb inset by 3px, 56px long at least, dragged in the iris; 1.7,
// 24 Nov 2026). It had the shared thin one (`.app-scrollbar`: 10px,
// `scrollbar-width: thin`, which also makes Chromium ignore a styled bar).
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

const css = compile(resolve(__dirname, 'portal-channels-list.component.scss'), {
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

// An element and a class, plus the component's attribute: above the shared
// `.app-scrollbar.app-scrollbar` (two classes) whatever their order.
const LIST = 'cdk-virtual-scroll-viewport.scroll-viewport-portals';

describe('PortalChannelsListComponent — the list’s scrollbar', () => {
    it('lets the list draw the old scrollbar, not the thin one', () => {
        const list = declarations(LIST);

        expect(list).toContain('scrollbar-width: auto;');
        expect(list).toContain('scrollbar-color: auto;');
        expect(list).not.toContain('scrollbar-width: thin');
    });

    it('is 16px wide with the old #75757f thumb', () => {
        expect(declarations(`${LIST}::-webkit-scrollbar`)).toBe(
            'width: 16px; height: 16px;'
        );
        expect(declarations(`${LIST}::-webkit-scrollbar-track`)).toBe(
            'background: transparent; margin-top: 0px;'
        );
        expect(declarations(`${LIST}::-webkit-scrollbar-thumb`)).toBe(
            'min-width: 56px; min-height: 56px; border: 3px solid transparent; ' +
                'border-radius: 8px; background: none; ' +
                'box-shadow: inset 0 0 0 8px var(--app-scroll-thumb, #75757f);'
        );
    });

    it('lightens it when hovered and takes the iris when dragged', () => {
        expect(declarations(`${LIST}::-webkit-scrollbar-thumb:hover`)).toBe(
            'border-width: 2px; background: none; ' +
                'box-shadow: inset 0 0 0 8px var(--app-muted-color, #9494a4);'
        );
        expect(declarations(`${LIST}::-webkit-scrollbar-thumb:active`)).toBe(
            'border-width: 2px; background: none; box-shadow: inset 0 0 0 8px ' +
                'var(--app-iris-focus-ring, var(--app-selection-color, #7c5cff));'
        );
    });
});
