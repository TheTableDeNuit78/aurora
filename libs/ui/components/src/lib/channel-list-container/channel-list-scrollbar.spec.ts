import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The channel lists of Direct for an M3U playlist (beside its player, and in
// its fullscreen panel): the old Aurora's scrollbar, as every one of Direct
// (direct.md « La barre de défilement (toutes) » : 16px, a #75757f thumb inset
// by 3px, 56px long at least, dragged in the iris). Xtream's list has had it
// since 1.7 (portal-channels-list-scrollbar.spec.ts); these four kept the
// shared thin one (`.app-scrollbar`: 10px, `scrollbar-width: thin`, which also
// makes Chromium ignore a styled bar) — left by 4.5 (window 1, 27 Nov 2026,
// 1-d). Compiled from the real stylesheets, so the mixin's output is read.
// From the workspace root, as `portal-detail-shell-page-scrollbar.spec.ts`:
// the lib's test target (the web-esm runner) loads this spec as an ES module,
// where `__dirname` does not exist.
const ROOT = process.cwd();
const HERE = resolve(ROOT, 'libs/ui/components/src/lib/channel-list-container');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

function declarationsOf(sheet: string, selector: string): string {
    const css = compile(resolve(HERE, sheet), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selectors]) =>
            selectors
                .split(',')
                .map((s) => s.trim())
                .includes(selector)
        )
        .map(([, , body]) => body.replace(/\s+/g, ' ').trim())
        .join(' ');
}

// An element and a class, plus the component's attribute: above the shared
// `.app-scrollbar.app-scrollbar` (two classes) whatever their order.
const LISTS: readonly { view: string; sheet: string; list: string }[] = [
    {
        view: 'all channels',
        sheet: 'all-channels-view/all-channels-view.component.scss',
        list: 'cdk-virtual-scroll-viewport.scroll-viewport',
    },
    {
        view: 'a group',
        sheet: 'groups-view/groups-view.component.scss',
        list: 'cdk-virtual-scroll-viewport.groups-channels-viewport',
    },
    {
        view: 'favorites',
        sheet: 'favorites-view/favorites-view.component.scss',
        list: 'div.channel-list',
    },
    {
        view: 'recent',
        sheet: 'recent-view/recent-view.component.scss',
        list: 'div.channel-list',
    },
];

describe.each(LISTS)(
    'The M3U channel list ($view): its scrollbar',
    ({ sheet, list }) => {
        it('draws the old scrollbar, not the thin one', () => {
            const body = declarationsOf(sheet, list);
            expect(body).toContain('scrollbar-width: auto;');
            expect(body).toContain('scrollbar-color: auto;');
            expect(body).not.toContain('scrollbar-width: thin');
        });

        it('is 16px wide with the old #75757f thumb, lighter hovered, iris dragged', () => {
            expect(declarationsOf(sheet, `${list}::-webkit-scrollbar`)).toBe(
                'width: 16px; height: 16px;'
            );
            expect(
                declarationsOf(sheet, `${list}::-webkit-scrollbar-track`)
            ).toBe('background: transparent; margin-top: 0px;');
            expect(
                declarationsOf(sheet, `${list}::-webkit-scrollbar-thumb`)
            ).toBe(
                'min-width: 56px; min-height: 56px; border: 3px solid transparent; ' +
                    'border-radius: 8px; background: none; ' +
                    'box-shadow: inset 0 0 0 8px var(--app-scroll-thumb, #75757f);'
            );
            expect(
                declarationsOf(sheet, `${list}::-webkit-scrollbar-thumb:hover`)
            ).toBe(
                'border-width: 2px; background: none; ' +
                    'box-shadow: inset 0 0 0 8px var(--app-muted-color, #9494a4);'
            );
            expect(
                declarationsOf(sheet, `${list}::-webkit-scrollbar-thumb:active`)
            ).toBe(
                'border-width: 2px; background: none; box-shadow: inset 0 0 0 8px ' +
                    'var(--app-iris-focus-ring, var(--app-selection-color, #7c5cff));'
            );
        });
    }
);
