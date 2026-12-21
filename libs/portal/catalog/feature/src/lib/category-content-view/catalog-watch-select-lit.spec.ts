import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The white words of Aurora's violet-to-pink buttons (« Lire », « Sans
// doublons », the chosen pill of Favoris…) and of Films' lit watch list read
// on the whole gradient, 4.5:1 for 13px text (3R-AURORA-LISTE-VUS-ALLUMEE-
// CONTRASTE-F4, 3R-AURORA-DEGRADE-BOUTONS-CONTRASTE-F4; white fell to 2.63:1
// at the pink end). The colours come from the real palette.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

type Rgb = [number, number, number];

const palettes = readFileSync(
    resolve(ROOT, 'apps/web/src/_theme-palettes.scss'),
    'utf8'
);
const aurora = palettes.slice(palettes.indexOf('@mixin aurora()'));

/** A token of Aurora, followed when it only names another one. */
function token(name: string): string {
    const value =
        new RegExp(`\\s${name}:([^;]*);`).exec(aurora)?.[1].trim() ?? '';
    const other = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
    return other ? token(other) : value;
}

function colours(value: string): Rgb[] {
    return (value.match(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi) ?? [])
        .map((hex) =>
            hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex
        )
        .map(
            (hex) =>
                [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb
        );
}

function luminance(colour: Rgb): number {
    const [r, g, b] = colour.map((value) => {
        const s = value / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
}

/** The gradient's colours, and eight more between each two. */
function along(stops: Rgb[]): Rgb[] {
    return stops
        .slice(1)
        .flatMap((to, i) =>
            Array.from(
                { length: 9 },
                (_, step) =>
                    stops[i].map(
                        (from, k) => from + ((to[k] - from) * step) / 8
                    ) as Rgb
            )
        );
}

describe('the lit watch list of Films', () => {
    const { css } = compile(resolve(__dirname, 'category-showcase.scss'), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    });
    const lit =
        /\.catalog-toolbar__watch\.is-on\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';

    it('wears the lit buttons’ gradient and the call to action’s ink', () => {
        expect(lit).toContain('background: var(--app-toolbar-on-bg');
        expect(lit).toContain('color: var(--app-cta-fg');
    });
});

describe('the violet-to-pink buttons of Aurora', () => {
    it.each([
        ['the lit and main buttons', '--app-toolbar-on-bg', '--app-cta-fg'],
        [
            'the chosen pill of Favoris, the main buttons of Historique',
            '--app-favorites-chosen-bg',
            '--app-favorites-chosen-ink',
        ],
    ])('%s read at 4.5:1 all along the gradient', (_, back, words) => {
        const stops = colours(token(back));
        const [ink] = colours(token(words));

        expect(stops).toHaveLength(3);
        expect(
            Math.min(...along(stops).map((colour) => contrast(ink, colour)))
        ).toBeGreaterThanOrEqual(4.5);
    });
});
