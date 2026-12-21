import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// Films' cards on a phone held upright (T-CATALOGUE-B; Hugo, 7 Dec 2026 at
// 21:10, #2184: « termine aussi toute la maquette du téléphone »): three
// columns, the rating and « VU » top right; the name under the poster and the
// language bottom right, as the PC (4-C265A).
// Only inside the shell's phone query (`TOUCH_PHONE_MEDIA`), in a sheet of its
// own loaded last; the PC's sheets keep no phone block. Compiled from the real
// stylesheets, as `content-hero.phone.spec.ts`.
const ROOT = process.cwd();
const DIR = resolve(ROOT, 'libs/portal/shared/ui/src/lib/components/grid-list');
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
    /@media\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*699px\)\s*\{/;

const read = (sheet: string) =>
    compile(resolve(DIR, sheet), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');

/** Every declaration of the rules of `css` whose selector ends with `tail`. */
function declarations(css: string, tail: string): string {
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selectors]) =>
            selectors.split(',').some((s) => s.trim().endsWith(tail))
        )
        .map(([, , body]) => body.replace(/\s+/g, ' ').trim())
        .join(' ');
}

const css = read('grid-list-phone.scss');
const AURORA = ':host.grid-list--aurora:not(.grid-list--rows)';

describe('GridListComponent — Films’ cards on a phone held upright', () => {
    // After every PC sheet; only Direct's channel rows (T-TEL-CHAINES), also
    // a phone's own, come after it.
    it('is loaded after the PC’s sheets, all of it inside the phone query', () => {
        const component = readFileSync(
            resolve(DIR, 'grid-list.component.ts'),
            'utf8'
        );
        expect(component).toMatch(
            /'\.\/grid-list-rows\.scss',\s*(\/\/[^\n]*\n\s*)+'\.\/grid-list-phone\.scss',\s*'\.\/grid-list-channels-phone\.scss',?\s*\]/
        );
        expect(css.trim().search(PHONE_MEDIA)).toBe(0);
        expect(css.trim().endsWith('}')).toBe(true);
        for (const pc of [
            'grid-list.component.scss',
            'grid-list-aurora.scss',
            'grid-list-rows.scss',
        ]) {
            expect(read(pc).search(PHONE_MEDIA)).toBe(-1);
        }
    });

    it('lays three columns at least 104px wide, 14px by 10px apart', () => {
        const grid = declarations(css, `${AURORA} .grid-list__grid`);
        expect(grid).toContain(
            'grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));'
        );
        expect(grid).toContain('gap: 14px 10px;');
    });

    // 4-C265A (Hugo, 1 Dec 2026 at 12:29, #1496: « Le choix 265A » — « comme
    // le PC : titre dessous, langue en bas à droite, sur toutes les pages des
    // maquettes »): the PC's sheet draws the name under the poster and the
    // language on its bottom right; the phone's moves neither, nor shades the
    // poster for a name no longer on it.
    it('leaves the name under the poster and the language bottom right, as the PC', () => {
        for (const tail of [
            'mat-card-actions',
            '.title',
            '.card-thumbnail-container::after',
            '.grid-card-language',
        ]) {
            expect(declarations(css, tail)).toBe('');
        }
        const pc = read('grid-list-aurora.scss');
        expect(declarations(pc, '.grid-card-language')).toContain(
            'bottom: 6px;'
        );
        expect(declarations(pc, '.grid-card-language')).toContain(
            'right: 6px;'
        );
        expect(declarations(pc, 'mat-card mat-card-actions')).toContain(
            'display: block;'
        );
        expect(declarations(pc, 'mat-card mat-card-actions')).not.toContain(
            'position: absolute;'
        );
    });

    it('sizes a card left unpainted as the poster and two lines of name', () => {
        expect(
            declarations(css, `${AURORA} .grid-list__grid mat-card`)
        ).toContain('contain-intrinsic-size: auto 210px;');
    });

    it('puts the rating and « VU » top right', () => {
        expect(declarations(css, '.grid-card-seen')).toContain('right: 8px;');
        expect(
            declarations(css, 'mat-card:has(> .rating) .grid-card-seen')
        ).toContain('top: 32px;');
    });

    it('leaves out the hover veil, the quality tags and the card’s star', () => {
        expect(declarations(css, '.grid-card-fav-zone')).toContain(
            'display: none;'
        );
        expect(declarations(css, '.grid-card-tags')).toContain(
            'display: none;'
        );
        expect(declarations(css, '.grid-card-overlay')).toContain(
            'display: none;'
        );
    });
});
