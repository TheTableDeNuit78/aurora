import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The rows under the old Aurora's sheet (notes/ecrans-ancien/fiche-film.md
// « Les rangées « Saga » et « Titres similaires » »): on the page's own gutter,
// 28 px apart; a 15 px title 12 px above the cards; 132 px cards (`.rowItem`),
// their poster 132 × 198 with radius 14 and the #24242e line, the title 13 px
// on two lines at most, the year 12 px.
// From the workspace root: the ESM runner has no `__dirname`.
const ROOT = process.cwd();
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');
const UI = 'libs/ui/components/src/lib';

/**
 * The declarations of one block, up to its first nested or closing brace: the
 * line that opens it alone, not a selector list (`.a,\n.b {`) nor a nested
 * `&:hover .b {`.
 */
function block(source: string, opening: string): string {
    const lines = source.split('\n');
    const start = lines.findIndex(
        (line, index) =>
            line.trim() === opening &&
            !(lines[index - 1] ?? '').trimEnd().endsWith(',')
    );
    expect(start).toBeGreaterThanOrEqual(0);
    const body = lines.slice(start + 1).join('\n');
    return body.slice(0, body.search(/[{}]/));
}

describe('the rows under a sheet', () => {
    const shell = read(
        `${UI}/portal-detail-shell/portal-detail-shell.component.scss`
    );

    it('share the head’s gutter, one source for both', () => {
        expect(block(shell, ':host {')).toMatch(
            /--detail-gutter:\s*clamp\(24px, 4\.2vw, 100px\);/
        );
        expect(
            read(`${UI}/content-hero/content-hero.component.scss`)
        ).not.toMatch(/--detail-gutter:/);
        const extras = block(shell, '.shell__extras {');
        expect(extras).toMatch(/padding:\s*0 var\(--detail-gutter\) 24px;/);
        expect(extras).not.toMatch(/max-width/);
    });

    it('stand 28 px apart', () => {
        expect(block(shell, '::ng-deep > [detail-extras] {')).toMatch(
            /gap:\s*28px;/
        );
    });

    // 4.4 point 7 (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »):
    // under a series' episodes, the old `.relatedRow`'s own 28 px
    // (fiche-serie.md:84, 112, 414) — not IPTVnator's 56.
    it('stand 28 px under a series’ episodes too', () => {
        expect(
            block(shell, '.shell__episodes:not(:empty) ~ .shell__extras {')
        ).toMatch(/margin-top:\s*28px;/);
    });

    it('title themselves at 15 px, 12 px above the cards', () => {
        const header = read(
            `${UI}/detail-ui/detail-section-header.component.scss`
        );
        expect(block(header, ':host {')).toMatch(/margin-bottom:\s*12px;/);
        expect(block(header, ':host {')).not.toMatch(/min-height/);
        const title = block(header, '.section-header__title {');
        expect(title).toMatch(/font-size:\s*15px;/);
        expect(title).toMatch(/font-weight:\s*600;/);
        expect(title).toMatch(/letter-spacing:\s*-0\.01em;/);
        expect(title).toMatch(/line-height:\s*1\.5;/);
    });

    describe('« Titres similaires »', () => {
        const similar = read(`${UI}/detail-ui/similar-rail.component.scss`);

        it('lays 132 px cards', () => {
            const card = block(similar, '.similar-card {');
            expect(card).toMatch(/flex:\s*0 0 132px;/);
            expect(card).toMatch(/width:\s*132px;/);
            expect(card).toMatch(/gap:\s*0;/);
        });

        it('draws the poster 132 × 198, radius 14, with its line and no zoom', () => {
            const poster = block(similar, '.similar-card__poster {');
            expect(poster).toMatch(/width:\s*132px;/);
            expect(poster).toMatch(/aspect-ratio:\s*2 \/ 3;/);
            expect(poster).toMatch(/border-radius:\s*14px;/);
            expect(poster).toMatch(
                /border:\s*1px solid var\(--app-separator, #24242e\);/
            );
            expect(poster).toMatch(/margin-bottom:\s*0;/);
            expect(similar).not.toMatch(/scale\(/);
        });

        it('writes the title on two lines at most, the year 12 px', () => {
            const title = block(similar, '.similar-card__title {');
            expect(title).toMatch(/font-size:\s*13px;/);
            expect(title).toMatch(/line-height:\s*1\.35;/);
            expect(title).toMatch(/-webkit-line-clamp:\s*2;/);
            expect(title).not.toMatch(/white-space:\s*nowrap/);
            const year = block(similar, '.similar-card__year {');
            expect(year).toMatch(/font-size:\s*12px;/);
            expect(year).toMatch(/line-height:\s*1\.5;/);
        });
    });
});
