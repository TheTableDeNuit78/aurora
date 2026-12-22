import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// Favourites' « Tout » on a phone held upright (T-TEL-FAVORIS; Hugo, 7 Dec
// 2026 at 21:10, #2184: « termine aussi toute la maquette du téléphone »):
// the mock's 16px gutter and family heads; the films and series on Films'
// phone posters — three columns, the name on the foot, the language top left,
// the lit star in a 30px round top right; the channels 2px apart. Only inside
// the shell's phone query (`TOUCH_PHONE_MEDIA`), in a sheet of its own loaded
// last; the PC's sheet keeps no phone block. Compiled from the real
// stylesheets, as `grid-list-phone.spec.ts`.
const ROOT = process.cwd();
const DIR = resolve(
    ROOT,
    'libs/portal/shared/ui/src/lib/components/unified-collection'
);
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

/** The top-level blocks of `css`: each one's prelude and its body. */
function blocks(css: string): { prelude: string; body: string }[] {
    const found: { prelude: string; body: string }[] = [];
    let depth = 0;
    let start = 0;
    let open = 0;
    for (let i = 0; i < css.length; i++) {
        if (css[i] === '{') {
            if (depth === 0) open = i;
            depth++;
        } else if (css[i] === '}') {
            depth--;
            if (depth === 0) {
                found.push({
                    prelude: css.slice(start, open).trim(),
                    body: css.slice(open + 1, i),
                });
                start = i + 1;
            }
        }
    }
    return found;
}

const inPhoneQuery = ({ prelude }: { prelude: string }) =>
    PHONE_MEDIA.test(`${prelude} {`);

/** Every declaration of the rules of `css` whose selector ends with `tail`. */
function declarations(css: string, tail: string): string {
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selectors]) =>
            selectors.split(',').some((s) => s.trim().endsWith(tail))
        )
        .map(([, , body]) => body.replace(/\s+/g, ' ').trim())
        .join(' ');
}

const css = read('unified-favorites-families-phone.scss');
/** The rules inside the phone query, and only them. */
const phone = blocks(css)
    .filter(inPhoneQuery)
    .map(({ body }) => body)
    .join('\n');
const CARD = '.fav-family__covers app-content-card.content-card--aurora';

describe('UnifiedFavoritesFamiliesComponent — « Tout » on a phone held upright', () => {
    it('is loaded last, all of it inside the phone query', () => {
        const component = readFileSync(
            resolve(DIR, 'unified-favorites-families.component.ts'),
            'utf8'
        );
        expect(component).toMatch(
            /'\.\/unified-favorites-families\.component\.scss',\s*\/\/[^\n]*\n\s*'\.\/unified-favorites-families-phone\.scss',?\s*\]/
        );
        expect(blocks(css).filter(inPhoneQuery)).toHaveLength(1);
        expect(
            blocks(css)
                .filter((block) => !inPhoneQuery(block))
                .map(({ prelude }) => prelude)
        ).toEqual([]);
        expect(
            read('unified-favorites-families.component.scss').search(
                PHONE_MEDIA
            )
        ).toBe(-1);
    });

    it('reaches into the grid and the cards only from the families', () => {
        const deep = [...phone.matchAll(/([^{}]+)\{[^{}]*\}/g)]
            .map(([, selectors]) => selectors)
            .join(',')
            .split(',')
            .map((selector) => selector.trim())
            .filter((selector) => selector.includes('::ng-deep'));
        expect(deep.length).toBeGreaterThan(0);
        for (const selector of deep) {
            expect(selector.startsWith(':host ::ng-deep ')).toBe(true);
        }
    });

    it('gives the page the mock’s 16px gutter', () => {
        const host = declarations(phone, ':host');
        expect(host).toContain('padding-right: 16px;');
        expect(host).toContain('padding-left: 16px;');
    });

    it('heads each family as the mock’s rows: 24px above, 12px under', () => {
        expect(declarations(phone, '.fav-family')).toContain(
            'padding-top: 24px;'
        );
        expect(declarations(phone, '.fav-family__head')).toContain(
            'margin: 0 0 12px;'
        );
        const title = declarations(phone, '.fav-family__title');
        expect(title).toContain('font-size: 18px;');
        expect(title).toContain('font-weight: 700;');
        expect(title).toContain('text-overflow: ellipsis;');
        for (const dim of ['.fav-family__count', '.fav-family__note']) {
            expect(declarations(phone, dim)).toContain('font-size: 13px;');
            expect(declarations(phone, dim)).toContain('color: #6f6f7d;');
        }
    });

    it('leaves only the next family’s 24px under the channels', () => {
        expect(
            declarations(phone, '.fav-family--channels app-grid-list')
        ).toContain('margin-bottom: 0;');
    });

    // 3R-TEL-FAVORIS-TRAIT-F5: Direct draws a line between two channel rows
    // (`direct.html:53-54`), the Favourites none (`favoris.html`).
    it('draws no line between two channel rows', () => {
        expect(
            declarations(phone, '.fav-family--channels app-grid-list')
        ).toContain('--grid-row-line: transparent;');
    });

    it('lays the films and series three across, 14px by 10px apart', () => {
        const covers = declarations(phone, '.fav-family__covers');
        expect(covers).toContain('minmax(104px, 1fr)');
        expect(covers).toContain(
            'grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));'
        );
        expect(covers).toContain('gap: 14px 10px;');
    });

    it('writes the name on the poster’s foot, three lines at most', () => {
        const info = declarations(phone, `${CARD} .content-card .card-info`);
        expect(info).toContain('position: absolute;');
        expect(info).toContain('bottom: 1px;');
        const name = declarations(phone, '.card-info h3');
        expect(name).toContain('-webkit-line-clamp: 3;');
        expect(name).toContain('font-size: 14px;');
        expect(name).toContain('font-weight: 700;');
        const shade = declarations(phone, '.thumbnail-wrapper::after');
        expect(shade).toContain('linear-gradient(');
        expect(shade).toContain('45%');
        expect(shade).toContain('position: absolute;');
    });

    it('keeps an unavailable favourite’s word readable on the poster', () => {
        const word = declarations(phone, '.card-info .date-info');
        expect(word).toContain('color: #fff;');
        expect(word).toContain('opacity: 1;');
        expect(word).toContain('background: rgba(0, 0, 0, 0.62);');
    });

    it('puts the language top left, 8px in', () => {
        const language = declarations(phone, '.content-card__language');
        expect(language).toContain('top: 8px;');
        expect(language).toContain('left: 8px;');
        expect(language).toContain('right: auto;');
        expect(language).toContain('bottom: auto;');
    });

    it('draws the lit star in a 30px glass round, top right', () => {
        const star = declarations(phone, '.content-card__fav');
        expect(star).toContain('width: 30px;');
        expect(star).toContain('border-radius: 50%;');
        expect(star).toContain('top: 5px;');
        expect(star).toContain('right: 5px;');
        expect(star).toContain('bottom: auto;');
        expect(star).toContain('left: auto;');
        expect(star).toContain('backdrop-filter: blur(8px);');
        expect(declarations(phone, '.content-card__fav mat-icon')).toContain(
            'color: #f5b941;'
        );
    });

    it('leaves out the hover: neither the veil nor the lift', () => {
        expect(declarations(phone, '.content-card__veil')).toContain(
            'display: none;'
        );
        expect(
            declarations(
                phone,
                '.content-card:hover .content-card__activation .thumbnail-wrapper'
            )
        ).toContain('transform: none;');
        expect(
            declarations(phone, '.content-card:hover .content-card__fav-zone')
        ).toContain('transform: none;');
    });
});
