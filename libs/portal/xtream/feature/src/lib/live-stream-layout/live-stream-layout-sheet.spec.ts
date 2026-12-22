import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// H26-5-7 (C153 b; Hugo, 27 Nov 2026 at 02:12: « Comme c'est des trucs morts
// en soi, on s'en fout, donc on peut les supprimer sans créer des erreurs ou
// autre »): Direct's sheet still carried IPTVnator's rules for a header meta,
// a count pill, a paginator, a loading line and an archive banner its template
// no longer draws — 1.2 kB sent on every visit, which put it over the build's
// 12.5 kB warning for a component sheet (`anyComponentStyle`,
// apps/web/project.json). They are gone; this keeps them gone and the sheet
// under the warning. Compiled from the real stylesheet.
const ROOT = resolve(__dirname, '../../../../../../..');
const sass = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: {
            loadPaths: string[];
            quietDeps: boolean;
            style: 'expanded' | 'compressed';
        }
    ): { css: string };
};

const compiled = (style: 'expanded' | 'compressed') =>
    sass.compile(resolve(__dirname, 'live-stream-layout.component.scss'), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
        style,
    }).css;

const template = [
    'live-stream-layout.component.html',
    'live-stream-layout.component.ts',
]
    .map((file) => readFileSync(resolve(__dirname, file), 'utf8'))
    .join('\n');

/**
 * What the sheet styles without its template naming it: Material's button
 * parts and what the shared mixins bring (libs/ui/styles), for the pages
 * that draw them.
 */
const NOT_IN_TEMPLATE = new Set([
    // _portal-layout.scss:102-103, the restore button's Material parts.
    'mat-mdc-button-persistent-ripple',
    'mat-mdc-button-touch-target',
    // _portal-sidebar.scss:45 and _portal-layout.scss:59, :214.
    'manage-categories-btn',
    'resize-handle',
]);

/** Angular's budgets count a kB as 1000 bytes (BYTES_IN_KILOBYTE). */
const COMPONENT_STYLE_WARNING_BYTES = 12_500;

describe('LiveStreamLayoutComponent — its sheet', () => {
    it('styles only what its template draws', () => {
        const classes = new Set(
            [...compiled('expanded').matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map(
                ([, name]) => name
            )
        );
        const dead = [...classes].filter(
            (name) => !NOT_IN_TEMPLATE.has(name) && !template.includes(name)
        );
        expect(dead).toEqual([]);
    });

    it('no longer carries the rules of what Direct stopped drawing', () => {
        const css = compiled('expanded');
        for (const name of [
            'category-meta',
            'category-subtitle',
            'loading-indicator',
            'archive-unavailable-banner',
            // The strip shown beside an MPV/VLC session, gone with those
            // players (3R-LECTEURS-P18F-2-3): no page draws it any more.
            'guide-dock--external',
        ]) {
            expect(css).not.toContain(`.${name}`);
        }
        expect(css).not.toMatch(/(^|[\s,}])mat-paginator\b/);
    });

    it('stays under the build warning for a component sheet', () => {
        expect(compiled('compressed').length).toBeLessThan(
            COMPONENT_STYLE_WARNING_BYTES
        );
    });
});
