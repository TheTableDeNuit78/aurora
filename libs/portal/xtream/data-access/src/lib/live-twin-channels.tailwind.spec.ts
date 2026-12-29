/**
 * 3R-BUILD-CSS-TIRET-779 (8 Dec 2026): Tailwind reads every .ts of libs/ (the
 * content globs of apps/web/tailwind.config.js) and turns what looks like an
 * arbitrary property — a bracket, a name, a colon — into a CSS rule. The
 * separator class of COUNTRY in live-twin-channels.util.ts once started with
 * the dash and the colon, and the production build wrote the invalid rule
 * « -: | » (« Expected identifier but found "-" », line 779 of the CSS). This
 * runs Tailwind with the app's own config over all its sources, as the build
 * does, and refuses any declaration whose property is not a CSS name.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';

interface Declaration {
    prop: string;
    value: string;
    parent?: { selector?: string };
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

describe('Tailwind over the app sources', () => {
    it('writes no rule whose property is not a CSS name (3R-BUILD-CSS-TIRET-779)', async () => {
        const result = await postcss([
            tailwindcss({ ...config, content }),
        ]).process('@tailwind utilities;', { from: undefined });
        const invalid: string[] = [];
        result.root.walkDecls((decl: Declaration) => {
            if (!CSS_NAME.test(decl.prop)) {
                invalid.push(
                    `${decl.parent?.selector ?? '?'} { ${decl.prop}: ${decl.value} }`
                );
            }
        });
        expect(invalid).toEqual([]);
        expect(result.root.nodes.length).toBeGreaterThan(50);
    }, 60_000);
});
