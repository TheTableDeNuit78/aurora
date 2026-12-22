import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 3R-ECRANS-IPTVNATOR-TOUS-SUPPRIMER-OU-REFAIRE-F5 (9/n, Hugo, 19 Dec 2026:
// « tous les écrans que IPTVnator a, soit les supprimer, soit les refaire »):
// inside the old modal's frame (styles.dialog-shell.spec.ts), six boxes still
// had IPTVnator's contents. Compiled from the real sheets.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const source = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

function compiled(path: string): string {
    return compile(resolve(ROOT, path), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    })
        .css.replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ');
}

/** The declarations of the rules whose selector list holds `selector`. */
function declarations(sheet: string, selector: string): string {
    return [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selectors]) =>
            selectors.split(',').some((value) => value.trim() === selector)
        )
        .map(([, , body]) => body.trim())
        .join(' ');
}

const UNSAVED =
    'apps/web/src/app/settings/settings-unsaved-changes-dialog.component.ts';
const DELETE_ALL =
    'apps/web/src/app/settings/settings-delete-all-playlists-dialog.component';
const CLEANUP =
    'libs/playlist/shared/ui/src/lib/source-health/source-cleanup-dialog.component';
const SERIES =
    'libs/portal/downloads/feature/src/lib/downloaded-series-dialog.component';
const EPISODE =
    'libs/ui/components/src/lib/season-container/episode-info-dialog.component';
const GUIDE =
    'libs/ui/components/src/lib/channel-list-container/epg-mapping-dialog/epg-mapping-dialog.component';
const TMDB =
    'libs/ui/components/src/lib/tmdb-match-dialog/tmdb-match-dialog.component';
const DROP =
    'libs/workspace/shell/feature/src/lib/playlist-drop-overlay/playlist-drop-overlay.component';

describe("what the small boxes hold is the old app's, not the kit's", () => {
    it.each([
        ['unsaved changes', [UNSAVED]],
        ['delete everything', [`${DELETE_ALL}.html`, `${DELETE_ALL}.scss`]],
        ['clean the accounts', [`${CLEANUP}.ts`, `${CLEANUP}.scss`]],
        ['a downloaded series', [`${SERIES}.html`, `${SERIES}.scss`]],
        ['an episode', [`${EPISODE}.ts`, `${EPISODE}.scss`]],
        ['the guide of a channel', [`${GUIDE}.html`, `${GUIDE}.scss`]],
        ['drop a file', [`${DROP}.html`, `${DROP}.scss`]],
    ])('%s: no Material colour, capitals, code font nor emoji', (_, files) => {
        const text = files.map(source).join('\n');
        expect(text).not.toMatch(
            /--mat-sys|text-transform|letter-spacing|monospace|font-family/
        );
        expect(text).not.toMatch(/\p{Emoji_Presentation}/u);
        // A greyed text has a named colour; the veil alone fades in.
        expect(text.match(/(?<![-\w])opacity:[^;]*/g) ?? []).toEqual(
            files[0].startsWith(DROP) ? ['opacity: 0', 'opacity: 1'] : []
        );
    });

    // The app's secondary button paints Material's filled button alone: on an
    // outlined one, « Réessayer » kept the kit's oval and its purple.
    it.each([GUIDE, TMDB])('%s: « try again » is a filled button', (path) => {
        const html = source(`${path}.html`);
        expect(html).not.toContain('mat-stroked-button');
        expect(html).toMatch(
            /mat-flat-button\s+type="button"\s+class="app-dialog__secondary /
        );
    });

    it('the guide of a channel: as tall whatever the number of channels', () => {
        const sheet = compiled(`${GUIDE}.scss`);
        expect(declarations(sheet, ':host')).toContain(
            '--epg-mapping-list: clamp(160px, 100vh - 400px, 320px);'
        );
        const list = declarations(sheet, '.epg-mapping-results');
        expect(list).toContain('height: var(--epg-mapping-list);');
        expect(list).not.toContain('max-height');
        expect(list).toContain('overflow-y: auto;');
    });

    it.each([
        [DELETE_ALL, '.settings-delete-dialog__summary-item'],
        [CLEANUP, '.source-row'],
        [SERIES, '.downloaded-series-dialog__episode'],
        [GUIDE, '.epg-mapping-result'],
    ])('%s: each row is in the 9px frame', (path, row) => {
        const frame = declarations(compiled(`${path}.scss`), row);
        expect(frame).toContain('border: 1px solid var(--app-separator);');
        expect(frame).toContain('border-radius: 9px;');
    });

    it('names the colour of what counts: Material greys what inherits', () => {
        const color = (path: string, selector: string) =>
            declarations(compiled(`${path}.scss`), selector).match(
                /(?<![-\w])color: ([^;]+);/
            )?.[1];
        expect([
            color(DELETE_ALL, '.settings-delete-dialog__title'),
            color(CLEANUP, '.cleanup__group'),
            color(SERIES, '.downloaded-series-dialog__name'),
            color(EPISODE, '.episode-info__plot'),
            color(DROP, '.drop-overlay__title'),
        ]).toEqual(Array(5).fill('var(--app-on-surface)'));
        expect(color(CLEANUP, '[data-status=failed] .source-meta')).toBe(
            'var(--app-danger-text)'
        );
        expect(source(UNSAVED)).toMatch(
            /__invalid-hint \{[^}]*color: var\(--app-danger-text\);/
        );
    });

    it("draws the drop's veil and box as the old modal, without a blur", () => {
        const sheet = compiled(`${DROP}.scss`);
        expect(sheet).not.toContain('backdrop-filter');
        expect(sheet).not.toContain('dashed');
        expect(declarations(sheet, '.drop-overlay__backdrop')).toContain(
            'background: var(--app-dialog-backdrop, rgba(0, 0, 0, 0.55));'
        );
        const card = declarations(sheet, '.drop-overlay__card');
        expect(card).toContain('border-radius: 18px;');
        expect(card).toContain('background: var(--app-content-bg);');
        expect(card).toContain('box-shadow: 0 18px 50px rgba(0, 0, 0, 0.6);');
    });

    // A chosen box kept its full violet while nothing could be changed.
    it('pales a checkbox nobody can change', () => {
        expect(
            declarations(
                compiled(`${CLEANUP}.scss`),
                'mat-checkbox.mat-mdc-checkbox-disabled ::ng-deep .mdc-checkbox'
            )
        ).toContain('opacity: 0.4;');
    });
});
