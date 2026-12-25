/**
 * 3R-BUILD-CSS-TIRET-779 (8 Dec 2026): Tailwind reads every .ts of libs/ (the
 * content globs of apps/web/tailwind.config.js) and turns what looks like an
 * arbitrary property — a bracket, a name, a colon — into a CSS rule. The
 * separator class of COUNTRY in live-twin-channels.util.ts once started with
 * the dash and the colon, and the production build wrote the invalid rule
 * « -: | » (« Expected identifier but found "-" », line 779 of the CSS). This
 * runs Tailwind with the app's own config over all its sources, as the build
 * does, and refuses any declaration whose property is not a CSS name.
 *
 * 5-TAILWIND-VARIABLES-SUR-CHAQUE-ELEMENT-F6 (25 Dec 2026): `@tailwind base`
 * set 51 variables on every element of the app and on its two
 * pseudo-elements, for a handful of utilities nobody used. No rule may target
 * every element, and a utility still finds each variable it reads.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

interface Declaration {
    prop: string;
    value: string;
    parent?: { selector?: string; selectors?: string[] };
}
interface Sheet {
    nodes: unknown[];
    walkDecls(each: (decl: Declaration) => void): void;
}

const root = join(__dirname, '../../../../../..');
const fromRoot = createRequire(join(root, 'package.json'));
const tailwindcss = fromRoot('tailwindcss');
// postcss is a dependency of tailwindcss, not of the workspace itself.
const postcss = createRequire(fromRoot.resolve('tailwindcss'))('postcss');
const config = fromRoot('./apps/web/tailwind.config.js') as {
    content: string[];
};
// The config's globs are relative to the build's working directory (root).
const content = config.content.map((glob) =>
    join(root, glob).replace(/\\/g, '/')
);
const CSS_NAME = /^-?-?[a-zA-Z][\w-]*$/;
/** What the app's own sheet asks of Tailwind. */
const asked =
    readFileSync(join(root, 'apps/web/src/styles.scss'), 'utf8').match(
        /^@tailwind \w+;/gm
    ) ?? [];
/** `*`, `::before`, `*::after`, `::backdrop`: no name of its own. */
const EVERY_ELEMENT = /^(\*|\*?::?[\w-]+)$/;

describe('Tailwind over the app sources', () => {
    let sheet: Sheet;

    beforeAll(async () => {
        const result = await postcss([
            tailwindcss({ ...config, content }),
        ]).process(asked.join('\n'), { from: undefined });
        sheet = result.root;
    }, 60_000);

    it('writes no rule whose property is not a CSS name (3R-BUILD-CSS-TIRET-779)', () => {
        const invalid: string[] = [];
        sheet.walkDecls((decl) => {
            if (!CSS_NAME.test(decl.prop)) {
                invalid.push(
                    `${decl.parent?.selector ?? '?'} { ${decl.prop}: ${decl.value} }`
                );
            }
        });
        expect(invalid).toEqual([]);
        expect(sheet.nodes.length).toBeGreaterThan(50);
    });

    it('gives its variables to the classes that read them, never to every element', () => {
        const everywhere = new Set<string>();
        const given = new Map<string, Set<string>>();
        const read: [selector: string, variable: string][] = [];
        sheet.walkDecls(({ parent, prop, value }) => {
            for (const selector of parent?.selectors ?? []) {
                if (EVERY_ELEMENT.test(selector)) everywhere.add(selector);
                if (prop.startsWith('--tw-')) {
                    given.set(
                        selector,
                        (given.get(selector) ?? new Set()).add(prop)
                    );
                } else {
                    for (const [, name] of value.matchAll(
                        /var\((--tw-[\w-]+)\)/g
                    )) {
                        read.push([selector, name]);
                    }
                }
            }
        });
        expect([...everywhere]).toEqual([]);
        expect(read.length).toBeGreaterThan(0);
        expect(
            read.filter(([selector, name]) => !given.get(selector)?.has(name))
        ).toEqual([]);
    });
});
