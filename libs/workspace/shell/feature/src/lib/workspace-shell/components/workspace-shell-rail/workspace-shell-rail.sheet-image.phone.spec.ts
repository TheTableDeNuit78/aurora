import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 3R-TEL-ENTETE-2-F5: on a phone held upright, a sheet runs under the bar,
// which lies on its image as the mock-up's `.entete.sur-image`
// (`notes/maquettes-appareils/maquettes/appareils.css:146-152`): a shade on
// the bar's own height, `rgba(0,0,0,.55)` to nothing, and its rounds in
// glass (`.rond.verre`, :170). Only on a sheet (the shell's
// `sheet-under-bar`): the home page and the PC keep theirs.
const PHONE =
    '@media (hover: none) and (pointer: coarse) and (max-width: 699px)';

/** The block opened by `head`, its braces balanced. */
function block(source: string, head: string): string {
    const start = source.indexOf(`${head} {`);
    expect(start).toBeGreaterThan(-1);
    let depth = 0;
    for (let i = source.indexOf('{', start); i < source.length; i++) {
        if (source[i] === '{') depth++;
        if (source[i] === '}' && --depth === 0) {
            return source.slice(start, i + 1);
        }
    }
    return '';
}

/** A stylesheet, its line ends as one (a checkout may write CRLF). */
const sheet = (path: string) =>
    readFileSync(resolve(__dirname, path), 'utf8').replace(/\r\n/g, '\n');

const rail = sheet('workspace-shell-rail.component.scss');
const header = sheet(
    '../workspace-shell-header/workspace-shell-header.component.scss'
);

describe('the bar on a sheet’s image, on a phone held upright (3R-TEL-ENTETE-2-F5)', () => {
    const phone = block(rail, PHONE);

    it('shades its own height as the mock-up, the shape kept while it fades out', () => {
        expect(phone).toMatch(
            /:host-context\(\.sheet-under-bar\) \.app-rail::before \{\s*inset: 0;\s*background: linear-gradient\(\s*180deg,\s*rgba\(0, 0, 0, 0\.55\),\s*rgba\(0, 0, 0, 0\)\s*\);\s*\}/
        );
        // Shown, as the PC's veil, only while the image is under it.
        expect(block(rail, '    &.is-over-showcase')).toMatch(
            /&::before \{\s*opacity: 1;/
        );
        // The PC's veil, 60px past the bar, is untouched.
        expect(block(rail, '    &::before')).toMatch(/inset: 0 0 -60px 0;/);
    });

    it('lends its rounds the glass while it lies on the image, and only then', () => {
        expect(phone).toMatch(
            /:host-context\(\.sheet-under-bar\) \.app-rail\.is-over-showcase \{\s*--bar-round-bg: rgba\(12, 12, 18, 0\.55\);\s*--bar-round-line: rgba\(255, 255, 255, 0\.2\);\s*--bar-round-filter: blur\(8px\);\s*\}/
        );
        // Nowhere else are they set: elsewhere the rounds keep their surface.
        expect(rail.match(/--bar-round-(bg|line|filter):/g)).toHaveLength(3);
        expect(header).not.toMatch(/--bar-round-(bg|line|filter):/);
    });

    it('draws every round of the bar from them, its surface and line as before', () => {
        const glass =
            /border: 1px solid var\(--bar-round-line, #2a2a36\);\s*background: var\(--bar-round-bg, #16161f\);\s*backdrop-filter: var\(--bar-round-filter, none\);/;
        // The rail's rounds (the star, Settings)…
        expect(block(phone, '    .app-rail .bar-round')).toMatch(glass);
        // …and the header's (the magnifier, the drawer's toggle, Back).
        const headerPhone = block(header, PHONE);
        expect(
            block(headerPhone, '    .bar-round,\n    .context-drawer-toggle')
        ).toMatch(glass);
        expect(
            block(headerPhone, '    .header-back,\n    .header-back--yields')
        ).toMatch(
            /border-color: var\(--bar-round-line, #2a2a36\);\s*border-radius: 50%;\s*background: var\(--bar-round-bg, #16161f\);\s*backdrop-filter: var\(--bar-round-filter, none\);/
        );
    });
});
