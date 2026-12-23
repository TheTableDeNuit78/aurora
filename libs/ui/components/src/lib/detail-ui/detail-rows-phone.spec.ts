import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 3R-TEL-FICHE-FILM-F5 — the rows under a sheet on a phone held upright, as
// its mock (notes/maquettes-appareils/maquettes/fiche-film.html, `.rangee`,
// `.rang`, `.personne`, `.credits`; Hugo, 7 Dec 2026 at 19:53, #2170: « fait
// les autres ecrans de telephone »): the page on the 16 px margin, the rows
// 24 px apart and 24 px under the head, their title 18 px bold and their
// count 15 px in the dimmest grey, no arrows, the cards 12 px apart up to the
// screen's edges, the posters 112 px, the people 88 px with a 76 px photo,
// the credits 4 px apart with their words greyed. Only inside the shell's
// phone query (`TOUCH_PHONE_MEDIA`); the PC keeps every value it had.
// Compiled from the real stylesheets, as `content-hero.phone.spec.ts`.
const ROOT = process.cwd();
const UI = resolve(ROOT, 'libs/ui/components/src/lib');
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
                .map((s) => s.replace(/\s+/g, ' ').trim())
                .includes(selector)
        )
        .map(([, , body]) => body.replace(/\s+/g, ' ').trim())
        .join(' ');
}

function sheet(path: string) {
    const parts = split(
        compile(resolve(UI, path), {
            loadPaths: [resolve(ROOT, 'node_modules')],
            quietDeps: true,
        }).css.replace(/\/\*[\s\S]*?\*\//g, '')
    );
    return {
        phone: (selector: string) => declarations(parts.phone, selector),
        pc: (selector: string) => declarations(parts.outside, selector),
    };
}

describe('the rows under a sheet, on a phone held upright', () => {
    it('put the page on the 16 px margin, the rows 24 px apart and 24 px under the head', () => {
        const shell = sheet(
            'portal-detail-shell/portal-detail-shell.component.scss'
        );
        expect(shell.phone(':host')).toContain('--detail-gutter: 16px;');
        expect(shell.phone('.shell__extras')).toContain('margin-top: -4px;');
        expect(
            shell.phone('.shell__extras ::ng-deep > [detail-extras]')
        ).toContain('gap: 24px;');
        // The PC: its gutter and its 28 px between the rows.
        expect(shell.pc(':host')).toContain(
            '--detail-gutter: clamp(24px, 4.2vw, 100px);'
        );
        expect(
            shell.pc('.shell__extras ::ng-deep > [detail-extras]')
        ).toContain('gap: 28px;');
        expect(shell.pc('.shell__extras')).not.toContain('margin-top');
    });

    // 3R-TEL-FICHE-SERIE-F5: the last episode's own 12 px, then the 24 above
    // a `.rangee` (fiche-serie.html); the PC keeps its 28.
    it('stand the rows 36 px under a series’ episodes', () => {
        const shell = sheet(
            'portal-detail-shell/portal-detail-shell.component.scss'
        );
        const under = '.shell__episodes:not(:empty) ~ .shell__extras';
        expect(shell.phone(under)).toContain('margin-top: 36px;');
        expect(shell.pc(under)).toContain('margin-top: 28px;');
        expect(shell.pc(under)).not.toContain('36px');
    });

    it('title a row 18 px bold, its count 15 px in the dimmest grey, 6 px after it', () => {
        const header = sheet('detail-ui/detail-section-header.component.scss');
        const title = header.phone('.section-header__title');
        expect(title).toContain('font-size: 18px;');
        expect(title).toContain('font-weight: 700;');
        expect(title).toContain('line-height: 1.35;');
        const count = header.phone('.section-header__count');
        expect(count).toContain('font-size: 15px;');
        expect(count).toContain('font-weight: 600;');
        expect(count).toContain('color: #6f6f7d;');
        // 6 px after a title in sight: the row's 10, less 4 — not after a
        // series' hidden one.
        expect(
            header.phone(
                '.section-header__title:not(.section-header__title--hidden) + .section-header__count'
            )
        ).toContain('margin-left: -4px;');
        expect(header.pc('.section-header__title')).toContain(
            'font-size: 15px;'
        );
        expect(header.pc(':host')).toContain('gap: 6px 10px;');
    });

    it('runs the cards 12 px apart to the screen’s edges, without arrows nor scrollbar', () => {
        const rail = sheet('detail-ui/detail-rail.component.scss');
        expect(rail.phone('.rail__arrows')).toContain('display: none;');
        const scroller = rail.phone('.rail__scroller');
        expect(scroller).toContain('gap: 12px;');
        expect(scroller).toMatch(
            /margin-inline: calc\(-1 \* var\(--detail-gutter, 16px\)\);/
        );
        expect(scroller).toContain(
            'padding-inline: var(--detail-gutter, 16px);'
        );
        expect(scroller).toContain('padding-bottom: 2px;');
        expect(scroller).toContain('scrollbar-width: none;');
        expect(rail.phone('.rail__scroller::-webkit-scrollbar')).toContain(
            'display: none;'
        );
        expect(rail.pc('.rail__scroller')).toContain('gap: 14px;');
        expect(rail.pc('.rail__arrows')).not.toContain('display: none');
    });

    it('lays « Titres similaires » on 112 px posters', () => {
        const similar = sheet('detail-ui/similar-rail.component.scss');
        expect(similar.phone('.similar-card')).toContain('flex-basis: 112px;');
        // A touch leaves `:hover` on: the title keeps its ink there.
        expect(
            similar.phone('.similar-card:hover .similar-card__title')
        ).toContain('color: var(--app-heading-color, #e7ecf3);');
        expect(
            similar.pc('.similar-card:hover .similar-card__title')
        ).toContain('color: var(--app-selection-color, #78adff);');
        for (const part of [
            '.similar-card',
            '.similar-card__frame',
            '.similar-card__poster',
        ]) {
            expect(similar.phone(part)).toContain('width: 112px;');
            expect(similar.pc(part)).toContain('width: 132px;');
        }
    });

    // The mobile app, 3.31; every screen is measured by
    // `aurora-telephone-doigt.e2e.ts`.
    it('gives « Plus », « et plus » and the age rating 48 px under the finger', () => {
        const hero = sheet('content-hero/content-hero.phone.scss');
        const age = sheet('detail-ui/age-rating-chip.component.scss');
        for (const [part, button] of [
            [hero, '.details__description-toggle'],
            [age, '.meta-chip__facet'],
        ] as const) {
            expect(part.phone(button)).toContain('position: relative;');
            expect(part.phone(`${button}::after`)).toContain(
                'height: max(100%, 48px);'
            );
            expect(part.pc(`${button}::after`)).toBe('');
        }
        // A chip cuts what sticks out of it: not this one.
        expect(age.phone('app-meta-chip')).toContain('overflow: visible;');

        // Its line cuts too: the zone hangs on the block.
        const credits = sheet('detail-ui/detail-credits.component.scss');
        expect(credits.phone(':host')).toContain('position: relative;');
        expect(credits.phone('.credits__line')).not.toContain('position');
        expect(credits.phone('.credits__more::after')).toContain(
            'inset: auto 0 -14px; height: 48px;'
        );
        expect(credits.pc('.credits__more::after')).toBe('');
    });

    it('draws a person 88 px wide, a 76 px photo, the name 13 px on two lines, the role 12 px', () => {
        const cast = sheet('detail-ui/cast-crew-row.component.scss');
        const person = cast.phone('.person');
        expect(person).toContain('flex: 0 0 88px;');
        expect(person).toContain('gap: 6px;');
        const photo = cast.phone('.person__avatar');
        expect(photo).toContain('width: 76px;');
        expect(photo).toContain('height: 76px;');
        expect(photo).toContain('border: 0;');
        // The ring stays on the initials alone, hovered or not.
        expect(cast.phone('.person__avatar--initials')).toContain(
            'border: 1px solid #2a2a36;'
        );
        expect(
            cast.phone('.person--clickable:hover .person__avatar--initials')
        ).toContain('border: 1px solid #2a2a36;');
        const name = cast.phone('.person__name');
        expect(name).toContain('font-size: 13px;');
        expect(name).toContain('font-weight: 600;');
        expect(name).toContain('-webkit-line-clamp: 2;');
        expect(name).toContain('margin: 0;');
        const role = cast.phone('.person__role');
        expect(role).toContain('font-size: 12px;');
        expect(role).toContain('color: #6f6f7d;');
        expect(role).toContain('margin-top: -3px;');
        expect(cast.pc('.person')).toContain('flex: 0 0 96px;');
        expect(cast.pc('.person__avatar')).toContain('width: 72px;');
    });

    // The mobile app, 3.41 (Hugo, 23 Dec 2026 at 02:54: « Quand je clique
    // sur les acteurs, ça fait rien »).
    it('draws names nobody can open as words, without a round to touch', () => {
        const cast = sheet('detail-ui/cast-crew-row.component.scss');
        const row = ':host(.cast-crew--names-only)';
        expect(cast.phone(`${row} .person__avatar--initials`)).toBe(
            'display: none;'
        );
        const name = cast.phone(`${row} .person__name`);
        expect(name).toContain('color: #a3a3b3;');
        expect(name).toContain('font-weight: 400;');
        expect(cast.phone(`${row} .person`)).toContain('max-width: 160px;');
        // The PC keeps its rounds: its pointer says what can be clicked.
        expect(cast.pc(`${row} .person__avatar--initials`)).toBe('');
    });

    it('sets the credits 4 px apart, each cut at two lines, their words greyed', () => {
        const credits = sheet('detail-ui/detail-credits.component.scss');
        expect(credits.phone(':host')).toContain('gap: 4px;');
        expect(credits.phone('.credits__line')).toContain(
            '-webkit-line-clamp: 2;'
        );
        expect(credits.phone('.credits__label')).toContain('color: #6f6f7d;');
        expect(credits.pc(':host')).toContain('gap: 12px;');
        expect(credits.pc('.credits__label')).toBe('');
    });
});
