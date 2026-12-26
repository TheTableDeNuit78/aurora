import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The look of the Films showcase column (T7a F3), read from its stylesheets:
 * the old Aurora's `aside.catList` (notes/ecrans-ancien/films.md § 2.4,
 * § 5.0, § 5.2, § 5.3, § 6) — jsdom computes no component style, so the
 * values are checked where they are written.
 */
const read = (path: string) => readFileSync(resolve(__dirname, path), 'utf8');

/** The rule block that opens with `head` (up to its matching brace). */
function block(source: string, head: string): string {
    const start = source.indexOf(head);
    if (start < 0) throw new Error(`no block ${head}`);
    let depth = 0;
    for (let i = source.indexOf('{', start); i < source.length; i++) {
        if (source[i] === '{') depth++;
        if (source[i] === '}' && --depth === 0) {
            return source.slice(start, i + 1);
        }
    }
    throw new Error(`unclosed block ${head}`);
}

describe('The Films showcase column’s look', () => {
    const button = read('_showcase-category-button.scss');
    const panel = read('workspace-context-panel.component.scss');
    const view = read(
        'components/workspace-context-category-view.component.scss'
    );
    const sidebar = read(
        '../workspace-shell/components/workspace-shell-context-sidebar/workspace-shell-context-sidebar.component.scss'
    );
    const palettes = read(
        '../../../../../../../apps/web/src/_theme-palettes.scss'
    );

    it('draws the old category button: plain text, wrapped, ringed inside', () => {
        const plain = block(button, '@mixin button');
        expect(plain).toMatch(/padding: 7px 9px;/);
        expect(plain).toMatch(/border-radius: 9px;/);
        expect(plain).toMatch(/line-height: 1\.3;/);
        expect(plain).toMatch(/font-weight: 400;/);
        expect(plain).toMatch(/white-space: normal;/);
        expect(plain).toMatch(/overflow-wrap: anywhere;/);
        expect(plain).toMatch(/unicode-bidi: plaintext;/);
        expect(plain).toMatch(/background: transparent;/);
        expect(block(plain, '&:hover')).toMatch(
            /background: var\(--app-card-hover-bg, #24242e\);\s*color: var\(--app-heading-color, #eeeef2\);/
        );
        expect(block(plain, '&:focus-visible')).toMatch(
            /outline: 3px solid [^;]+;\s*outline-offset: -3px;/
        );
        const chosen = block(button, '@mixin chosen');
        expect(chosen).toMatch(
            /background: var\(--app-category-chosen-bg, var\(--app-list-selected-bg\)\);/
        );
        expect(chosen).toMatch(
            /color: var\(--app-category-chosen-fg, var\(--app-list-selected-fg\)\);/
        );
        expect(chosen).toMatch(/font-weight: 600;/);
    });

    // 5-FILMS-1RE-OUVERTURE-LIGNE-PREVUE-F6: one height, or the list under
    // them moves when the line takes its place.
    it('keeps for « ⊘ 12 d’une autre langue » a place of its very height', () => {
        const chip = read(
            'components/context-foreign-hidden-chip.component.scss'
        );
        expect(button).toMatch(/\$hidden-line: 33px;/);
        expect(block(chip, '.foreign-hidden-chip {')).toMatch(
            /min-height: showcase\.\$hidden-line - 4px;\s*margin: 0 26px 4px 0;/
        );
        expect(block(panel, '.context-foreign-place {')).toMatch(
            /min-height: showcase\.\$hidden-line;/
        );
        const phone = read('workspace-context-panel-phone.scss');
        expect(block(chip, ':host-context(.context-column--showcase)')).toMatch(
            /min-height: 44px;\s*margin: 0;/
        );
        expect(block(phone, '.context-foreign-place.is-kept {')).toMatch(
            /min-height: 44px;/
        );
    });

    it('gives Aurora alone the old chosen tint, readable on the page', () => {
        expect(palettes.match(/--app-category-chosen-(bg|fg):[^;]+;/g)).toEqual(
            [
                '--app-category-chosen-bg: rgba(124, 92, 255, 0.16);',
                '--app-category-chosen-fg: #957bff;',
            ]
        );
        const start = palettes.indexOf('@mixin aurora(');
        const aurora = palettes.slice(
            start,
            palettes.indexOf('@mixin', start + 1)
        );
        expect(aurora).toContain('--app-category-chosen-fg: #957bff;');
        // Iris at 16 % over the old page (#0e0e12), under its text.
        const tint = mix('#7c5cff', 16, '#0e0e12');
        expect(contrast('#957bff', tint)).toBeGreaterThanOrEqual(4.5);
    });

    it('lists the buttons 2px apart, 10px clear of the old 16px scrollbar', () => {
        const showcase = block(view, ':host(.is-showcase)');
        expect(showcase).toMatch(/padding-right: 10px;/);
        expect(showcase).toMatch(/scrollbar-gutter: stable;/);
        expect(showcase).toMatch(/@include scrollbar\.page;/);
        const scrollbar = read(
            '../../../../../../ui/styles/_page-scrollbar.scss'
        );
        expect(scrollbar).toMatch(
            /scrollbar-color: auto;\s*scrollbar-width: auto;/
        );
        expect(block(scrollbar, '&::-webkit-scrollbar {')).toMatch(
            /width: 16px;/
        );
        const thumb = block(scrollbar, '&::-webkit-scrollbar-thumb');
        // Held, the old iris (#7c5cff), not the selection's lighter one.
        expect(block(thumb, '&:active')).toMatch(
            /var\(\s*--app-iris-focus-ring,\s*var\(--app-selection-color, #7c5cff\)\s*\)/
        );
        expect(thumb).toMatch(/border: 3px solid transparent;/);
        expect(thumb).toMatch(/border-radius: 8px;/);
        // Its colour is a shadow inside that border, never a background.
        expect(thumb).toMatch(
            /@include thumb\(var\(--app-scroll-thumb, #75757f\)\);/
        );
        expect(thumb).not.toMatch(/background/);
        expect(block(showcase, '.nav-list')).toMatch(/padding: 0;\s*gap: 2px;/);
        const item = block(showcase, '.category-item {');
        expect(item).toMatch(/@include showcase\.button;/);
        expect(block(item, '&.selected')).toMatch(/@include showcase\.chosen;/);
        // The count stays for screen readers, hidden inside its button.
        expect(item).toMatch(/position: relative;/);
    });

    it('opens on the old filter field, "All" under it, both as wide as the buttons', () => {
        const field = block(panel, '.showcase-filter input');
        expect(field).toMatch(/padding: 8px 36px 8px 28px;/);
        expect(field).toMatch(/border-radius: 9px;/);
        expect(field).toMatch(/background: var\(--app-widget-bg, #1a1a22\);/);
        expect(field).toMatch(
            /border: 1px solid var\(--app-search-border, #24242e\);/
        );
        expect(block(field, '&::placeholder')).toMatch(
            /color: var\(--app-faint-color, var\(--app-muted-color\)\);/
        );
        const icon = block(panel, '.showcase-filter__icon');
        expect(icon).toMatch(/left: 9px;/);
        expect(icon).toMatch(/font-size: 14px;/);
        // 26px short of the column: the list's 10px and its 16px scrollbar.
        expect(block(panel, '.showcase-filter {')).toMatch(
            /margin-right: 26px;/
        );
        const all = block(panel, '.context-all');
        expect(all).toMatch(/@include showcase\.button;/);
        expect(all).toMatch(/margin: 0 26px 2px 0;/);
        expect(block(all, '&.is-chosen')).toMatch(/@include showcase\.chosen;/);
        expect(block(panel, '.context-column--showcase')).toMatch(
            /\.context-header \{\s*padding: 0 0 6px;/
        );
    });

    it('ends the column on the old 7px handle and its 3px line', () => {
        const column = block(sidebar, '.context-panel--showcase {');
        expect(column).toMatch(/box-sizing: border-box;/);
        expect(column).toMatch(/background: transparent;/);
        const handle = block(column, '.resize-handle {');
        expect(handle).toMatch(/right: -7px;\s*width: 7px;/);
        const line = block(handle, '&::before');
        expect(line).toMatch(/inset: 0 2px;/);
        expect(line).toMatch(/border-radius: 3px;/);
        expect(line).toMatch(/background: var\(--app-separator, #24242e\);/);
        expect(block(handle, '&:hover::before')).toMatch(
            /background: var\(--app-iris-focus-ring, var\(--app-focus-ring\)\);/
        );
    });
});

/** WCAG relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5].map((start) => {
        const c = parseInt(hex.slice(start, start + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

/** `top` at `percent`% over an opaque `base`, as color-mix(in srgb) does. */
function mix(top: string, percent: number, base: string): string {
    return `#${[1, 3, 5]
        .map((start) =>
            Math.round(
                (parseInt(top.slice(start, start + 2), 16) * percent +
                    parseInt(base.slice(start, start + 2), 16) *
                        (100 - percent)) /
                    100
            )
                .toString(16)
                .padStart(2, '0')
        )
        .join('')}`;
}
