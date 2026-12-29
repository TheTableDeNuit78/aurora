import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The old Aurora's sheets, film and series alike (fiche-film.md « La rangée
// des boutons », fiche-serie.md:244-245): the action row is `.btn`
// rectangles of radius 9 — « Lire » on the prism, the 38 px star, the ghost
// « ⋯ ». September's Serie.html pills are out of date. The shared mixins stay
// pills: the dashboard hero still wears them. The title is the old Aurora's sheet h1,
// film and series alike: 30px, line-height 1.1 (`.detailMeta h1`,
// notes/ecrans-ancien/fiche-film.md and fiche-serie.md:205). The loading
// skeleton keeps the same shapes and the title's height.
// From the workspace root: the ESM runner has no `__dirname`.
const ROOT = process.cwd();
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

/**
 * The declarations of one block, up to its first nested or closing brace.
 * Sass interpolations (`#{$x}`) read as `#[$x]`, so their braces do not cut it.
 */
function block(source: string, opening: string): string {
    const start = source.indexOf(opening);
    expect(start).toBeGreaterThanOrEqual(0);
    const body = source
        .slice(start + opening.length)
        .replace(/#\{([^{}]*)\}/g, '#[$1]');
    return body.slice(0, body.search(/[{}]/));
}

describe('detail action row shapes', () => {
    const mixins = read('libs/ui/styles/_detail-view-actions.scss');

    it.each(['@mixin light-primary-button {', '@mixin ghost-text-button {'])(
        '%s is a pill',
        (opening) => {
            expect(block(mixins, opening)).toMatch(/border-radius:\s*999px;/);
        }
    );

    it.each([
        [
            'libs/ui/components/src/lib/detail-ui/detail-action-button.component.scss',
            '.play-btn {',
        ],
        [
            'libs/ui/components/src/lib/detail-ui/detail-icon-button.component.scss',
            '.icon-btn {',
        ],
        [
            'libs/ui/components/src/lib/detail-ui/vod-more-menu.component.scss',
            '.more-trigger {',
        ],
    ])('%s %s is the old sheet’s radius-9 rectangle', (file, opening) => {
        expect(block(read(file), opening)).toMatch(/border-radius:\s*9px;/);
    });

    it('sizes the row as the old sheet: « Lire » 8px 13px, the star 38 px, « ⋯ » 8px 10px', () => {
        const action = read(
            'libs/ui/components/src/lib/detail-ui/detail-action-button.component.scss'
        );
        expect(block(action, '.play-btn {')).toMatch(/padding:\s*8px 13px;/);
        expect(block(action, '.play-btn {')).toMatch(/font-size:\s*14px;/);
        expect(block(action, '&--secondary {')).toMatch(/padding:\s*8px 13px;/);
        const icon = read(
            'libs/ui/components/src/lib/detail-ui/detail-icon-button.component.scss'
        );
        expect(block(icon, '.icon-btn {')).toMatch(/width:\s*38px;/);
        expect(block(icon, '.icon-btn {')).toMatch(/height:\s*38px;/);
        const more = read(
            'libs/ui/components/src/lib/detail-ui/vod-more-menu.component.scss'
        );
        expect(block(more, '.more-trigger {')).toMatch(/padding:\s*8px 10px;/);
    });

    // 4.2 h (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »): the
    // film's « Lire » has a 16 px icon (fiche-film.md:82), the series
    // season row's « Reprendre E04 » a 15 px one (fiche-serie.md:49, 313).
    it('draws « Lire »’s icon at 16 px, and at 15 in a series’ season row', () => {
        const action = read(
            'libs/ui/components/src/lib/detail-ui/detail-action-button.component.scss'
        );
        const icon = block(action, 'mat-icon {');
        for (const property of [
            'width',
            'height',
            'font-size',
            'line-height',
        ]) {
            expect(icon).toMatch(
                new RegExp(
                    `${property}:\\s*var\\(--detail-action-icon, 16px\\);`
                )
            );
        }
        // The secondary (« Bande-annonce », « Télécharger ») keeps its own
        // 16 px icon, in a series' row too.
        const secondary = action.slice(action.indexOf('&--secondary {'));
        expect(block(secondary, 'mat-icon {')).toMatch(/font-size:\s*16px;/);
        const season = read(
            'libs/ui/components/src/lib/season-container/season-container.component.scss'
        );
        expect(block(season, '.season-actions {')).toMatch(
            /--detail-action-icon:\s*15px;/
        );
    });

    // The old sheet's motion (fiche-film.md § 5, styles.css:1720-1731 and
    // 3097): a `.btn` — « Bande-annonce », « Télécharger », the ghost « ⋯ » —
    // fades its ground and line and presses 1 px in, all in 130 ms; the star
    // `.favBtn` fades its opacity only, so its hover grey comes at once.
    describe('motion', () => {
        const action = read(
            'libs/ui/components/src/lib/detail-ui/detail-action-button.component.scss'
        );
        const more = read(
            'libs/ui/components/src/lib/detail-ui/vod-more-menu.component.scss'
        );
        const icon = read(
            'libs/ui/components/src/lib/detail-ui/detail-icon-button.component.scss'
        );
        const plainButton =
            /transition:\s*background-color 130ms ease,\s*border-color 130ms ease,\s*transform 130ms ease;/;

        it('fades a plain button’s hover and press in 130 ms, as the old `.btn`', () => {
            expect(block(action, '&--secondary {')).toMatch(plainButton);
            expect(block(more, '.more-trigger {')).toMatch(plainButton);
        });

        it('presses the « ⋯ » 1 px in, as the old `.btn:active`', () => {
            expect(block(more, '&:active:not(:disabled) {')).toMatch(
                /transform:\s*translateY\(1px\);/
            );
        });

        // 4.2 g (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »):
        // « Lire » and « Télécharger » are both `.play-btn`, which takes the
        // light primary's press (IPTVnator's mixin, kept).
        it('presses « Lire » and « Télécharger » 1 px in, as the old `.btn:active`', () => {
            expect(block(action, '.play-btn {')).toMatch(
                /@include actions\.light-primary-button;/
            );
            const primary = mixins.slice(
                mixins.indexOf('@mixin light-primary-button {')
            );
            expect(block(primary, '&:active:not(:disabled) {')).toMatch(
                /transform:\s*translateY\(1px\);/
            );
        });

        it('turns the star’s hover on at once: the old `.favBtn` fades its opacity only', () => {
            expect(block(icon, '.icon-btn {')).toMatch(
                /transition:\s*opacity 130ms ease -16ms;/
            );
        });
    });

    describe('content hero', () => {
        const hero = read(
            'libs/ui/components/src/lib/content-hero/content-hero.component.scss'
        );

        it('sizes the title at the old sheet’s 30px, and its skeleton from the same size', () => {
            expect(hero).toMatch(/\$title-size:\s*30px;/);
            expect(hero).toMatch(/\$title-leading:\s*1\.1;/);
            // The heading holds the h1 and « (2026) »: both take its size.
            expect(block(hero, '&__heading {')).toMatch(
                /font-size:\s*\$title-size;[\s\S]*line-height:\s*\$title-leading;/
            );
            expect(block(hero, '&--title {')).toMatch(
                /height:\s*calc\(#\[\$title-size\]\s*\*\s*#\[\$title-leading\]\);/
            );
        });

        it('gives the skeleton the row its shapes', () => {
            expect(block(hero, '&--primary {')).toMatch(
                /border-radius:\s*9px;/
            );
            expect(block(hero, '&--primary {')).toMatch(/height:\s*39px;/);
            expect(block(hero, '&--icon-button {')).toMatch(
                /border-radius:\s*9px;/
            );
            expect(block(hero, '&--icon-button {')).toMatch(/width:\s*38px;/);
        });
    });
});
