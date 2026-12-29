import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// C263 a (Hugo, 1 Dec 2026 at 03:31): a sheet runs under the top bar and its
// Back pill, its artwork up to the window's top. The head keeps clear what
// they cover (`--detail-under-bar`, 0 wherever the sheet is not under the
// bar), and the old band — 420px, faded from 218.4px, inked from 151.2px to
// 407.4px — grows by as much at its top, so everything under the bar's cover
// sits where it sat before. Compiled from the real stylesheet. From the
// workspace root, as `portal-detail-shell-page-scrollbar.spec.ts`.
const ROOT = process.cwd();
const SHEET = resolve(
    ROOT,
    'libs/ui/components/src/lib/content-hero/content-hero.component.scss'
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

const COVER = 'var(--detail-under-bar, 0px)';

describe('ContentHeroComponent — under the top bar (C263 a)', () => {
    it('keeps its head clear of what the bar and the Back pill cover', () => {
        expect(declarations('.hero')).toContain(
            `padding: calc(20px + ${COVER}) var(--detail-gutter) 28px;`
        );
    });

    it('grows its artwork up to the window, its fade where it was', () => {
        const backdrop = declarations('.hero__backdrop');
        expect(backdrop).toContain('inset: 0 0 auto;');
        expect(backdrop).toContain(`height: calc(420px + ${COVER});`);
        expect(backdrop).toContain(
            `mask-image: linear-gradient(#000 0%, #000 calc(218.4px + ${COVER}), transparent 100%);`
        );
    });

    it('inks the band as far under the head, and moves its sound toggle down', () => {
        const vignette = declarations('.hero__vignette');
        expect(vignette).toContain(`height: calc(420px + ${COVER});`);
        expect(vignette).toContain(
            `linear-gradient(180deg, transparent calc(151.2px + ${COVER}), ` +
                `var(--surface-bg) calc(407.4px + ${COVER}))`
        );
        expect(declarations('.hero__trailer-mute')).toContain(
            `top: calc(16px + ${COVER});`
        );
    });

    it('lets no narrower layout set the head’s top again', () => {
        const tops = rules.filter(
            (rule) =>
                rule.selectors.includes('.hero') &&
                /(^|; )padding(-top)?:/.test(rule.body)
        );
        expect(tops.map((rule) => rule.body)).toEqual([
            expect.stringContaining(`calc(20px + ${COVER})`),
        ]);
    });
});
