import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { SHEET_BAR_BAND } from '@iptvnator/portal/shared/util';

// 3R-FICHE-DEFILE (Hugo, 1 Dec 2026 at 03:31: « tu vois la séparation entre la
// fiche, la zone retour et tout en haut »; seen at 04:50 on Allen's sheet
// scrolled by 330px: the summary ran under the still transparent bar). The
// bar drops its background only while the top of the sheet's text is below
// it: a one-pixel mark at the top of the hero's clear zone, which the sheet
// watches instead of its whole hero. Compiled from the real stylesheet, from
// the workspace root (the web-esm runner has no `__dirname`), as
// `portal-detail-shell-page-scrollbar.spec.ts` does.
const ROOT = process.cwd();
const SHEET = resolve(
    ROOT,
    'libs/ui/components/src/lib/portal-detail-shell/portal-detail-shell.component.scss'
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
}).css.replace(/\/\*[\s\S]*?\*\//g, '');

const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
    ([, selectors, body]) => ({
        selectors: selectors.split(',').map((s) => s.trim()),
        body: body.replace(/\s+/g, ' ').trim(),
    })
);

/** The PC's mark: the clear zone's top, never below the bar's foot. */
const PC_TOP =
    'top: min(var(--detail-under-bar), var(--workspace-bar-band, 90px));';

/** Every declaration of the rules that name exactly this selector. */
function declarations(selector: string): string {
    return rules
        .filter((rule) => rule.selectors.includes(selector))
        .map((rule) => rule.body)
        .join(' ');
}

describe('PortalDetailShellComponent — the bar mark (3R-FICHE-DEFILE)', () => {
    it('sits one pixel at the top of the clear zone, where the title and the summary start', () => {
        const mark = declarations('.shell__bar-mark');
        expect(mark).toContain('position: absolute;');
        // The bar and the Back pill the hero's text clears (content-hero:
        // `padding: calc(20px + var(--detail-under-bar))`), never below the
        // bar's foot (3R-LECTEUR-RETOUR-COUVRE-TITRE-DEFILE-F4, next test).
        expect(mark).toContain(PC_TOP);
        expect(mark).toContain('left: 0;');
        expect(mark).toContain('width: 1px;');
        expect(mark).toContain('height: 1px;');
        expect(mark).toContain('pointer-events: none;');
        // Placed from the hero's top, not from a farther ancestor.
        expect(declarations('.shell__hero')).toContain('position: relative;');
    });

    // 3R-LECTEUR-RETOUR-COUVRE-TITRE-DEFILE-F4 (seen by the 4 on 12 Dec 2026
    // at 23:46): with Back, the clear zone starts under its 38px band, and
    // the mark there (128px) passed the service's 90px band only after 38px
    // of scroll — meanwhile the sheet's text ran under the still clear band
    // and the pill. At the bar's foot, the bar and the band take their
    // background from the second pixel, as without Back (where the clear
    // zone starts at the bar's foot: the same 90px as before). Off a sheet
    // (0) it stays at 0.
    it('sits at the bar’s foot when Back’s band would put it lower, as the service’s band', () => {
        expect(declarations('.shell__bar-mark')).toContain(PC_TOP);
        // Its fallback and the shell's band are the service's.
        expect(
            Number(/var\(--workspace-bar-band, (\d+)px\)/.exec(PC_TOP)?.[1])
        ).toBe(SHEET_BAR_BAND);
        const shell = readFileSync(
            resolve(
                ROOT,
                'libs/workspace/shell/feature/src/lib/workspace-shell/workspace-shell.component.scss'
            ),
            'utf8'
        );
        expect(shell).toMatch(/--workspace-bar-band: 90px;/);
    });

    // 3R-TEL-ENTETE-2-F5: on a phone held upright, the poster's top (the
    // head's text starts there), moved by the phone bar's 56px against the
    // service's 90px band. The PC's mark stays where it was.
    it('sits at the poster’s top on a phone held upright, as the 56px bar meets it', () => {
        const phone =
            /@media \(hover: none\) and \(pointer: coarse\) and \(max-width: 699px\) \{\s*\.shell__bar-mark \{\s*([^}]*)\}\s*\}/.exec(
                css
            );
        expect(phone?.[1].replace(/\s+/g, ' ').trim()).toBe(
            // The time's room, in `--detail-under-bar` but not in the
            // service's band, taken back (the mobile app, 6.7).
            'top: calc(var(--detail-under-bar) + 112px + 90px - 56px - env(safe-area-inset-top, 0px));'
        );
        // The PC's rule, outside any media query, is still the first one.
        expect(css.indexOf(PC_TOP)).toBeGreaterThan(-1);
        expect(css.indexOf(PC_TOP)).toBeLessThan(
            css.indexOf(phone?.[0] ?? '-')
        );
        // Each figure is its source's: the hero's 20px and the phone's 92px
        // above the poster, the service's band, the phone bar's height.
        const read = (path: string) =>
            readFileSync(resolve(ROOT, path), 'utf8');
        const hero = read(
            'libs/ui/components/src/lib/content-hero/content-hero.component.scss'
        );
        const heroPhone = read(
            'libs/ui/components/src/lib/content-hero/content-hero.phone.scss'
        );
        const rail = read(
            'libs/workspace/shell/feature/src/lib/workspace-shell/components/workspace-shell-rail/workspace-shell-rail.component.scss'
        );
        const above =
            Number(
                /padding: calc\((\d+)px \+ var\(--detail-under-bar, 0px\)\)/.exec(
                    hero
                )?.[1]
            ) +
            Number(
                /\.hero__content:not\(\.hero__error\) \{[^}]*?margin-top: (\d+)px;/.exec(
                    heroPhone
                )?.[1]
            );
        const bar = Number(
            /@media \(hover: none\) and \(pointer: coarse\) and \(max-width: 699px\) \{\s*\.app-rail \{[^}]*?height: calc\((\d+)px \+ env\(safe-area-inset-top, 0px\)\);/.exec(
                rail
            )?.[1]
        );
        expect([above, SHEET_BAR_BAND, bar]).toEqual([112, 90, 56]);
    });

    it('is gone while the hero is collapsed, so the bar keeps its background over the player', () => {
        expect(
            declarations('.shell__hero--collapsed .shell__bar-mark')
        ).toContain('display: none;');
    });
});

// 5-LECTEUR-IMAGE-REMONTE-139MS-F6 and 5-FICHE-REPRENDRE-UNE-SERIE-283MS-
// ANIMATIONS-F6: folding over 300ms, the hero had the page (and every row of a
// long season) laid out again at each frame, while the video loaded.
describe('PortalDetailShellComponent — the hero’s fold', () => {
    it('gives the player its place in one frame: the head only fades', () => {
        const folded = declarations('.shell__hero--collapsed');
        for (const hero of [declarations('.shell__hero'), folded]) {
            const animated = [...hero.matchAll(/transition: ([^;]+);/g)]
                .map(([, value]) => value.split(/,(?![^(]*\))/))
                .reduce((all, parts) => all.concat(parts), [])
                .map((part) => part.trim().split(' ')[0]);
            expect(animated).toContain('opacity');
            // Nothing that lays the page out: no height, row, margin or
            // custom property a height is made of.
            expect(
                animated.filter(
                    (name) => !['opacity', 'visibility', 'none'].includes(name)
                )
            ).toEqual([]);
        }
        // Its room goes; the head keeps its own height while it fades…
        expect(folded).toContain('height: 0;');
        expect(folded).toContain('grid-template-rows: max-content;');
        expect(folded).not.toContain('overflow');
        // … then no longer counts in the height the page scrolls.
        expect(
            declarations('.shell__hero--collapsed .shell__hero-inner')
        ).toContain('animation: shell-head-gone 0s linear 300ms forwards;');
        expect(css).toMatch(
            /@keyframes shell-head-gone \{\s*to \{\s*height: 0;\s*\}\s*\}/
        );
    });

    it('moves the episodes and the rows under it as one box each', () => {
        for (const box of ['.shell__episodes', '.shell__extras'])
            expect(declarations(box)).toContain('transform: translate(0);');
    });
});
