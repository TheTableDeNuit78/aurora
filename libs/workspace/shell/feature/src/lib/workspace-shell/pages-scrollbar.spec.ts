import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// C114 (Hugo, 24 Nov 2026 at 16:00: « Oui »): the old Aurora had one
// scrollbar on every page (`styles.css:423-445`, D566) — 16px, a #75757f thumb
// inset by 3px, 56px long at least. The home page, Films, Series, Live, the
// sheets and the actor already had it; every other page had the app-wide 6px
// bar (`apps/web/src/styles.scss`, `.dark-theme ::-webkit-scrollbar`) or the
// shared thin one (`.app-scrollbar`, 10px). Only Settings scrolls in the
// shell; each other page scrolls in a box of its own, which carries the bar.
// Compiled from the real stylesheets, so the mixin's output is what is read.
const ROOT = resolve(__dirname, '../../../../../../..');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

interface Rule {
    readonly selectors: readonly string[];
    readonly body: string;
}

function rulesOf(sheet: string): Rule[] {
    const css = compile(resolve(ROOT, sheet), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
        ([, selectors, body]) => ({
            selectors: selectors.split(',').map((s) => s.trim()),
            body: body.replace(/\s+/g, ' ').trim(),
        })
    );
}

/** Every declaration of the rules that name exactly this selector. */
function declarations(rules: readonly Rule[], selector: string): string {
    return rules
        .filter((rule) => rule.selectors.includes(selector))
        .map((rule) => rule.body)
        .join(' ');
}

const PAGES: readonly {
    readonly page: string;
    readonly sheet: string;
    readonly scroller: string;
    /** The track's start: under the bar's band on a page under it. */
    readonly top?: string;
}[] = [
    {
        page: 'Settings (in the shell)',
        sheet: 'libs/workspace/shell/feature/src/lib/workspace-shell/workspace-shell.component.scss',
        scroller: '.workspace-content',
        top: 'var(--workspace-under-bar, 0px)',
    },
    {
        page: 'Search (Xtream)',
        sheet: 'libs/portal/xtream/feature/src/lib/search-results/search-results.component.scss',
        scroller: ':host',
    },
    {
        page: 'Search (Stalker)',
        sheet: 'libs/portal/stalker/feature/src/lib/stalker-search/stalker-search.component.scss',
        scroller: ':host',
    },
    {
        page: 'Accounts, its list',
        sheet: 'libs/workspace/shell/feature/src/lib/workspace-sources/workspace-sources.component.scss',
        scroller: '.sources-page:not(.sources-page--poster) .sources-content',
    },
    {
        page: 'Accounts, the poster',
        sheet: 'libs/workspace/shell/feature/src/lib/workspace-sources/workspace-sources.component.scss',
        scroller: '.sources-page--poster',
    },
    {
        page: 'Favourites, « Tout »',
        sheet: 'libs/portal/shared/ui/src/lib/components/unified-collection/unified-favorites-families.component.scss',
        scroller: ':host',
    },
    {
        page: 'Favourites and history, a grid',
        sheet: 'libs/portal/shared/ui/src/lib/components/unified-collection/unified-grid-tab.component.scss',
        scroller: '.grid-container',
    },
    {
        page: 'History, its days',
        sheet: 'libs/portal/shared/ui/src/lib/components/unified-collection/unified-history-days.component.scss',
        scroller: ':host',
    },
    {
        page: 'Favourites and history, empty',
        sheet: 'libs/portal/shared/ui/src/lib/components/unified-collection/unified-collection-page.component.scss',
        scroller: '.fav-empty',
    },
    {
        page: 'Favourites, Live',
        sheet: 'libs/portal/shared/ui/src/lib/components/global-favorites-list/global-favorites-list.component.scss',
        scroller: 'div.nav-list',
    },
    {
        page: 'Downloads',
        sheet: 'libs/portal/downloads/feature/src/lib/downloads.component.scss',
        scroller: '.downloads__content',
    },
    {
        // C205 b, C215 a: the Library page is the « Sur le disque » tab now.
        page: 'Downloads, on the disk',
        sheet: 'libs/portal/downloads/feature/src/lib/library/download-disk-tab.component.scss',
        scroller: '.downloads-disk__content',
    },
];

describe('C114 — every other page has the old page’s scrollbar', () => {
    const compiled = new Map<string, Rule[]>();
    const rules = (sheet: string): Rule[] => {
        let found = compiled.get(sheet);
        if (!found) {
            found = rulesOf(sheet);
            compiled.set(sheet, found);
        }
        return found;
    };

    it.each(PAGES)('$page: 16px, its thumb the old one', (page) => {
        const all = rules(page.sheet);
        const at = (pseudo: string) =>
            declarations(all, `${page.scroller}${pseudo}`);

        // Its own width and colour, whatever it inherits (`.app-scrollbar`
        // sets both, and either would make Chromium ignore the rules below).
        expect(at('')).toContain('scrollbar-width: auto;');
        expect(at('')).toContain('scrollbar-color: auto;');
        expect(at('::-webkit-scrollbar')).toBe('width: 16px; height: 16px;');
        expect(at('::-webkit-scrollbar-track')).toBe(
            `background: transparent; margin-top: ${page.top ?? '0px'};`
        );
        expect(at('::-webkit-scrollbar-thumb')).toBe(
            'min-width: 56px; min-height: 56px; border: 3px solid transparent; ' +
                'border-radius: 8px; background: none; ' +
                'box-shadow: inset 0 0 0 8px var(--app-scroll-thumb, #75757f);'
        );
        expect(at('::-webkit-scrollbar-thumb:hover')).toBe(
            'border-width: 2px; background: none; ' +
                'box-shadow: inset 0 0 0 8px var(--app-muted-color, #9494a4);'
        );
    });

    it('keeps the home page’s track under the bar, below the one of every page', () => {
        const shell = rules(PAGES[0].sheet);

        expect(
            declarations(
                shell,
                '.workspace-shell.content-under-bar .workspace-content::-webkit-scrollbar-track'
            )
        ).toBe(
            'background: transparent; margin-top: var(--workspace-bar-band);'
        );
    });

    it('gives a poster-mode list no bar of its own: the page scrolls there', () => {
        const sources = rules(
            'libs/workspace/shell/feature/src/lib/workspace-sources/workspace-sources.component.scss'
        );

        expect(
            declarations(sources, '.sources-page--poster::-webkit-scrollbar')
        ).not.toBe('');
        expect(
            sources.filter((rule) =>
                rule.selectors.some((s) =>
                    /^\.sources-content::-webkit-scrollbar/.test(s)
                )
            )
        ).toEqual([]);
    });
});
