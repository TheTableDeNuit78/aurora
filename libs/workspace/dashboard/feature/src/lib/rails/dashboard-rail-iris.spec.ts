import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The old home cards take the old Aurora's iris (`--accent`, #7c5cff) when
// hovered: an edge at 60 % (`.mediaCard:hover .poster`), the glow
// `--accent-glow` (rgba(124, 92, 255, 0.45)), the resume card's edge
// (`.resumeCard:hover .poster`, accueil.md § « Les cartes de l'Accueil ») and
// the pressed scrollbar thumb (accueil.md § « Focus, barre de défilement »).
// Aurora's selection colour is its lighter text iris (#957bff), so those
// places read the iris only Aurora declares, `--app-iris-focus-ring`; every
// other theme falls back on its selection colour, unchanged.
// Read with LF line ends: a Windows checkout (`core.autocrlf`) has CRLF, and
// the blocks below are found by their text.
const rail = readFileSync(
    resolve(__dirname, 'dashboard-rail.component.scss'),
    'utf8'
).replace(/\r\n/g, '\n');

/** The text of the block that opens after `start`, braces balanced. */
function block(source: string, start: string): string {
    const at = source.indexOf(start);
    if (at < 0) return '';
    let depth = 0;
    const open = source.indexOf('{', at + start.length - 1);
    for (let i = open; i < source.length; i++) {
        if (source[i] === '{') depth++;
        if (source[i] === '}' && --depth === 0) return source.slice(at, i + 1);
    }
    return '';
}

describe('dashboard rail iris accents', () => {
    it('declares the iris once, Aurora’s own before the selection colour', () => {
        expect(rail).toContain(
            '$iris: var(--app-iris-focus-ring, var(--app-selection-color, #7c5cff));'
        );
    });

    it('edges and glows a hovered card with the old iris', () => {
        const hover = block(
            rail,
            "&#{at-rest.hover('.rail__card')},\n    &:has(.rail__card-link:focus-visible) {"
        );

        expect(hover).toMatch(
            /border-color: color-mix\(\s*in srgb,\s*\$iris 60%,/
        );
        expect(hover).toMatch(
            /color-mix\(\s*in srgb,\s*\$iris 45%,\s*transparent\s*\)/
        );
    });

    it('edges a hovered resume card with the old iris', () => {
        const resume = block(
            rail,
            ".rail__card#{at-rest.hover('.rail__card')} .rail__art,\n    .rail__card:has"
        );

        expect(resume).toContain('border-color: $iris;');
    });

    it('fills the pressed scrollbar thumb with the old iris', () => {
        const thumb = block(rail, '&::-webkit-scrollbar-thumb {');

        expect(block(thumb, '&:active {')).toContain(
            '@include page-scrollbar.thumb($iris);'
        );
        // Never a background, at rest and hovered too (`_page-scrollbar.scss`).
        expect(thumb).not.toContain('background');
        expect(thumb.match(/@include page-scrollbar\.thumb\(/g)).toHaveLength(
            3
        );
    });

    it('leaves no iris fallback behind the lighter selection colour', () => {
        const uses = rail.match(/var\(--app-selection-color, #7c5cff\)/g) ?? [];

        // The one inside `$iris` itself.
        expect(uses).toHaveLength(1);
    });
});
