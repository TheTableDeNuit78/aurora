import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 3R-TEL-FAVORIS-INVISIBLES-F5 (Hugo, 8 Dec 2026 at 14:35, on his phone
// held upright: « il me dit 1 favori mais je ne vois pas […] c'est ecrit 1
// films en fav et 2 serie en fav mais je ne vois pas les fiches », and he
// saw them once Chrome drew the page at a PC's width). Favourites' pills sit
// in the page's own column, as its header and its content do; the phone's
// sheet gave them the history chips' `flex: 1 1 100%`, which in a column is
// a basis of the page's whole height: the content under them, basis 0, was
// left 0px tall and every card, row and the empty screen cut away. Compiled
// from the real stylesheets, as `unified-collection-page-phone.spec.ts`.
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

const read = (sheet: string) =>
    compile(resolve(DIR, sheet), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of every block one of whose selectors ends with `tail`. */
function declarations(css: string, tail: string): string[] {
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selectors]) =>
            selectors.split(',').some((s) => s.trim().endsWith(tail))
        )
        .map(([, , body]) => body.replace(/\s+/g, ' ').trim());
}

/** What the last rules aimed at `tail` leave of its growth and its basis. */
function flexOf(css: string, tail: string): { grow: string; basis: string } {
    let grow = '0';
    let basis = 'auto';
    for (const body of declarations(css, tail)) {
        for (const declaration of body.split(';')) {
            const [name, ...rest] = declaration.split(':');
            const property = name.trim();
            const value = rest.join(':').trim();
            if (property === 'flex') {
                const parts =
                    value === 'none'
                        ? ['0', '0', 'auto']
                        : value === 'auto'
                          ? ['1', '1', 'auto']
                          : value.split(' ');
                grow = parts[0];
                basis = parts.length > 2 ? parts[2] : '0%';
            } else if (property === 'flex-grow') {
                grow = value;
            } else if (property === 'flex-basis') {
                basis = value;
            }
        }
    }
    return { grow, basis };
}

/**
 * How many elements are open at `index` of the page's template: its control
 * flow (`@if`, `@switch`) opens none, so 0 is the host's own child.
 */
function depthAt(template: string, index: number): number {
    const VOID = new Set(['input', 'img', 'br', 'hr', 'meta', 'link']);
    let depth = 0;
    const tags = template
        .slice(0, index)
        .replace(/<!--[\s\S]*?-->/g, '')
        .matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g);
    for (const [, closing, name, rest] of tags) {
        if (closing) depth -= 1;
        else if (!rest.trim().endsWith('/') && !VOID.has(name)) depth += 1;
    }
    return depth;
}

const phone = read('unified-collection-page-phone.scss');
const pc = read('unified-collection-page.component.scss');
const template = readFileSync(
    resolve(DIR, 'unified-collection-page.component.html'),
    'utf8'
);
const tagOf = (className: string) => {
    const at = template.indexOf(`class="${className}"`);
    expect(at).toBeGreaterThan(-1);
    return template.lastIndexOf('<', at);
};

describe('UnifiedCollectionPage — the column of Favourites on a phone', () => {
    it('holds the pills and the content in the page’s own column', () => {
        expect(
            declarations(pc, ':host').some(
                (body) =>
                    body.includes('display: flex') &&
                    body.includes('flex-direction: column')
            )
        ).toBe(true);
        expect(depthAt(template, tagOf('fav-pills'))).toBe(0);
        expect(depthAt(template, tagOf('collection-content'))).toBe(0);
    });

    it('gives the pills their own height, as the PC does, never the page’s', () => {
        expect(flexOf(pc, '.fav-pills')).toEqual({ grow: '0', basis: 'auto' });
        expect(flexOf(phone, '.fav-pills')).toEqual({
            grow: '0',
            basis: 'auto',
        });
    });

    it('grows nothing of the column but its content on a phone', () => {
        for (const child of [
            '.collection-header--favorites',
            '.fav-pills',
            '.hist-toolbar',
        ]) {
            const { grow, basis } = flexOf(phone, child);
            expect({ child, grow }).toEqual({ child, grow: '0' });
            expect(basis.endsWith('%')).toBe(false);
        }
    });

    it('keeps the history’s chips the whole width of their row', () => {
        // `.hist-toolbar` is a row that wraps (`_unified-history-bar.scss`):
        // there, 100% is a width, under the field.
        expect(flexOf(phone, '.hist-chips')).toEqual({
            grow: '1',
            basis: '100%',
        });
    });
});
