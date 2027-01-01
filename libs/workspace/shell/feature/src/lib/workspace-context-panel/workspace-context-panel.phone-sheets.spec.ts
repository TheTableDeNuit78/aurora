import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The phone's category page (T-CATEGORIES; Hugo, 7 Dec 2026 at 21:10, #2184:
// « termine aussi toute la maquette du téléphone »), as `categories-tel.png`.
// Its two sheets hold their rules inside the shell's phone query
// (`TOUCH_PHONE_MEDIA`) only, loaded after the PC's; the drawer becomes a
// page under its class, which the shell sets on a phone only. Compiled from
// the real stylesheets, as `category-showcase-phone.spec.ts`.
const ROOT = process.cwd();
const DIR = resolve(
    ROOT,
    'libs/workspace/shell/feature/src/lib/workspace-context-panel'
);
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

/** The shell's `TOUCH_PHONE_MEDIA`, as Sass writes it. */
const PHONE_MEDIA =
    /@media\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*699px\)\s*\{/g;

/** The phone blocks' insides, and the rest of the sheet, by balanced braces. */
function split(
    css: string,
    media = PHONE_MEDIA
): { phone: string; outside: string } {
    let phone = '';
    let outside = '';
    let from = 0;
    for (const match of css.matchAll(media)) {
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

describe('the phone category page sheets (T-CATEGORIES)', () => {
    const head = split(read('workspace-context-panel-phone.scss'));
    const rows = split(
        read('components/workspace-context-category-view-phone.scss')
    );
    const sidebar = split(
        read(
            '../workspace-shell/components/workspace-shell-context-sidebar/workspace-shell-context-sidebar.component.scss'
        ),
        /@media\s*\(max-width:\s*640px\)\s*\{/g
    ).phone;
    const column = (selector: string) =>
        declarations(head.phone, `.context-column--showcase ${selector}`);
    const row = (selector: string) =>
        declarations(rows.phone, `:host(.is-showcase) ${selector}`);

    it('writes nothing outside the phone held upright', () => {
        expect(head.phone).not.toBe('');
        expect(rows.phone).not.toBe('');
        expect(head.outside.trim()).toBe('');
        expect(rows.outside.trim()).toBe('');
    });

    it('lays the head out as the mock-up: ‹ title actions, the count, the field', () => {
        expect(column('.context-header__top')).toContain(
            'grid-template-areas: "back title actions" "count count count" "filter filter filter"'
        );
        expect(column('.context-back')).toContain('width: 40px');
        expect(column('.context-back')).toContain('border-radius: 50%');
        expect(column('.context-header__action')).toContain('height: 40px');
        expect(column('.context-header__top > h2')).toContain(
            'font-size: 17px'
        );
        expect(column('.context-count')).toContain('font-size: 12px');
        expect(column('.showcase-filter input')).toContain('height: 46px');
        expect(column('.showcase-filter input')).toContain(
            'border-radius: 14px'
        );
        // Each place asked for from the row, or the PC's one cell (`> *`)
        // outweighs it: the field fell into the 40px column of ‹
        // (DEFAUT-TELEPHONE-PAGE-CATEGORIES-CHAMP-ECRASE-F6).
        for (const [piece, place] of [
            ['.context-back', 'back'],
            ['h2', 'title'],
            ['.context-header__actions', 'actions'],
            ['.context-count', 'count'],
            ['.showcase-filter', 'filter'],
        ]) {
            expect(column(`.context-header__top > ${piece}`)).toContain(
                `grid-area: ${place}`
            );
        }
        expect(column('.context-header__top > *')).toBe('');
        // The count's line is as high empty as written.
        expect(column('.context-count')).toContain('min-height: 18px');
        expect(column('.context-count')).toContain('line-height: 18px');
    });

    it('answers a fingertip over 48px around its round buttons, cut by no box', () => {
        for (const button of ['.context-back', '.context-header__action']) {
            expect(column(button)).toContain('position: relative');
            expect(column(`${button}::after`)).toContain(
                'width: max(100%, 48px)'
            );
            expect(column(`${button}::after`)).toContain(
                'height: max(100%, 48px)'
            );
        }
        expect(declarations(head.phone, '.context-column--showcase')).toContain(
            'overflow: visible'
        );
        expect(
            declarations(
                sidebar,
                ':host(.category-page) .context-panel--showcase app-workspace-context-panel'
            )
        ).toContain('overflow: visible');
    });

    it('heads the card with « Tout », chosen with its bar and its ✓', () => {
        const all = declarations(head.phone, '.context-all');
        expect(all).toContain('min-height: 50px');
        expect(all).toContain('border-radius: 16px 16px 0 0');
        expect(declarations(head.phone, '.context-all.is-chosen')).toContain(
            'box-shadow: inset 3px 0 0'
        );
        expect(
            declarations(head.phone, '.context-all.is-chosen::after')
        ).toContain('M20 6 9 17l-5-5');
    });

    it('draws the rows in one card: 50px each, a line between, the count at the end', () => {
        expect(row('.nav-list')).toContain('border-radius: 0 0 16px 16px');
        expect(row('.category-item')).toContain('min-height: 50px');
        expect(row('.category-item')).toContain('border-top: 1px solid');
        expect(row('.category-item.selected')).toContain(
            'box-shadow: inset 3px 0 0'
        );
        expect(row('.category-item.selected::after')).toContain(
            'M20 6 9 17l-5-5'
        );
        expect(row('.nav-item-label')).toContain('flex: 1');
        expect(row('.item-count')).toContain('background: none');
        expect(
            row('.category-item--selected .item-count.app-count-badge')
        ).toContain('background: none');
    });

    it('turns the drawer into a page above the bottom bar, coming from the right', () => {
        const page = declarations(sidebar, ':host(.category-page)');
        expect(page).toContain('width: 100%');
        expect(page).toContain(
            'bottom: calc(74px + env(safe-area-inset-bottom, 0px))'
        );
        expect(page).toContain('box-shadow: none');
        expect(
            declarations(
                sidebar,
                ':host(.category-page) .context-drawer-header'
            )
        ).toContain('display: none');
        expect(
            declarations(sidebar, ':host(.category-page:not(.drawer-open))')
        ).toContain('transform: translateX(100%)');
        // Direct's lines keep their own visibility: taken from the closed
        // drawer, all of them were restyled before each opening's first
        // picture (5-TEL-DIRECT-CATEGORIES-141MS-F1).
        expect(
            declarations(sidebar, ':host(.category-page--ahead) .context-panel')
        ).toContain('visibility: visible');
        // Lines that show never cross the screen on the way to their place.
        expect(
            declarations(
                sidebar,
                ':host(.category-page--ahead[inert]:not(.drawer-open))'
            )
        ).toContain('transition: none');
    });
});
