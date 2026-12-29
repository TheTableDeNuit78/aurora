import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The sheet's head on a phone held upright (Hugo, 7 Dec 2026 at 17:47: « je
// veux bien la maquette du téléphone »; 19:53, #2170: « fait les autres
// ecrans de telephone »): the artwork on top, the poster back at 100 px with
// the title beside it, then the chips, the summary cut at 3 lines with
// « Plus », the credits and the buttons, four to a row. Only inside the
// shell's phone query (`TOUCH_PHONE_MEDIA`), in a sheet of its own loaded
// after the PC's, which stays as it is. Compiled from the real stylesheets,
// as `content-hero.under-bar.spec.ts`.
const ROOT = process.cwd();
const DIR = resolve(ROOT, 'libs/ui/components/src/lib/content-hero');
const SHEET = resolve(DIR, 'content-hero.phone.scss');
const PC_SHEET = resolve(DIR, 'content-hero.component.scss');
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
    /@media\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*699px\)\s*\{/g;

/** The phone blocks' insides, and the rest of the sheet, by balanced braces. */
function split(css: string): { phone: string; outside: string } {
    let phone = '';
    let outside = '';
    let from = 0;
    for (const match of css.matchAll(PHONE_MEDIA)) {
        const start = match.index ?? 0;
        if (start < from) continue;
        outside += css.slice(from, start);
        let depth = 1;
        let end = start + match[0].length;
        for (; end < css.length && depth > 0; end++) {
            if (css[end] === '{') depth++;
            if (css[end] === '}') depth--;
        }
        phone += css.slice(start + match[0].length, end - 1) + '\n';
        from = end;
    }
    return { phone, outside: outside + css.slice(from) };
}

/** Every declaration of the rules of `css` that name exactly `selector`. */
function declarations(css: string, selector: string): string {
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selectors]) =>
            selectors
                .split(',')
                .map((s) => s.trim())
                .includes(selector)
        )
        .map(([, , body]) => body.replace(/\s+/g, ' ').trim())
        .join(' ');
}

const read = (sheet: string) =>
    compile(sheet, {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');
const css = read(SHEET);
const pc = read(PC_SHEET);
const f = { phone: split(css).phone, outside: split(pc).outside };
const phone = (sheet: typeof f, selector: string) =>
    declarations(sheet.phone, selector);
const outside = (sheet: typeof f, selector: string) =>
    declarations(sheet.outside, selector);

describe('ContentHeroComponent — on a phone held upright', () => {
    it('brings the poster back beside the title, the details laid flat under them', () => {
        expect(phone(f, '.hero__content')).toContain(
            'grid-template-columns: 100px minmax(0, 1fr);'
        );
        expect(phone(f, '.poster')).toContain('display: block;');
        expect(phone(f, '.details')).toContain('display: contents;');
        // Only after the PC's narrow-column rule, which hides the poster, can
        // the phone's bring it back: of two equal selectors, the later wins.
        expect(pc).toContain('@container detail');
        const component = readFileSync(
            resolve(DIR, 'content-hero.component.ts'),
            'utf8'
        );
        expect(component).toMatch(
            /styleUrls:\s*\[\s*'\.\/content-hero\.component\.scss',\s*'\.\/content-hero\.phone\.scss',?\s*\]/
        );
        // The whole phone block is in its sheet, none left in the PC's.
        expect(css.search(PHONE_MEDIA)).toBeGreaterThan(-1);
        expect(pc.search(PHONE_MEDIA)).toBe(-1);
    });

    it('cuts the summary at 3 lines, opens it whole, and says « Plus » in its own case', () => {
        expect(phone(f, '.details__description')).toContain(
            '-webkit-line-clamp: 3;'
        );
        expect(phone(f, '.details__description--expanded')).toContain(
            'display: block;'
        );
        expect(phone(f, '.details__description-toggle')).toContain(
            'text-transform: none;'
        );
    });

    it('lays the buttons four to a row', () => {
        expect(phone(f, '.action-buttons')).toContain(
            'grid-template-columns: repeat(4, minmax(0, 1fr));'
        );
        // Beside a name on two lines, every round stays on top.
        expect(phone(f, '.action-buttons')).toContain('align-items: stretch;');
    });

    it('draws the skeleton in the loaded page’s shapes, so nothing changes size', () => {
        expect(phone(f, '.skeleton--chip')).toContain('height: 26px;');
        expect(phone(f, '.action-buttons > .skeleton--primary')).toContain(
            'grid-column: 1/-1;'
        );
        expect(phone(f, '.skeleton--icon-button')).toContain('height: 46px;');
    });

    // 3R-TEL-FICHE-FILM-F5: « (2026) » as the mock's `.fiche-titre .annee`.
    it('writes the year in the dimmest grey, semi-bold', () => {
        const year = phone(f, '.details__heading ::ng-deep .details__year');
        expect(year).toContain('color: #6f6f7d;');
        expect(year).toContain('font-weight: 600;');
        expect(outside(f, '.details__heading ::ng-deep .details__year')).toBe(
            'color: var(--text-secondary);'
        );
    });

    // 3R-TEL-FICHE-SERIE-F5: « En cours » as the mock's `.info.accent`.
    it('tints a series’ state light violet on the violet veil, its line violet', () => {
        const state = phone(
            f,
            '.details__tags ::ng-deep app-meta-chip.meta-chip--status'
        );
        expect(state).toContain('color: #b3a1ff;');
        expect(state).toContain('background: rgba(124, 92, 255, 0.2);');
        expect(state).toContain('border-color: rgba(124, 92, 255, 0.55);');
        expect(
            outside(
                f,
                '.details__tags ::ng-deep app-meta-chip.meta-chip--status'
            )
        ).toBe('');
    });

    it('keeps the PC’s head as it is', () => {
        expect(outside(f, '.hero__content')).toContain(
            'grid-template-columns: var(--poster-width) minmax(0, 1fr);'
        );
    });
});
