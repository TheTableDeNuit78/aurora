import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// Films and Series on a phone held upright (T-CATALOGUE-B; Hugo, 7 Dec 2026
// at 21:10, #2184: « termine aussi toute la maquette du téléphone »; 21:36,
// #2188: what is useless on the phone is not shown there). Only inside the
// shell's phone query (`TOUCH_PHONE_MEDIA`), in a sheet of its own loaded
// after the PC's; outside it, the tools' box draws nothing. Compiled from the
// real stylesheets, as `content-hero.phone.spec.ts`.
const ROOT = process.cwd();
const DIR = resolve(
    ROOT,
    'libs/portal/catalog/feature/src/lib/category-content-view'
);
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

/**
 * The shell's `TOUCH_PHONE_MEDIA`, as Sass writes it — with what Sass merges
 * into it (the skeleton shimmer's `prefers-reduced-motion`, still the phone's).
 */
const PHONE_MEDIA =
    /@media\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*699px\)(?:\s*and\s*\([^)]*\))*\s*\{/g;

/** The phone blocks' insides, and the rest of the sheet, by balanced braces. */
function split(css: string): { phone: string; outside: string } {
    let phone = '';
    let outside = '';
    let from = 0;
    for (const match of css.matchAll(PHONE_MEDIA)) {
        const start = match.index ?? 0;
        if (start < from) continue;
        outside += css.slice(from, start);
        let depth = 1;
        let end = start + match[0].length;
        for (; end < css.length && depth > 0; end++) {
            if (css[end] === '{') depth++;
            if (css[end] === '}') depth--;
        }
        phone += css.slice(start + match[0].length, end - 1) + '\n';
        from = end;
    }
    return { phone, outside: outside + css.slice(from) };
}

/** Every declaration of the rules of `css` that name exactly `selector`. */
function declarations(css: string, selector: string): string {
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

const read = (sheet: string) =>
    compile(resolve(DIR, sheet), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');
const sheet = split(read('category-showcase-phone.scss'));
const phone = (selector: string) => declarations(sheet.phone, selector);

describe('CategoryContentViewComponent — Films on a phone held upright', () => {
    it('loads its sheet after the PC’s, which holds no phone block', () => {
        const component = readFileSync(
            resolve(DIR, 'category-content-view.component.ts'),
            'utf8'
        );
        expect(component).toMatch(
            /'\.\/category-showcase\.scss',\s*\/\/[^\n]*\n\s*'\.\/category-showcase-phone\.scss',?\s*\]/
        );
        expect(read('category-showcase.scss').search(PHONE_MEDIA)).toBe(-1);
        expect(
            read('category-content-view.component.scss').search(PHONE_MEDIA)
        ).toBe(-1);
    });

    it('draws no box of its own on the PC: the tools stay in the row, the lists without pills', () => {
        expect(sheet.outside.replace(/\s+/g, ' ').trim()).toBe(
            '.catalog-toolbar__tools { display: contents; } .catalog-phone-menu { display: none; } .catalog-showcase-placeholder { display: none; }'
        );
    });

    // 3R-TEL-FILMS-SAUT-IMPORT-F5 (10 Dec 2026): the app opened on Films, the
    // showcase's code lands after the page's first frame — its place kept
    // meanwhile, the box of its skeleton (`lib-catalog-hero`'s bar band, the
    // cards' geometry, 26px under them), so nothing below moves (+393 px
    // measured before, at the showcase's landing).
    it('keeps the showcase’s place while its code loads: its cards’ box, the bar’s band above', () => {
        const place = phone('.catalog-showcase-placeholder');
        expect(place).toContain('display: block;');
        expect(place).toContain('padding-top: var(--workspace-bar-band, 0px);');
        expect(place).toContain('margin-bottom: 26px;');
        // The title no longer waits under the bar: the place is above it.
        expect(
            phone('.catalog-showcase-lead:has(> .catalog-showcase-placeholder)')
        ).toBe('padding-top: 0;');
        const track = phone('.catalog-showcase-placeholder__track');
        for (const rule of [
            'display: flex;',
            'gap: 10px;',
            'padding: 0 16px;',
        ]) {
            expect(track).toContain(rule);
        }
        const card = phone('.catalog-showcase-placeholder__card');
        expect(card).toMatch(/aspect-ratio: 4 ?\/ ?5;/);
        for (const rule of [
            'flex: 0 0 86%;',
            'max-height: 70vh;',
            'border-radius: 22px;',
            'animation: skeleton-shimmer',
        ]) {
            expect(card).toContain(rule);
        }
        const points = phone('.catalog-showcase-placeholder__points');
        for (const rule of ['height: 30px;', 'margin-top: 10px;']) {
            expect(points).toContain(rule);
        }
        // Its box and the showcase's: the whole width, from the screen's top
        // (the mobile app, 6.7); the title alone keeps the page's 16px.
        expect(phone('app-grid-list.category-content-grid--showcase')).toBe(
            'padding-top: 0;'
        );
        expect(phone('.catalog-showcase-lead')).toBe('margin-inline: -16px;');
        expect(phone('.catalog-page-title')).toContain('padding: 8px 16px 0;');
    });

    // T-FEUILLES-OUTILS (Hugo, 7 Dec 2026 at 21:10, #2184): the sort and the
    // watch status as the mock's menu pills (`films.html:34, 191-192`), each
    // opening its sheet from the bottom, instead of the PC's lists.
    it('turns the sort and watch lists into pills « icon, value, ▾ »', () => {
        expect(phone('.catalog-toolbar__tools .catalog-toolbar__sort')).toBe(
            'display: none;'
        );
        expect(phone('.catalog-toolbar__tools .catalog-phone-menu')).toBe(
            'display: inline-flex;'
        );
        const icon = phone(
            '.catalog-toolbar__tools .catalog-phone-menu mat-icon'
        );
        expect(icon).toContain('width: 16px;');
        expect(icon).toContain('height: 16px;');
        const chevron = phone(
            '.catalog-toolbar__tools .catalog-phone-menu .catalog-phone-menu__chevron'
        );
        expect(chevron).toContain('width: 14px;');
        expect(chevron).toContain('height: 14px;');
        // Dim, as the mock's `--texte-3`.
        expect(chevron).toContain('color: var(--app-faint-color');
    });

    it('puts the count under the title and the field on the whole width', () => {
        expect(
            phone('.category-content-header.catalog-toolbar .category-meta')
        ).toContain('order: -1;');
        expect(phone('.catalog-list-search')).toContain('flex: 1 0 100%;');
        expect(phone('.catalog-list-search input')).toContain('height: 46px;');
        expect(phone('.catalog-showcase-header')).toContain(
            'position: static;'
        );
    });

    // Hugo, 8 Dec 2026 at 01:33: the black band behind the field and the
    // pills. On a phone the header scrolls away, so it needs no band.
    it('draws no band of its own behind the field and the pills', () => {
        expect(phone('.category-content-header.catalog-toolbar')).toContain(
            'background: transparent;'
        );
        expect(
            declarations(
                sheet.outside,
                '.category-content-header.catalog-toolbar'
            )
        ).not.toContain('background');
    });

    it('lays the tools on one row of round pills that slides sideways', () => {
        const row = phone('.catalog-toolbar__tools');
        expect(row).toContain('display: flex;');
        expect(row).toContain('overflow-x: auto;');
        expect(row).not.toContain('flex-wrap: wrap;');
        expect(
            phone('.catalog-toolbar__tools .catalog-toolbar__button')
        ).toContain('border-radius: 999px;');
    });

    // The mobile app, 3.31: each is drawn 41 × 28, 2px from the other.
    it('gives the grid and the list 48px under the finger, neither over the other', () => {
        const view = '.catalog-toolbar__tools .catalog-toolbar__views button';
        expect(phone(view)).toContain('position: relative;');
        expect(phone(view)).toContain('height: 28px;');
        expect(phone(`${view}:first-child::after`)).toContain(
            'inset: -10px -1px -10px -6px;'
        );
        expect(phone(`${view}:last-child::after`)).toContain(
            'inset: -10px -6px -10px -1px;'
        );
    });

    // Hugo, 28 Dec 2026 at 15:28, #3070: « remet rafraichir dans le tel serie
    // et films stp ». The screen is measured by the e2e, at 390 and 360px.
    it('puts Refresh on the title’s line, out of the row; hides it only where it does nothing', () => {
        // Sass writes the attribute's value without its quotes.
        const refresh =
            '.catalog-toolbar__tools [data-test-id=catalog-refresh]';
        expect(phone(refresh)).toBe(
            'position: absolute; right: 0; bottom: 100%;'
        );
        expect(phone('.category-content-header.catalog-toolbar')).toContain(
            'position: relative;'
        );
        expect(phone(`${refresh}:disabled:not(.is-busy)`)).toBe(
            'display: none;'
        );
        expect(phone('[data-test-id=catalog-refresh]')).toBe('');
    });

    it('hides what a phone cannot use: the cover sizes', () => {
        expect(phone('.catalog-toolbar__sizes')).toContain('display: none;');
    });

    // T-CATEGORIES-PASTILLES (Hugo, 7 Dec 2026 at 21:10, #2184): the
    // column's categories as one row of pills, lent on a phone only.
    it('lays the categories on the same row of pills, between the field and the tools', () => {
        const row = phone('.catalog-category-pills');
        for (const rule of [
            'display: flex;',
            'flex: 1 0 100%;',
            'gap: 8px;',
            'overflow-x: auto;',
            'scrollbar-width: none;',
        ]) {
            expect(row).toContain(rule);
        }
        expect(row).not.toContain('flex-wrap: wrap;');
        // No `order`: the DOM's, as the field's and the tools'.
        expect(row).not.toContain('order:');
        expect(phone('.catalog-category-pills::-webkit-scrollbar')).toContain(
            'display: none;'
        );
        expect(phone('.catalog-category-pills > *')).toContain('flex: none;');
        const pill = phone('.catalog-category-pills .catalog-toolbar__button');
        expect(pill).toContain('height: 34px;');
        expect(pill).toContain('border-radius: 999px;');
        expect(pill).toContain('font-size: 14px;');
        // The very rules of the tools' row and of its pills.
        expect(phone('.catalog-toolbar__tools')).toBe(row);
        expect(phone('.catalog-toolbar__tools .catalog-toolbar__button')).toBe(
            pill
        );
    });

    it('fills the chosen category, as the mock’s active pill', () => {
        const chosen = phone(
            '.catalog-category-pills .catalog-category-pill.is-chosen'
        );
        expect(chosen).toContain('font-weight: 650;');
        expect(chosen).toMatch(
            /background: color-mix\(in srgb, var\(--app-iris-focus-ring, var\(--app-selection-color, #7c5cff\)\) 20%, transparent\);/
        );
        expect(chosen).toMatch(
            /border-color: color-mix\(in srgb, var\(--app-iris-focus-ring, var\(--app-selection-color, #7c5cff\)\) 55%, transparent\);/
        );
    });

    it('hides the tools’ « Catégories »: the column opened by the pills keeps it', () => {
        expect(phone('[data-test-id=catalog-manage-categories]')).toContain(
            'display: none;'
        );
    });

    it('writes no rule of the pills outside the phone’s query', () => {
        expect(sheet.outside).not.toContain('catalog-category-pill');
        expect(sheet.outside).not.toContain('catalog-manage-categories');
    });
});
