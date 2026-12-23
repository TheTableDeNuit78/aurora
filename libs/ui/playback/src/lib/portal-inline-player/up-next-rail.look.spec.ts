import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 3R-ECRANS-IPTVNATOR (Hugo, 19 Dec 2026 at 01:12): the player's two lists of
// episodes, the « Up next » rail beside it and the fullscreen panel, are one
// list. Compiled from the real sheets: a value changed in one of them alone
// turns red here.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};
const LIB = 'libs/ui/playback/src/lib';
const compiled = (path: string): string =>
    compile(resolve(ROOT, LIB, path), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');

const rail = compiled('portal-inline-player/up-next-rail.component.scss');
const list = compiled(
    'fullscreen-episode-panel/fullscreen-episode-panel.component.scss'
);
const frame = compiled(
    'fullscreen-channel-panel/fullscreen-channel-panel.component.scss'
);

/** The declarations of the first rule of `css` that names `selector`. */
function rule(css: string, selector: string): string[] {
    const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, names]) =>
        names
            .split(',')
            .map((name) => name.replace(/\s+/g, ' ').trim())
            .includes(selector)
    );
    expect({ selector, found: !!found }).toEqual({ selector, found: true });
    // A `;` inside the glyph's data URL never ends a declaration.
    return (found?.[2] ?? '')
        .split(/;\s*\n/)
        .map((line) => line.replace(/\s+/g, ' ').replace(/;$/, '').trim())
        .filter(Boolean);
}
const only = (lines: string[], ...names: string[]): string[] =>
    lines.filter((line) => names.includes(line.split(':')[0]));
const without = (lines: string[], name: string): string[] =>
    lines.filter((line) => line.split(':')[0] !== name);

describe('the « Up next » rail wears the fullscreen list', () => {
    it.each([
        'list',
        'item--playing',
        'item--playing:hover',
        'thumb',
        'still',
        'number',
        'play',
        'play-glyph',
        'watched',
        'progress',
        'progress-bar',
        'meta',
        'now-playing',
        'title',
        'item:hover',
        'item:focus-visible',
    ])('the same rule for its « %s »', (name) => {
        expect(rule(rail, `.up-next__${name}`)).toEqual(
            rule(list, `.episode-panel__${name}`)
        );
    });

    it('the same row, in two columns: the code sits above the name', () => {
        const row = rule(rail, '.up-next__item');

        expect(without(row, 'grid-template-columns')).toEqual(
            without(rule(list, '.episode-panel__item'), 'grid-template-columns')
        );
        expect(only(row, 'grid-template-columns')).toEqual([
            'grid-template-columns: 112px minmax(0, 1fr)',
        ]);
    });

    it('the same frame and the same title as the fullscreen panel', () => {
        const box = ['border', 'border-radius', 'background', 'color'];
        expect(only(rule(rail, '.up-next'), ...box)).toEqual(
            expect.arrayContaining(
                only(rule(frame, '.fullscreen-channel-panel'), ...box)
            )
        );
        const text = ['font-size', 'font-weight', 'letter-spacing', 'color'];
        expect(only(rule(rail, '.up-next__heading'), ...text)).toEqual(
            only(rule(frame, '.fullscreen-channel-panel__title'), ...text)
        );
    });

    it('a row without a picture is seen on a light frame too', () => {
        const tile = rule(rail, '.up-next__thumb').find((line) =>
            line.startsWith('background')
        );

        expect(tile).toContain('--app-series-episode-still-bg');
        expect(tile).not.toContain('--app-widget-bg');
    });

    it('keeps nothing of the old rail: capitals, green, its own greys', () => {
        expect(rail).not.toMatch(/#7dd87d|rgba\(16, 16, 18/);
        expect(
            readFileSync(
                resolve(
                    ROOT,
                    LIB,
                    'portal-inline-player/up-next-rail.component.html'
                ),
                'utf8'
            )
        ).not.toContain('smart_display');
        expect(only(rule(rail, '.up-next__heading'), 'text-transform')).toEqual(
            []
        );
    });
});
