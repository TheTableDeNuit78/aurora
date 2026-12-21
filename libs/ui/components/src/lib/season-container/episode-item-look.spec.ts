import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 4.4 (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »): an episode
// row's look against the old sheet (notes/ecrans-ancien/fiche-serie.md),
// compiled from the real stylesheet, from the workspace root.
const ROOT = process.cwd();
const SHEET = resolve(
    ROOT,
    'libs/ui/components/src/lib/season-container/episode-item.component.scss'
);
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const css = compile(SHEET, {
    loadPaths: [resolve(ROOT, 'node_modules')],
    quietDeps: true,
})
    .css.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ');

/** The declarations of the first rule naming exactly `selector`. */
function rule(selector: string): string {
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (selectors.split(',').some((s) => s.trim() === selector)) {
            return body.trim();
        }
    }
    return '';
}

describe('EpisodeItemComponent — the old row’s look', () => {
    // Point 13: the old `button.epTitle` (fiche-serie.md:394-395, 443;
    // CSS:5130-5149), underlined while hovered and on the keyboard's focus.
    // Ours sat under the row's play target, so it never saw the mouse.
    describe('a row’s title', () => {
        const ROW_TITLE = ':host(.episode-list-item) .episode-item__title';

        it('sits over the play target, so the mouse reaches it', () => {
            const title = rule(ROW_TITLE);
            expect(title).toContain('position: relative');
            expect(title).toContain('z-index: 2');
            expect(title).toContain('cursor: pointer');
        });

        it('waits with the row’s target while the episode starts', () => {
            expect(
                rule(
                    ':host(.episode-list-item.episode-item--launching) .episode-item__title'
                )
            ).toContain('cursor: progress');
        });

        it('is underlined while hovered', () => {
            expect(rule(`${ROW_TITLE}:hover`)).toContain(
                'text-decoration: underline'
            );
        });

        it('is underlined while the row’s target has the keyboard’s focus', () => {
            expect(
                rule(
                    ':host(.episode-list-item) .episode-item__target:focus-visible ~ .episode-item__main .episode-item__title'
                )
            ).toContain('text-decoration: underline');
        });

        it('leaves a card’s title as it was: under its target, never underlined', () => {
            const card = rule('.episode-item__title');
            expect(card).not.toContain('z-index');
            expect(card).not.toContain('text-decoration');
        });
    });

    // Point 12: a row without its own still shows the series' poster, sharp,
    // else its number « 04 » (`span.epVignetteNum`, fiche-serie.md:70-71,
    // 376-377; CSS:4994-4998). The grid is IPTVnator's, and keeps its veil.
    describe('a row without its own still', () => {
        it('shows a row’s fallback sharp: the veil is a grid card’s only', () => {
            expect(rule('.episode-item__thumb--fallback img')).toBe('');
            const card = rule(
                ':host(.episode-card) .episode-item__thumb--fallback img'
            );
            expect(card).toContain('opacity: 0.55');
            expect(card).toContain('filter: saturate(0.7)');
        });

        it('writes the number 14 px / 700 in the faint ink, centred', () => {
            const number = rule(
                ':host(.episode-list-item) .episode-item__still-number'
            );
            expect(number).toContain('font-size: 14px');
            expect(number).toContain('font-weight: 700');
            expect(number).toContain(
                'color: var(--app-faint-color, var(--ep-text-tertiary))'
            );
            expect(number).toContain('place-items: center');
        });
    });
});
