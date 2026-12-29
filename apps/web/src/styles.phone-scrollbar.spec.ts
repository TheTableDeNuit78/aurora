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

/** The declarations of every `selector` rule outside any at-rule. */
function topLevelRules(selector: string): string {
    let depth = 0;
    let start = 0;
    let head = '';
    let body = '';
    for (let i = 0; i < css.length; i++) {
        if (css[i] === '{' && depth++ === 0) {
            head = css.slice(start, i).trim();
            start = i + 1;
        }
        if (css[i] === '}' && --depth === 0) {
            if (head === selector) body += css.slice(start, i);
            start = i + 1;
        }
    }
    return body;
}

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

// The phone app's phone hot or short of battery (the mobile app, 3.22): a blur
// is made again at each image that moves under it.
describe('styles.scss — no blur on a phone that must rest', () => {
    it('cuts every blur, whatever a component says, and only then', () => {
        expect(
            topLevelRules(
                '.phone-calm, .phone-calm *, .phone-calm *::before, .phone-calm *::after'
            )
        ).toMatch(/^ ?backdrop-filter: none !important;? ?$/);
        expect(css.match(/backdrop-filter: none !important/g)).toHaveLength(1);
    });
});

// Chrome on Android flashes a blue rectangle over whatever a finger touches;
// the phone's mock-ups cut it for the whole page.
describe('styles.scss — no blue rectangle under the finger', () => {
    it('cuts the touch highlight on the root, whatever the screen', () => {
        expect(topLevelRules('html')).toMatch(
            /-webkit-tap-highlight-color:\s*transparent/
        );
    });

    it('never gives it back: no other rule of the sheet sets it', () => {
        expect(css.match(/-webkit-tap-highlight-color/g)).toHaveLength(1);
    });
});
