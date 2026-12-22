import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

// 3R-TITRES-BAS-DES-LETTRES-COUPE-F4: the big titles are set tighter than
// the font and hide what overflows; the tails of g, j, p, q and y on their
// last line were cut flat, by up to 3px (the Guide's title, the featured
// film, the showcase, an actor's name). `whole-tails` (`_tight-lines.scss`)
// leaves them their room. Compiled from the real sheets, as
// `aurora-violet-words.spec.ts`.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

// Familjen Grotesk: 1.025em above the baseline, 0.225em under it; the g in
// bold goes 0.19em down (measured on the glyphs and on captures of the app).
const ABOVE = 1.025;
const BELOW = 0.225;
const LONGEST_TAIL = 0.19;

/** What a line of this height keeps under its baseline, in em. */
const underBaseline = (lineHeight: number) => (lineHeight - ABOVE + BELOW) / 2;

/** The last value of `property` among the rules ending with `selector`. */
function declared(css: string, selector: string, property: string): string {
    return (
        [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
            .filter(([, selectors]) =>
                selectors
                    .split(',')
                    .some((value) => value.trim().endsWith(selector))
            )
            .map(([, , body]) => ` ${body.trim()};`)
            .join(' ')
            .match(new RegExp(`\\s${property}: [^;]*(?=;)`, 'g'))
            ?.at(-1)
            ?.replace(/^\s*[\w-]+: /, '') ?? ''
    );
}

const EPG = 'libs/ui/epg/src/lib/epg-guide';
const RAILS = 'libs/workspace/dashboard/feature/src/lib/rails';
const ACTOR = 'libs/ui/shared-portals/src/lib/actor-view';
const CATALOG =
    'libs/portal/catalog/feature/src/lib/category-content-view/catalog-featured';

describe('the tails of the letters under tight lines', () => {
    // [what, its sheet, its rule, its line height, the margin under it]
    it.each([
        [
            "the Guide's title",
            `${EPG}/epg-guide-now-playing.component.scss`,
            '.now-playing__title',
            1.05,
            '12px',
        ],
        [
            "« Tu regardes » in the Guide's rows",
            `${EPG}/epg-guide-row.component.scss`,
            '.epg-guide-row__name small',
            1.1,
            '0px',
        ],
        [
            'the featured title of Films and Series',
            `${CATALOG}/catalog-featured.component.scss`,
            '.catalog-featured__title',
            1.02,
            '0px',
        ],
        [
            "the showcase's title",
            `${RAILS}/dashboard-hero.component.scss`,
            '.hero__title',
            1.1,
            '12px',
        ],
        [
            "the showcase's title on a phone",
            `${RAILS}/dashboard-hero-phone.component.scss`,
            '.hero-phone__title',
            1.15,
            '0px',
        ],
        [
            'the title of the pause screen',
            'libs/ui/playback/src/lib/player-controls/player-pause-screen.component.scss',
            '.player-pause-screen__title',
            1.1,
            '2px',
        ],
        [
            "an actor's name on a phone",
            `${ACTOR}/actor-view.phone.scss`,
            '.actor-view__meta h1',
            1.08,
            '0px',
        ],
        [
            'the name on a drawn poster on a phone',
            `${ACTOR}/actor-view.phone.scss`,
            '.actor-card__name',
            1.15,
            '0px',
        ],
    ])(
        '%s: whole, its lines and what follows where they were',
        (_, path, selector, lineHeight, below) => {
            const { css } = compile(resolve(ROOT, path), {
                loadPaths: [resolve(ROOT, 'node_modules')],
                quietDeps: true,
            });
            const read = (property: string) =>
                declared(css, selector, property);
            const room = parseFloat(read('padding-bottom'));

            expect(read('padding-bottom')).toMatch(/^[\d.]+em$/);
            expect(Number(read('line-height'))).toBe(lineHeight);
            // The whole tail, and no more: a clamped line starts under it.
            expect(underBaseline(lineHeight) + room).toBeCloseTo(
                LONGEST_TAIL,
                4
            );
            // Taken back from the margin: nothing under it moves.
            expect(read('margin-bottom')).toBe(`calc(${below} - ${room}em)`);
        }
    );

    it('is asked by every clamped text set that tight', () => {
        const tooTight = 2 * LONGEST_TAIL + ABOVE - BELOW;
        const cut = ['apps/web/src', 'libs'].flatMap((folder) =>
            readdirSync(resolve(ROOT, folder), {
                recursive: true,
                encoding: 'utf8',
            })
                .filter((file) => file.endsWith('.scss'))
                .filter((file) => !/node_modules|[\\/]dist[\\/]/.test(file))
                .map((file) => join(folder, file))
                .flatMap((file) =>
                    [
                        ...readFileSync(resolve(ROOT, file), 'utf8').matchAll(
                            /\{([^{}]*line-clamp: ?\d[^{}]*)\}/g
                        ),
                    ]
                        .map(([, body]) =>
                            /\sline-height: ?([\d.]+);/.exec(body)
                        )
                        .filter((found) => Number(found?.[1]) < tooTight)
                        .map((found) => `${file}: ${found?.[1]}`)
                )
        );
        expect(cut).toEqual([]);
    });
});
