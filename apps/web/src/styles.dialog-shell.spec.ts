import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// C531 (5/n, « 531 fait tes avis », Hugo #2356, 16 Dec 2026): in Aurora,
// every dialog in the kit's shell is the old modal (`notes/ecrans-ancien/
// communs.md` § D) — its veil, box, head, cross, body and opening — through
// `--app-dialog-*` tokens that only Aurora declares; the other themes keep
// the kit's dialog. Compiled from the real sheets, as `m3-theme.spec.ts`.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

function compiled(path: string): string {
    return compile(resolve(ROOT, path), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    })
        .css.replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ');
}

const THEME = compiled('apps/web/src/m3-theme.scss');
const GLOBAL = compiled('apps/web/src/styles.scss');
const SHELL = compiled(
    'libs/ui/components/src/lib/dialog-shell/dialog-shell.component.scss'
);

/** Material's own sheets, as its library carries them. */
const LIBRARY = resolve(ROOT, 'node_modules/@angular/material/fesm2022');
const MATERIAL = readdirSync(LIBRARY)
    .filter((name) =>
        /^_?(?:menu|select|snack-bar|tooltip)\b.*\.mjs$/.test(name)
    )
    .map((name) => readFileSync(resolve(LIBRARY, name), 'utf8'))
    .join('');

/** Every rule of a sheet: its selector list and its declarations. */
function rules(sheet: string): { selectors: string[]; body: string }[] {
    return [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
        ([, selectors, body]) => ({
            selectors: selectors.split(',').map((value) => value.trim()),
            body: body.trim(),
        })
    );
}

/** The declarations of the rules whose selector list holds `selector`. */
function declarations(sheet: string, selector: string): string {
    return rules(sheet)
        .filter(({ selectors }) => selectors.includes(selector))
        .map(({ body }) => body)
        .join(' ');
}

const AURORA = 'html [data-app-theme=aurora]';

describe('the dialog shell drawn as the old modal in Aurora (C531)', () => {
    it("declares the old modal's measures and colours in Aurora", () => {
        const aurora = declarations(THEME, AURORA);
        for (const token of [
            '--app-dialog-backdrop: rgba(0, 0, 0, 0.55);',
            '--app-dialog-backdrop-filter: none;',
            '--app-dialog-radius: 18px;',
            '--app-dialog-bg: #15151c;',
            '--app-dialog-edge: #24242e;',
            '--app-dialog-shadow: 0 18px 50px rgba(0, 0, 0, 0.6);',
            '--app-dialog-header-padding: 14px 38px 14px 16px;',
            '--app-dialog-heading-min-height: 24px;',
            '--app-dialog-icon-display: none;',
            '--app-dialog-title-size: 15px;',
            '--app-dialog-title-weight: 700;',
            '--app-dialog-close-top: 12px;',
            '--app-dialog-close-size: 24px;',
            '--app-dialog-close-icon-size: 16px;',
            '--app-dialog-close-color: #8b8b94;',
            '--app-dialog-body-padding: 16px;',
            '--app-dialog-body-padding-bottom-with-footer: 0px;',
            '--app-dialog-footer-padding: 14px 16px 16px;',
            '--app-dialog-footer-edge: none;',
            '--app-dialog-enter-transform: translateY(6px);',
            '--app-dialog-enter-easing: cubic-bezier(0.2, 0.7, 0.3, 1);',
            '--app-dialog-enter-duration: 130ms;',
        ]) {
            expect(aurora).toContain(token);
        }
    });

    it('leaves the other themes the kit dialog: only Aurora declares a dialog token', () => {
        const declaring = rules(THEME).filter(({ body }) =>
            /--app-dialog-[\w-]+\s*:/.test(body)
        );
        expect(declaring.length).toBeGreaterThan(0);
        for (const { selectors } of declaring) {
            expect(selectors).toEqual([AURORA]);
        }
    });

    it("frames and opens every dialog from the tokens, the kit's values after them", () => {
        const container = declarations(THEME, 'html .mat-mdc-dialog-container');
        expect(container).toContain(
            '--mat-dialog-container-shape: var(--app-dialog-radius, 16px);'
        );
        expect(container).toContain(
            '--mat-dialog-container-color: var(--app-dialog-bg, var(--app-widget-bg));'
        );
        expect(container).toContain(
            '--mat-dialog-container-elevation-shadow: var(--app-dialog-shadow, var(--app-popover-shadow));'
        );
        const surface = declarations(THEME, 'html .mat-mdc-dialog-surface');
        expect(surface).toContain(
            'border: 1px solid var(--app-dialog-edge, var(--app-line-strong));'
        );
        // Over Material's resting `scale(0.8)`, under its open state.
        expect(surface).toContain(
            'transform: var(--app-dialog-enter-transform, scale(0.8));'
        );
        expect(surface).toContain(
            'transition-timing-function: var(--app-dialog-enter-easing, cubic-bezier(0, 0, 0.2, 1));'
        );
        expect(surface).toContain(
            'transition-duration: var(--app-dialog-enter-duration, var(--mat-dialog-transition-duration, 0ms));'
        );
        expect(
            declarations(THEME, 'html .mat-mdc-dialog-inner-container')
        ).toContain(
            'transition-duration: var(--app-dialog-enter-duration, var(--mat-dialog-transition-duration, 0ms));'
        );
    });

    it('lays the old veil under a shell dialog only: any other keeps its blur', () => {
        expect(declarations(GLOBAL, '.cdk-overlay-dark-backdrop')).toBe(
            'background: var(--app-popover-backdrop); backdrop-filter: blur(6px);'
        );
        const veils = rules(GLOBAL).filter(({ selectors }) =>
            selectors.some((selector) =>
                /^\.cdk-overlay-dark-backdrop:has\(/.test(selector)
            )
        );
        expect(veils.map(({ selectors }) => selectors)).toEqual([
            [
                '.cdk-overlay-dark-backdrop:has(+ .cdk-global-overlay-wrapper app-dialog-shell)',
                '.cdk-overlay-dark-backdrop:has(~ .cdk-overlay-pane app-dialog-shell)',
            ],
        ]);
        expect(veils[0].body).toBe(
            'background: var(--app-dialog-backdrop, var(--app-popover-backdrop)); backdrop-filter: var(--app-dialog-backdrop-filter, blur(6px));'
        );
        // Its 130ms fade, never under reduced motion nor without animations.
        const motion = GLOBAL.slice(
            GLOBAL.indexOf('@media (prefers-reduced-motion: no-preference) {')
        );
        expect(motion).toContain(
            '.cdk-overlay-dark-backdrop.cdk-overlay-backdrop-showing:not(.cdk-overlay-backdrop-noop-animation):has(+ .cdk-global-overlay-wrapper app-dialog-shell)'
        );
        expect(motion).toContain(
            'transition-duration: var(--app-dialog-enter-duration, 400ms);'
        );
    });

    // An image may fall before Material takes them away: any fade, even 1ms,
    // would still paint its start there.
    it('hides a closed dialog and its veil from the next image on', () => {
        for (const veil of [
            '.cdk-overlay-dark-backdrop',
            '.account-full-backdrop',
            '.catalog-choice-backdrop',
        ]) {
            expect(
                declarations(
                    GLOBAL,
                    `${veil}:not(.cdk-overlay-backdrop-showing)`
                )
            ).toBe('transition: none;');
        }
        expect(
            declarations(
                THEME,
                'html .mdc-dialog--closing .mat-mdc-dialog-inner-container'
            )
        ).toBe('transition: none;');
    });

    it('keeps one veil to the eye under a dialog that follows another', () => {
        expect(
            declarations(
                GLOBAL,
                '.cdk-overlay-dark-backdrop.app-dialog-veil-holds:not(.cdk-overlay-backdrop-showing)'
            )
        ).toBe('transition: opacity 1s step-end;');
        expect(
            declarations(
                GLOBAL,
                '.cdk-overlay-dark-backdrop.app-dialog-veil-follows'
            )
        ).toBe('transition: none;');
    });

    // Material starts them all at opacity 0: the first image after the click
    // would be an empty one.
    it('opens a dialog, a menu, a list and a toast 16ms in', () => {
        for (const entering of [
            '.mat-mdc-menu-panel',
            '.mat-select-panel-animations-enabled',
            '.mat-snack-bar-container-animations-enabled.mat-snack-bar-container-enter',
        ]) {
            expect(MATERIAL).toContain(`${entering} {`);
            expect(
                declarations(GLOBAL, `.cdk-overlay-pane ${entering}`)
            ).toContain('animation-delay: -16ms;');
        }
        for (const box of [
            'html .mat-mdc-dialog-surface',
            'html .mat-mdc-dialog-inner-container',
        ]) {
            expect(declarations(THEME, box)).toContain(
                'transition-delay: -16ms;'
            );
        }
        // A dialog's veil with its box, and only while it opens.
        const veil = expect.stringContaining(
            '.cdk-overlay-backdrop-showing:not('
        );
        expect(
            rules(GLOBAL)
                .filter(({ body }) => body.includes('transition-delay: -16ms'))
                .map(({ selectors }) => selectors)
        ).toEqual([[veil, veil]]);
    });

    // Material keeps a closed menu 125ms and a closed list 100ms, for a fade
    // under a veil that takes the next click; a closed toast 75ms, which the
    // next one waits out before it shows (5-MESSAGES-FERMENT-D-UN-COUP-F8).
    it('takes a closed menu, list or toast away at once, as a closed dialog', () => {
        for (const [
            leaving,
            exit,
            ours = 'animation-duration: 0s; animation-delay: 0s;',
        ] of [
            [
                '.mat-mdc-menu-panel.mat-menu-panel-exit-animation',
                '_mat-menu-exit 100ms 25ms linear forwards',
            ],
            [
                '.mat-select-panel-animations-enabled.mat-select-panel-exit',
                '_mat-select-exit 100ms linear forwards',
            ],
            [
                '.mat-snack-bar-container-animations-enabled.mat-snack-bar-container-exit',
                '_mat-snack-bar-exit 75ms cubic-bezier(0.4, 0, 1, 1) forwards',
                // At 0s, a still page never tells its end: 200ms.
                'animation-duration: 1ms; visibility: hidden;',
            ],
        ]) {
            // Renamed by the library, our rule would no longer do anything;
            // without its `forwards`, the panel would show again.
            expect(MATERIAL).toContain(`${leaving} {\\n  animation: ${exit};`);
            expect(declarations(GLOBAL, `.cdk-overlay-pane ${leaving}`)).toBe(
                ours
            );
        }
        // A closed tooltip, 75ms: hidden at once instead, its animation left
        // as it is, whose end alone has Material take the tooltip away
        // (5-BULLES-FERMENT-D-UN-COUP-F4).
        expect(MATERIAL).toContain(
            '.mat-mdc-tooltip-hide {\\n  animation: mat-mdc-tooltip-hide 75ms cubic-bezier(0.4, 0, 1, 1) forwards;'
        );
        expect(
            declarations(GLOBAL, '.cdk-overlay-pane .mat-mdc-tooltip-hide')
        ).toBe('visibility: hidden;');
    });

    it("draws the shell's head, cross, body and footer from the tokens", () => {
        const header = declarations(SHELL, '.app-dialog__header');
        expect(header).toContain(
            'padding: var(--app-dialog-header-padding, 20px 56px 16px 20px);'
        );
        expect(header).toContain(
            'align-items: var(--app-dialog-header-align, flex-start);'
        );
        expect(declarations(SHELL, '.app-dialog__icon')).toContain(
            'display: var(--app-dialog-icon-display, grid);'
        );
        expect(declarations(SHELL, '.app-dialog__heading')).toContain(
            'min-height: var(--app-dialog-heading-min-height, auto);'
        );
        const title = declarations(
            SHELL,
            '.app-dialog__header .app-dialog__title'
        );
        expect(title).toContain(
            'font-size: var(--app-dialog-title-size, 17px);'
        );
        expect(title).toContain(
            'font-weight: var(--app-dialog-title-weight, 600);'
        );
        const close = declarations(
            SHELL,
            '.app-dialog__header ~ .app-dialog__close'
        );
        expect(close).toContain('top: var(--app-dialog-close-top, 14px);');
        expect(close).toContain(
            '--mat-icon-button-state-layer-size: var(--app-dialog-close-size, 32px);'
        );
        expect(close).toContain(
            '--mat-icon-button-icon-color: var(--app-dialog-close-color, var(--app-body-color));'
        );
        expect(close).toContain(
            '--mat-icon-button-hover-state-layer-opacity: var(--app-dialog-close-hover-layer, 0.08);'
        );
        expect(
            declarations(
                SHELL,
                '.app-dialog__header ~ .app-dialog__close .mat-icon'
            )
        ).toContain('width: var(--app-dialog-close-icon-size, 18px);');
        expect(declarations(SHELL, 'app-dialog-shell')).toContain(
            '--mat-dialog-with-actions-content-padding: var(--app-dialog-body-padding, 20px) var(--app-dialog-body-padding, 20px) var(--app-dialog-body-padding-bottom-with-footer, var(--app-dialog-body-padding, 20px));'
        );
        expect(declarations(SHELL, '.app-dialog__footer')).toContain(
            'border-top: var(--app-dialog-footer-edge, 1px solid var(--app-widget-header-border));'
        );
    });

    // The mobile app, 3.31: a 24px cross in Aurora, 48px under the finger.
    it('answers a finger over 48px on its cross, a mouse on its drawing', () => {
        const CLOSE = '.app-dialog__header ~ .app-dialog__close';
        const touch = `@media (hover: none) and (pointer: coarse) { ${CLOSE} { --mat-icon-button-touch-target-display: block; } }`;
        expect(SHELL).toContain(touch);
        expect(declarations(SHELL.replace(touch, ''), CLOSE)).toContain(
            '--mat-icon-button-touch-target-display: none;'
        );
    });

    it('gives a row of any menu or list 48px under a finger, 36px under a mouse', () => {
        // Each row by its name: the theme's sheet holds the menus' too.
        for (const [sheet, row] of [
            [GLOBAL, '.mat-mdc-menu-panel .mat-mdc-menu-item'],
            [THEME, '.mat-mdc-select-panel .mat-mdc-option'],
        ]) {
            const [touch, selector] =
                [
                    ...sheet.matchAll(
                        /@media \(hover: none\) and \(pointer: coarse\) \{ ([^{}]*) \{ min-height: 48px; \} \}/g
                    ),
                ].find(([, name]) => name.endsWith(row)) ?? [];
            expect(selector).toBeDefined();
            expect(
                declarations(sheet.replace(touch ?? '', ''), selector ?? '')
            ).toContain('min-height: 36px;');
        }
    });

    // The sheet was 16.40 kB for the 15 the build accepts (19 Dec 2026): a
    // small button's rule holds its measures only, its look comes from
    // `app-dialog__secondary` beside it.
    it('dresses a small body button by both its classes, never the small one alone', () => {
        const small = declarations(
            SHELL,
            '.app-dialog__body .app-dialog__secondary--sm'
        );
        expect(small).toContain('--mat-button-filled-container-height: 32px;');
        expect(small).not.toContain('--mat-button-filled-container-color');
        expect(
            declarations(SHELL, '.app-dialog__body .app-dialog__secondary')
        ).toContain('--mat-button-filled-container-color: color-mix(');

        const templates = ['libs', 'apps/web/src'].map((root) =>
            readdirSync(resolve(ROOT, root), {
                recursive: true,
                encoding: 'utf8',
            })
                .filter((file) => /\.component\.(html|ts)$/.test(file))
                .map((file) => readFileSync(resolve(ROOT, root, file), 'utf8'))
                .join('\n')
        );
        const buttons = [
            ...templates
                .join('\n')
                .matchAll(/class="([^"]*\bapp-dialog__secondary--sm\b[^"]*)"/g),
        ].map(([, classes]) => classes.split(/\s+/));
        expect(buttons.length).toBeGreaterThan(0);
        for (const classes of buttons) {
            expect(classes).toContain('app-dialog__secondary');
        }
    });

    // The coque's preuve (18 Dec 2026, 02:10): a channel's band, since gone,
    // still cancelled the kit's 20px body in Aurora's 16px one and spilled 4px
    // past each side of the box; an episode's still and the trailer's frame
    // did the same.
    it("lets a child run edge to edge from the body's own padding, never a number", () => {
        const shell = declarations(SHELL, 'app-dialog-shell');
        expect(shell).toContain(
            '--app-dialog-bleed: calc(-1 * var(--app-dialog-body-padding, 20px));'
        );
        expect(shell).toContain(
            '--app-dialog-bleed-bottom: var(--app-dialog-bleed);'
        );
        // Sass keeps a custom property's value as written, over several
        // lines: its parentheses are tightened before reading it.
        expect(
            declarations(SHELL, 'app-dialog-shell:not(.app-dialog--footerless)')
                .replace(/\(\s+/g, '(')
                .replace(/\s+\)/g, ')')
        ).toContain(
            '--app-dialog-bleed-bottom: calc(-1 * var(--app-dialog-body-padding-bottom-with-footer, var(--app-dialog-body-padding, 20px)));'
        );

        // Every component that draws a shell dialog: its template and styles
        // (the .ts, its .html and .scss) cancel the body through the bleeds.
        const components = ['libs', 'apps/web/src'].map((root) =>
            readdirSync(resolve(ROOT, root), {
                recursive: true,
                encoding: 'utf8',
            })
                .filter((file) => file.endsWith('.component.ts'))
                .map((file) => resolve(ROOT, root, file))
        );
        const shellDialogs = ([] as string[])
            .concat(...components)
            .map((file) => {
                const sources = [
                    file,
                    file.replace(/\.ts$/, '.html'),
                    file.replace(/\.ts$/, '.scss'),
                ].filter((path) => existsSync(path));
                return {
                    file,
                    text: sources
                        .map((path) => readFileSync(path, 'utf8'))
                        .join('\n'),
                };
            })
            .filter(({ text }) => text.includes('<app-dialog-shell'));
        // 20 on 18 Dec 2026 (16 in the libraries, 4 in the app); a sweep
        // that found none would prove nothing.
        expect(shellDialogs.length).toBeGreaterThanOrEqual(15);

        const fixedBleed =
            /margin[\w-]*\s*:[^;{}]*-(16|20|24)px|calc\(100% \+ (32|40|48)px\)/;
        expect(
            shellDialogs
                .filter(({ text }) => fixedBleed.test(text))
                .map(({ file }) => file)
        ).toEqual([]);
        const bleeding = shellDialogs
            .filter(({ text }) => text.includes('var(--app-dialog-bleed'))
            .map(({ file }) => file.replace(/\\/g, '/').split('/').pop());
        expect(bleeding.sort()).toEqual([
            'episode-info-dialog.component.ts',
            'trailer-dialog.component.ts',
        ]);
    });
});
