import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The old live tile's programme bar (`.nnBarreFill`, direct.md:254-256,
// styles.css:3445-3450): filled with the iris itself, `--accent` #7c5cff —
// not the lighter #957bff Aurora gives its selection colour. Only Aurora
// declares the iris (`--app-iris-focus-ring`); the other themes keep their
// selection colour, as the home page's cards do (658b4ef0d).
describe('the live tiles, as the old ones', () => {
    const scss = readFileSync(join(__dirname, 'grid-list-tiles.scss'), 'utf8');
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
});
