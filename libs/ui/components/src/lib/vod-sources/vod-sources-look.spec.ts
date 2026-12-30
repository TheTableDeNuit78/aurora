import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The sources list was still IPTVnator's: a frame inside the « ⋯ » menu's own,
// code lettering, a letter in a square, icons alone. Hugo, 19 Dec 2026 at
// 01:12: every screen of IPTVnator's is removed or made again. The reference is
// the old sheet's « Disponible sur N de tes comptes » (`.sourcesPanel`,
// notes/ecrans-ancien/fiche-film.md:428-432) and the « ⋯ » list it opens in.
// Compiled from the real stylesheets, from the workspace root.
const ROOT = process.cwd();
const LIB = resolve(ROOT, 'libs/ui/components/src/lib');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

function sheet(file: string): string {
    return compile(resolve(LIB, file), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    })
        .css.replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ');
}

/** Every declaration the rules naming exactly `selector` give it, by name. */
function declared(css: string, selector: string): Map<string, string> {
    const found = new Map<string, string>();
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!selectors.split(',').some((one) => one.trim() === selector)) {
            continue;
        }
        for (const line of body.split(';')) {
            const colon = line.indexOf(':');
            if (colon > 0) {
                found.set(
                    line.slice(0, colon).trim(),
                    line.slice(colon + 1).trim()
                );
            }
        }
    }
    return found;
}

const MENU = sheet('vod-sources/vod-sources-menu.component.scss');
const CHIP = sheet('vod-sources/vod-sources-chip.component.scss');
const ROW = sheet('vod-sources/vod-source-row.component.scss');
const COPY = sheet('vod-sources/vod-source-copy-row.component.scss');
const TAGS = sheet('vod-sources/vod-source-tag-list.component.scss');
const MORE = sheet('detail-ui/vod-more-menu.component.scss');

describe('the sources list — its look', () => {
    // The mobile app, 3.31 and 4.34: drawn as before, 48px under the finger.
    it('answers a finger over 48px, no two boxes meeting', () => {
        for (const [css, button] of [
            [ROW, '.source-row__action'],
            [COPY, '.copy-row__action'],
            [MENU, '.filter-chip'],
            [MENU, '.sources-menu__variants-toggle'],
        ] as const) {
            const [, touch = ''] = css.split(
                '@media (hover: none) and (pointer: coarse)'
            );
            expect(touch).toContain(`${button}::after`);
            expect(declared(css, button).get('position')).toBe('relative');
            expect(declared(css, `${button}::after`).get('height')).toBe(
                'max(100%, 48px)'
            );
        }
        // The film's name is not cut by how its copies were found.
        expect(declared(MENU, '.sources-menu__header').get('flex-wrap')).toBe(
            'wrap'
        );
        // Two lines of 28px chips.
        expect(declared(MENU, '.sources-menu__chips').get('row-gap')).toBe(
            '20px'
        );
        for (const [css, row] of [
            [ROW, '.source-row'],
            [COPY, '.copy-row'],
            [MENU, '.sources-menu__filter'],
            [MENU, '.sources-menu__footer'],
        ] as const)
            expect(declared(css, row).get('min-height')).toBe('48px');
    });

    it('draws no frame of its own: the list it opens in has one', () => {
        const menu = declared(MENU, '.sources-menu');
        expect(menu.get('display')).toBe('flex');
        for (const part of ['background', 'border', 'outline', 'box-shadow']) {
            expect(menu.has(part)).toBe(false);
        }
    });

    it('opens over the player in the same frame as in the « ⋯ » menu', () => {
        const panel = declared(CHIP, '.sources-chip__panel');
        const more = declared(MORE, '.more-menu');
        for (const part of [
            'padding',
            'border',
            'border-radius',
            'background',
            'box-shadow',
        ]) {
            expect(more.get(part)).toBeTruthy();
            expect(panel.get(part)).toBe(more.get(part));
        }
        // The little pointer is gone with the old frame.
        expect(CHIP).not.toContain('::after');
    });

    it('lays a source out as a row of that menu', () => {
        const row = declared(ROW, '.source-row');
        const item = declared(MORE, '.more-menu__item');
        for (const part of ['padding', 'border-radius']) {
            expect(row.get(part)).toBe(item.get(part));
        }
        expect(declared(ROW, '.source-row__name').get('font-size')).toBe(
            item.get('font-size')
        );
    });

    it('writes everything in the app’s own letters, never a code font', () => {
        for (const css of [MENU, CHIP, ROW, COPY, TAGS]) {
            expect(css).not.toMatch(/mono/i);
        }
    });

    // `--app-widget-border` is transparent in Aurora: a line drawn with it
    // shows nothing.
    it('draws its lines with the separator, which Aurora shows', () => {
        for (const css of [MENU, CHIP, ROW, COPY, TAGS]) {
            expect(css).not.toContain('--app-widget-border');
        }
        for (const [css, selector] of [
            [ROW, '.source-row__action'],
            [COPY, '.copy-row__action'],
            [TAGS, '.source-tag'],
            [MENU, '.filter-chip'],
        ]) {
            expect(declared(css, selector).get('border')).toBe(
                '1px solid var(--app-separator)'
            );
        }
    });

    it('puts the tags under the name where the row is narrow', () => {
        expect(declared(ROW, ':host').get('container-type')).toBe(
            'inline-size'
        );
        expect(ROW).toMatch(
            /@container \(max-width: 400px\) \{ \.source-row__info \{ flex-direction: column;/
        );
        // « disponible » goes to a line of its own rather than being cut.
        const narrow = ROW.slice(ROW.indexOf('@container'));
        expect(declared(narrow, '.source-row__tags').get('flex-wrap')).toBe(
            'wrap'
        );
        const chips = declared(MENU, '.sources-menu__chips');
        expect(chips.get('flex-wrap')).toBe('wrap');
    });

    it('shortens the name before it cuts a tag', () => {
        const wide = ROW.slice(0, ROW.indexOf('@container'));
        expect(declared(wide, '.source-row__tags').get('flex')).toBe(
            '0 0 auto'
        );
        expect(declared(wide, '.source-row__name-line').get('min-width')).toBe(
            '0'
        );
    });

    // The accent itself is 4.4:1 on its own tint: text needs 4.5.
    it('writes what is on in the accent made for text', () => {
        for (const [css, selector] of [
            [ROW, '.source-row__badge--live'],
            [COPY, '.copy-row__badge--live'],
            [ROW, '.source-row__action.is-active'],
            [MENU, '.filter-chip--on'],
        ]) {
            expect(declared(css, selector).get('color')).toBe(
                'var(--app-selection-text-color)'
            );
        }
    });
});
