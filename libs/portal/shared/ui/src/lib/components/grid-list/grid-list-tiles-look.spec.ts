import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

    // 5-MOLETTE-TUILES-DU-DIRECT-F3: on its first way down,
    // Direct lost twice as many pictures with the dots beating.
    it('beats three times when the page opens, no more once its list has moved', () => {
        expect(rule('.channel-tile-live-dot')).toMatch(
            /animation: channel-tile-pulse 1\.6s ease-in-out 3;/
        );
        expect(scss).toMatch(
            /\n:host-context\(\.has-scrolled\)\.grid-list--tiles \.channel-tile-live-dot \{\n\s*animation: none;\n\}/
        );
    });

    // 5-DIRECT-1RE-TUILE-SOULEVEE-190MS-F8: a tile that slides by `transform`
    // is painted apart, and its drawings were prepared under the mouse.
    it('lifts the tile under the mouse by its place, never apart from its list', () => {
        const tile =
            /\n {4}\.grid-list__grid mat-card\.grid-card--tile \{\n([\s\S]*?)\n {4}\}\n/.exec(
                scss
            )?.[1] ?? '';
        // A tile at rest has its place too: from `auto`, it would jump.
        expect(tile).toMatch(
            /\btop: 0;\s*transition:\s*background-color 130ms \$ease,\s*top 220ms \$ease;/
        );
        // `transform: none` too: every card of a grid lifts by it otherwise.
        expect(tile).toMatch(
            /hover\('\.mat-mdc-card'\)\} \{\s*top: -2px;[^}]*transform: none;/
        );
        expect(tile).not.toMatch(/translate|will-change/);
        // Without animations, the tile under the mouse stays where it is.
        expect(tile).toMatch(
            /reduce\) \{\s*transition: none;\s*&#\{at-rest\.hover\('\.mat-mdc-card'\)\} \{\s*top: 0;/
        );
        // A finger that stays on a row lifts nothing.
        expect(sheet('grid-list-channels-phone.scss')).toMatch(
            /&:hover \{\s*top: 0;/
        );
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
