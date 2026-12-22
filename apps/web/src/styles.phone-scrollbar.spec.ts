import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// A phone held upright draws no scrollbar (Hugo, 8 Dec 2026 at 01:33 : « la
// barre de defilement a droit jen veux pas sur le tel dans film et serie »);
// the PC keeps its themed bars. Compiled from the real global sheet, as
// `m3-theme.spec.ts`.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const css = compile(resolve(ROOT, 'apps/web/src/styles.scss'), {
    loadPaths: [resolve(ROOT, 'node_modules')],
    quietDeps: true,
})
    .css.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ');

/** The shell's `TOUCH_PHONE_MEDIA`, as Sass writes it. */
const PHONE =
    '@media (hover: none) and (pointer: coarse) and (max-width: 699px) {';

/** The body of every `@media` block opened by `head`. */
function mediaBlocks(head: string): string[] {
    const blocks: string[] = [];
    let from = css.indexOf(head);
    while (from !== -1) {
        let depth = 0;
        let end = from + head.length - 1;
        for (; end < css.length; end++) {
            if (css[end] === '{') depth++;
            if (css[end] === '}' && --depth === 0) break;
        }
        blocks.push(css.slice(from + head.length, end));
        from = css.indexOf(head, end);
    }
    return blocks;
}

describe('styles.scss — no scrollbar on a phone', () => {
    it('hides every scrollbar inside the phone query, over the components', () => {
        const phone = mediaBlocks(PHONE).join(' ');
        expect(phone).toMatch(
            /(^|\})\s*\*\s*\{\s*scrollbar-width:\s*none\s*!important;?\s*\}/
        );
        expect(phone).toMatch(
            /(^|\})\s*::-webkit-scrollbar\s*\{\s*display:\s*none\s*!important;?\s*\}/
        );
    });

    it('leaves the PC its bars: no rule hides them outside the phone query', () => {
        let outside = css;
        for (const block of mediaBlocks(PHONE)) {
            outside = outside.replace(block, '');
        }
        expect(outside).not.toMatch(/scrollbar-width:\s*none/);
        expect(outside).not.toMatch(
            /::-webkit-scrollbar\s*\{[^}]*display:\s*none/
        );
        // The themed bars are still there.
        expect(outside).toMatch(
            /\.dark-theme ::-webkit-scrollbar\s*\{[^}]*width:\s*6px/
        );
        expect(outside).toMatch(/\.app-scrollbar\.app-scrollbar\s*\{/);
    });
});
