import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The timeline of the fiches' player on a phone (T-TEL-TEMPS-DEBOUT; Hugo,
// 8 Dec 2026 at 01:42, #314; the mock-up `lecteur.html`): the finger's 44 px
// strip held upright and turned, and upright « fini à » shown again under
// the bar, which has a row of its own. Only inside the phone's two queries
// and under the inline player's phone class, in a sheet of its own loaded
// after the timeline's. Compiled from the real stylesheet, as
// `category-showcase-phone.spec.ts`.
const ROOT = process.cwd();
const DIR = resolve(ROOT, 'libs/ui/playback/src/lib/player-controls');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

/** `inline-player-phone.ts`: the phone held upright, then turned. */
const UPRIGHT = '(hover: none) and (pointer: coarse) and (max-width: 699px)';
const TURNED = '(hover: none) and (pointer: coarse) and (max-height: 499px)';
const HOST = ':host-context(.player-shell--phone)';

interface Sheet {
    /** The rules a phone held upright gets, in the sheet's order. */
    upright: string;
    /** The rules a turned phone gets, in the sheet's order. */
    turned: string;
    /** The rules a small phone matching both queries gets, in order. */
    both: string;
    /** Everything outside a `@media` block, and the blocks of other queries. */
    outside: string;
    /** Each `@media` block's query list, in the sheet's order. */
    queries: string[][];
}

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Each `@media` block's inside, by balanced braces, filed by its queries. */
function split(css: string): Sheet {
    const sheet: Sheet = {
        upright: '',
        turned: '',
        both: '',
        outside: '',
        queries: [],
    };
    let from = 0;
    for (const match of css.matchAll(/@media([^{]+)\{/g)) {
        const start = match.index ?? 0;
        if (start < from) continue;
        sheet.outside += css.slice(from, start);
        let depth = 1;
        let end = start + match[0].length;
        for (; end < css.length && depth > 0; end++) {
            if (css[end] === '{') depth++;
            if (css[end] === '}') depth--;
        }
        const inside = css.slice(start + match[0].length, end - 1) + '\n';
        const queries = match[1].split(',').map(normalize);
        sheet.queries.push(queries);
        const upright = queries.includes(UPRIGHT);
        const turned = queries.includes(TURNED);
        if (queries.some((query) => query !== UPRIGHT && query !== TURNED)) {
            sheet.outside += inside;
        }
        if (upright) sheet.upright += inside;
        if (turned) sheet.turned += inside;
        if (upright || turned) sheet.both += inside;
        from = end;
    }
    sheet.outside += css.slice(from);
    return sheet;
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

/** Every selector of the rules of `css`, one by one. */
const selectors = (css: string) =>
    [...css.matchAll(/([^{}]+)\{/g)].flatMap(([, list]) =>
        list.split(',').map(normalize)
    );

const read = (sheet: string) =>
    compile(resolve(DIR, sheet), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');
const sheet = split(read('player-timeline-phone.scss'));
const { upright, turned, both } = sheet;

const BAR = `${HOST} .player-controls__timeline-bar`;
const SPACER = `${HOST} .player-controls__timeline-spacer`;
const ENDS_AT = `${HOST} .player-controls__time--ends-at`;
const TIME_LEFT = `${HOST} .player-controls__time--end`;
const LIVE_BADGE = `${HOST} .player-controls__live-badge`;
const KNOB = `${HOST} .player-controls__timeline-knob`;

describe('player timeline on a phone', () => {
    it('draws nothing outside the phone two queries', () => {
        const outside = selectors(sheet.outside);
        expect(outside).toEqual([]);
        // Never the touch query alone: it takes any touch screen.
        expect(
            sheet.queries
                .flat()
                .filter((query) => query !== UPRIGHT && query !== TURNED)
        ).toEqual([]);
        expect(sheet.queries.flat()).toEqual(
            expect.arrayContaining([UPRIGHT, TURNED])
        );
    });

    it('keeps every selector under the fiches player phone class', () => {
        const all = selectors(both);
        expect(all.length).toBeGreaterThan(0);
        expect(all.filter((selector) => !selector.startsWith(HOST))).toEqual(
            []
        );
    });

    it('upright: « fini à » shown, the 44 px strip, the bar alone on the first row', () => {
        expect(
            declarations(
                upright,
                ':host-context(.player-shell--phone) .player-controls__time--ends-at'
            )
        ).toMatch(/display:\s*(inline|inline-block|inline-flex|block|flex)\b/);
        expect(
            declarations(
                upright,
                ':host-context(.player-shell--phone) .player-controls__time--ends-at'
            )
        ).not.toContain('display: none');
        expect(
            declarations(
                upright,
                ':host-context(.player-shell--phone) .player-controls__timeline-bar'
            )
        ).toContain('height: 44px');

        // « fini à 21:32 » 10 px after the time left, at its own 12 px.
        expect(declarations(upright, ENDS_AT)).toContain('margin-left: 0');
        expect(declarations(upright, ENDS_AT)).toContain('font-size: 12px');
        expect(declarations(upright, HOST)).toContain('gap: 0 10px');
        // The time left beside it at 12 px as well (lecteur.html:129).
        expect(declarations(upright, TIME_LEFT)).toContain('font-size: 12px');

        // The spacer holds the strip's place; the PC's 14 px knob.
        expect(declarations(upright, SPACER)).toContain('height: 44px');
        expect(declarations(upright, KNOB)).toContain('width: 14px');
        expect(declarations(upright, KNOB)).toContain('height: 14px');
        expect(declarations(upright, KNOB)).toContain('margin: -7px 0 0 -7px');

        // Two rows: the bar first and the whole width, then the position
        // on the left and what ends the row on the right.
        expect(declarations(upright, HOST)).toContain('flex-wrap: wrap');
        for (const strip of [BAR, SPACER]) {
            expect(declarations(upright, strip)).toContain('order: -1');
            expect(declarations(upright, strip)).toContain('flex-basis: 100%');
        }
        for (const end of [TIME_LEFT, LIVE_BADGE]) {
            expect(declarations(upright, end)).toContain('margin-left: auto');
        }
        // A live channel's programme (5-BARRE-PROGRAMME-F5): its end goes to
        // the right with LIVE beside it, not halfway.
        expect(
            declarations(upright, `${TIME_LEFT} + .player-controls__live-badge`)
        ).toBe('margin-left: 0;');
    });

    it('turned: the 44 px strip on the PC row, « fini à » untouched', () => {
        expect(
            declarations(
                turned,
                ':host-context(.player-shell--phone) .player-controls__timeline-bar'
            )
        ).toContain('height: 44px');
        expect(
            declarations(
                turned,
                ':host-context(.player-shell--phone) .player-controls__time--ends-at'
            )
        ).toBe('');

        expect(declarations(turned, SPACER)).toContain('height: 44px');
        expect(declarations(turned, KNOB)).toContain('width: 14px');
        expect(declarations(turned, HOST)).not.toContain('flex-wrap: wrap');
        expect(declarations(turned, TIME_LEFT)).not.toContain('font-size');
        expect(declarations(turned, BAR)).not.toContain('order: -1');
    });

    it('keeps the PC row on a small phone matching both queries', () => {
        // 667 × 375 turned gets every block in the sheet's order: the
        // turned one comes last and undoes the upright rows.
        expect(declarations(both, HOST)).toMatch(
            /flex-wrap: wrap;.*flex-wrap: nowrap;/
        );
        for (const strip of [BAR, SPACER]) {
            expect(declarations(both, strip)).toMatch(/order: -1;.*order: 0;/);
            expect(declarations(both, strip)).toMatch(
                /flex-basis: 100%;.*flex-basis: auto;/
            );
        }
        for (const end of [TIME_LEFT, LIVE_BADGE]) {
            expect(declarations(both, end)).toMatch(
                /margin-left: auto;.*margin-left: 0;/
            );
        }
    });

    it('loads the timeline sheet, then the phone one', () => {
        const source = readFileSync(
            resolve(DIR, 'player-timeline.component.ts'),
            'utf8'
        );
        expect(source).toMatch(
            /styleUrls:\s*\[\s*'\.\/player-timeline\.component\.scss',\s*'\.\/player-timeline-phone\.scss',?\s*\]/
        );
        expect(source).not.toMatch(/\bstyleUrl\s*:/);
    });
});
