import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 3R-TEL-FICHE-ACTEUR-F5 — an actor's page on a phone held upright, after the
// mock-up `notes/maquettes-appareils/maquettes/fiche-acteur.html` (Hugo, 7 Dec
// 2026 at 19:53, #2170: « fait les autres ecrans de telephone »): the image
// of the sheet the viewer came from up to the window's top, the portrait over
// its foot with the name beside it, then the biography, « Dans ton IPTV » in
// a row and the whole filmography in a grid. Only inside the shell's phone
// query (`TOUCH_PHONE_MEDIA`), in a sheet of its own loaded after the PC's,
// which stays as it is. Compiled from the real stylesheets.
const ROOT = process.cwd();
const DIR = resolve(ROOT, 'libs/ui/shared-portals/src/lib/actor-view');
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

const read = (name: string) =>
    compile(resolve(DIR, name), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');
const sheet = read('actor-view.phone.scss');
const pc = read('actor-view.component.scss');
const phoneCss = split(sheet).phone;
const phone = (selector: string) => declarations(phoneCss, selector);
const outside = (selector: string) => declarations(pc, selector);

describe('ActorViewComponent — on a phone held upright', () => {
    it('loads its sheet after the PC’s, its rules all inside the phone query', () => {
        const component = readFileSync(
            resolve(DIR, 'actor-view.component.ts'),
            'utf8'
        );
        expect(component).toMatch(
            /styleUrls:\s*\[\s*'\.\/actor-view\.component\.scss',\s*'\.\/actor-view\.phone\.scss',?\s*\]/
        );
        // Nothing outside the phone block, and no phone block in the PC's.
        expect(split(sheet).outside.trim()).toBe('');
        expect(sheet.search(PHONE_MEDIA)).toBeGreaterThan(-1);
        expect(pc.search(PHONE_MEDIA)).toBe(-1);
    });

    it('lays the page in a grid: the portrait, and beside it the way back, the career, the name', () => {
        const page = phone('.actor-view');
        expect(page).toContain('display: grid;');
        expect(page).toContain('grid-template-columns: 104px minmax(0, 1fr);');
        expect(page).toContain('column-gap: 16px;');
        expect(page).toContain('align-content: start;');
        // Each row as tall as what it holds, even the cut biography's (its
        // overflow hidden) in a page taller than its pane.
        expect(page).toContain('grid-auto-rows: minmax(min-content, auto);');
        expect(page).toContain('box-sizing: border-box;');
        // The head and its text column laid flat into it.
        expect(phone('.actor-view__header')).toBe('display: contents;');
        expect(phone('.actor-view__meta')).toBe('display: contents;');
        // The portrait spans the first four rows; the first is left empty,
        // so the text beside it sits on its foot (the mock-up's `align-self:
        // end`): the way back, then the career, then the name.
        const photo = phone('.actor-view__photo');
        expect(photo).toContain('grid-row: 1/span 4;');
        expect(photo).toContain('aspect-ratio: 4/5;');
        expect(photo).toContain('border-radius: 14px;');
        expect(phone('.actor-view__from')).toContain('grid-row: 2;');
        expect(phone('.actor-view__career')).toContain('grid-row: 3;');
        expect(phone('.actor-view__meta h1')).toContain('grid-row: 4;');
        for (const selector of [
            '.actor-view__from',
            '.actor-view__career',
            '.actor-view__meta h1',
        ]) {
            expect(phone(selector)).toContain('grid-column: 2;');
        }
        // The rest across the width.
        for (const selector of [
            '.actor-view__loading',
            '.actor-view__facts',
            '.actor-view__bio',
            '.actor-view__actions',
            '.actor-view__row',
        ]) {
            expect(phone(selector)).toContain('grid-column: 1/-1;');
        }
        // The name 28 px on two lines at most, the career 11 px.
        const name = phone('.actor-view__meta h1');
        expect(name).toContain('font-size: 28px;');
        expect(name).toContain('-webkit-line-clamp: 2;');
        expect(phone('.actor-view__career')).toContain('font-size: 11px;');
    });

    it('lays the image of the sheet the viewer came from under the bar, the portrait 76 px over its foot', () => {
        const top = 'var(--workspace-sheet-top, 0px)';
        expect(phone('.actor-view__origin-art')).toContain(
            `height: calc(174px + ${top});`
        );
        expect(phone('.actor-view__origin-veil')).toContain(
            `height: calc(174px + ${top});`
        );
        // 174 − 76: the portrait's top over the image's foot; without an
        // image, 16 px under the bar.
        expect(phone('.actor-view:has(> .actor-view__origin-art)')).toContain(
            `padding-top: calc(${top} + 98px);`
        );
        expect(phone('.actor-view')).toContain(
            `padding: calc(${top} + 16px) 16px 32px;`
        );
        // The bar's mark 34 px under the portrait's top: the bar service's
        // 90 px band less the phone's 56 px bar, and the time's room, which
        // that band does not know (the mobile app, 6.7).
        const time = 'env(safe-area-inset-top, 0px)';
        expect(phone('.actor-view__bar-mark')).toBe(
            `top: calc(${top} + 16px + 90px - 56px - ${time});`
        );
        expect(
            phone(
                '.actor-view:has(> .actor-view__origin-art) > .actor-view__bar-mark'
            )
        ).toBe(`top: calc(${top} + 98px + 90px - 56px - ${time});`);
        // The mock-up's veil, into the page's own ground.
        expect(phone('.actor-view__origin-veil')).toContain(
            'color-mix(in srgb, var(--surface-bg) 97%, transparent)'
        );
    });

    it('lays « Dans ton IPTV » in a row to the screen’s edges and the filmography in a grid', () => {
        const rail = phone('.actor-view__cards--rail');
        expect(rail).toContain('gap: 12px;');
        expect(rail).toContain('margin: 0 -16px -8px;');
        expect(rail).toContain('padding: 0 16px 10px;');
        expect(phone('.actor-view__cards--grid')).toContain(
            'grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));'
        );
        expect(phone('.actor-card')).toContain('width: 112px;');
        expect(phone('.actor-view__cards--grid .actor-card')).toContain(
            'width: auto;'
        );
        expect(phone('.actor-card__poster')).toContain('aspect-ratio: 2/3;');
        // The pills on a line of their own, the mock-up's 34 px.
        expect(phone('.actor-view__pills')).toContain('display: flex;');
        expect(phone('.actor-view__pill')).toContain('height: 34px;');
    });

    // 3R-TEL-ACTEUR-NOM-SOUS-AFFICHE-F6: the name was hidden from the eye, so
    // a real poster stood without one (C265 A: under it on every page).
    it('writes the name under the poster, on two lines at most, as the PC', () => {
        const title = phone('.actor-card__title');
        expect(title).toContain('font-size: 13px;');
        expect(title).toContain('line-height: 1.35;');
        expect(title).toContain('white-space: normal;');
        expect(title).toContain('-webkit-line-clamp: 2;');
        expect(title).not.toMatch(
            /display: none|visibility|position|clip-path|width: 1px/
        );
        // 6 px under the poster and over the grey line; an absent title's
        // name as bright as the others'.
        expect(phone('.actor-card__open')).toContain('gap: 6px;');
        expect(phone('.actor-card__meta')).toBe(
            'display: grid; gap: 6px; width: auto; margin-top: 0;'
        );
        expect(phone('.actor-card--off .actor-card__title')).toBe(
            'color: var(--actor-ink);'
        );
        // The row « Dans ton IPTV » does not say it again on each card.
        expect(phone('.actor-view__row--iptv .actor-card__iptv')).toBe(
            'display: none;'
        );
        expect(phone('.actor-card__iptv')).toContain('color: #b3a1ff;');
        expect(phone('.actor-card--off .actor-card__poster')).toContain(
            'opacity: 0.45;'
        );
    });

    it('drops the lift and the hover tints a touch would leave on', () => {
        expect(phone('.actor-card:hover')).toBe('transform: none;');
        expect(phone('.actor-card__play:hover')).toBe('filter: none;');
        expect(phone('.actor-view__resume:hover')).toBe('filter: none;');
    });

    it('keeps the PC’s page as it is', () => {
        expect(outside('.actor-view')).toContain('padding: 0 40px 48px;');
        expect(outside('.actor-view')).toContain('display: block;');
        expect(outside('.actor-card')).toContain('width: 132px;');
        expect(outside('.actor-view__photo')).toContain('width: 196px;');
        // The mark is only placed by the phone's sheet: a silent pixel at the
        // page's top on the PC.
        const mark = outside('.actor-view__bar-mark');
        expect(mark).toContain('position: absolute;');
        expect(mark).toContain('top: 0;');
        expect(mark).toContain('pointer-events: none;');
    });
});
