import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import {
    firstScreenItems,
    LIST_ROW_GAP_PX,
    LIST_ROW_HEIGHT_PX,
    PHONE_MAX_WIDTH_PX,
    PHONE_TILE_HEIGHT_PX,
    TILE_GAP_PX,
    TILE_HEIGHT_PX,
    TILE_MIN_WIDTH_PX,
} from './grid-first-screen';

const { compile } = createRequire(
    resolve('node_modules/@angular/build/package.json')
)('sass') as { compile(path: string): { css: string } };

// The old live tile's programme bar (`.nnBarreFill`, direct.md:254-256,
// styles.css:3445-3450): filled with the iris itself, `--accent` #7c5cff —
// not the lighter #957bff Aurora gives its selection colour. Only Aurora
// declares the iris (`--app-iris-focus-ring`); the other themes keep their
// selection colour, as the home page's cards do (658b4ef0d).
describe('the live tiles, as the old ones', () => {
    const sheet = (name: string) =>
        readFileSync(join(__dirname, name), 'utf8').replace(/\r/g, '');
    const scss = sheet('grid-list-tiles.scss');
    const rule = (selector: string) =>
        new RegExp(`\\n\\s*\\${selector} \\{([^}]*)\\}`).exec(scss)?.[1] ?? '';

    it('fills the programme bar with the iris, 3px under its 6px gap', () => {
        expect(rule('.channel-tile-bar-fill')).toMatch(
            /background: var\(\s*--app-iris-focus-ring,\s*var\(--app-selection-color, #7c5cff\)\s*\);/
        );
        const bar = rule('.channel-tile-bar');
        expect(bar).toMatch(/height: 3px;/);
        expect(bar).toMatch(/margin-top: 6px;/);
        expect(bar).toMatch(/background: rgba\(238, 238, 242, 0\.1\);/);
    });

    // DEFAUT-LOGOS-SOMBRES-CASE-NOIRE (24 Dec 2026): France 3's black « 3 »
    // on the logo's black square could not be read. Hugo's choice (C674 D):
    // the square stays, a thin light line runs around the logo's shape.
    it.each([
        ['grid-list-tiles.scss', '.channel-tile-logo img'],
        ['grid-list-rows.scss', '.channel-row-logo img'],
    ])('draws a thin light line around a logo (%s)', (name, selector) => {
        const own = compile(join(__dirname, name))
            .css.split('}')
            .find((block) => block.split('{')[0].trim().endsWith(selector));
        expect(own).toContain('filter: drop-shadow(0 0 1px #fff);');
    });

    // 5-DIRECT-F5: Direct draws what the window holds before its first
    // picture; a size changed here alone would leave a hole at its bottom.
    it('counts the first screen with the sizes of the sheets', () => {
        for (const size of ['xsmall', 'small', 'large'] as const) {
            expect(scss).toContain(
                `:host-context([data-cover-size='${size}']) {\n    --live-tile-min-width: ${TILE_MIN_WIDTH_PX[size]}px;`
            );
        }
        expect(scss).toContain(
            `var(--live-tile-min-width, ${TILE_MIN_WIDTH_PX.medium}px)`
        );
        expect(scss).toContain(`gap: ${TILE_GAP_PX}px;`);
        expect(scss).toContain(`height: ${TILE_HEIGHT_PX}px;`);

        const rows = sheet('grid-list-rows.scss');
        expect(rows).toContain(`gap: ${LIST_ROW_GAP_PX}px 0;`);
        expect(rows).toContain(`height: ${LIST_ROW_HEIGHT_PX}px;`);

        const phone = sheet('grid-list-channels-phone.scss');
        expect(phone).toContain(`(max-width: ${PHONE_MAX_WIDTH_PX}px)`);
        expect(phone).toMatch(/__grid \{[^}]*gap: 0;/);
        expect(phone).toContain(`height: ${PHONE_TILE_HEIGHT_PX}px;`);
    });

    it.each([
        ['the startup window', 1264, 681, 'medium', false, 24],
        ['its very small tiles', 1264, 681, 'xsmall', false, 40],
        ['its large tiles', 1264, 681, 'large', false, 24],
        ['its list view', 1264, 681, 'medium', true, 11],
        ['a maximised 1920×1080 window', 1920, 1009, 'medium', false, 55],
        ['a phone held upright', 393, 851, 'medium', false, 12],
        ['a window narrower than a tile', 240, 681, 'medium', false, 10],
    ] as const)(
        'holds the tiles of %s',
        (_, innerWidth, innerHeight, size, listRows, held) => {
            expect(
                firstScreenItems({ innerWidth, innerHeight }, size, listRows)
            ).toBe(held);
        }
    );
});
