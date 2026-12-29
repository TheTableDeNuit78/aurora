import { readFileSync } from 'node:fs';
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

// 26 Dec 2026: the player left, a film's sheet came back at times without its
// buttons nor its credits. Hidden by its parent alone, a part kept « hidden »
// in the copy its glides start from; the rule must name every part that
// glides (`content-hero.component.ts`: the poster, the details' children).
describe('ContentHeroComponent — folded under its player', () => {
    const parts = ['.details > *', '.poster'].map(
        (part) => `:host-context(.shell__hero--collapsed) ${part}`
    );

    it('hides each gliding part by its own name, when the shell hides the head', () => {
        const shell = readFileSync(
            resolve(
                ROOT,
                'libs/ui/components/src/lib/portal-detail-shell/portal-detail-shell.component.scss'
            ),
            'utf8'
        );
        const when = /&--collapsed \{[^}]*?(visibility 0s linear \d+ms);/.exec(
            shell
        )?.[1];
        expect(when).toBeDefined();
        for (const part of parts)
            expect(declarations(part)).toContain(
                `visibility: hidden; transition: ${when};`
            );
    });

    it('hides them at once when the system asks for less motion', () => {
        const calm = css.slice(css.indexOf('@media (prefers-reduced-motion'));
        for (const part of parts) expect(calm).toContain(part);
        for (const part of parts)
            expect(declarations(part)).toMatch(/transition: none;$/);
    });
});
