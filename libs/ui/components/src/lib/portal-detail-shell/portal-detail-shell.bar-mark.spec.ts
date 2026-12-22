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
        // `padding: calc(20px + var(--detail-under-bar))`).
        expect(mark).toContain('top: var(--detail-under-bar);');
        expect(mark).toContain('left: 0;');
        expect(mark).toContain('width: 1px;');
        expect(mark).toContain('height: 1px;');
        expect(mark).toContain('pointer-events: none;');
        // Placed from the hero's top, not from a farther ancestor.
        expect(declarations('.shell__hero')).toContain('position: relative;');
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
            'top: calc(var(--detail-under-bar) + 112px + 90px - 56px);'
        );
        // The PC's rule, outside any media query, is still the first one.
        expect(css.indexOf('top: var(--detail-under-bar);')).toBeLessThan(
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
            /@media \(hover: none\) and \(pointer: coarse\) and \(max-width: 699px\) \{\s*\.app-rail \{[^}]*?height: (\d+)px;/.exec(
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
