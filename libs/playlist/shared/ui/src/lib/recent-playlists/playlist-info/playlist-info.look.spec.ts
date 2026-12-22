import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 3R-ECRANS-IPTVNATOR (Hugo, 19 Dec 2026 at 01:12): the fields and the ticks
// of every box are the ones of « Ajoute ton abonnement ». A value changed
// there is to be changed in the boxes: this says which. Compiled from the
// real sheets, as `welcome-account-phone.spec.ts`.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};
const compiled = (path: string): string =>
    compile(resolve(ROOT, path), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');

const PLAYLISTS = 'libs/playlist/shared/ui/src/lib/recent-playlists';
const PARTS = 'libs/ui/components/src/lib';
const screen = compiled(
    `${PLAYLISTS}/welcome-account/welcome-account.component.scss`
);
const boxes = compiled(`${PARTS}/dialog-shell/dialog-shell.component.scss`);
const kinds = compiled(
    `${PARTS}/xtream-content-selection/xtream-content-selection.component.scss`
);
const edit = compiled(
    `${PLAYLISTS}/playlist-info/playlist-info.component.scss`
);

/** Every declaration of the rules of `css` that name exactly `selector`. */
function rule(css: string, selector: string): Record<string, string> {
    const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, list]) =>
            list
                .split(',')
                .map((s) => s.replace(/\s+/g, ' ').trim())
                .includes(selector)
        )
        .map(([, , body]) => body)
        .join('');
    expect(found).not.toBe('');
    return Object.fromEntries(
        found
            .split(';')
            .filter((line) => line.includes(':'))
            .map((line) => {
                const at = line.indexOf(':');
                return [
                    line.slice(0, at).trim(),
                    line
                        .slice(at + 1)
                        .replace(/\s+/g, ' ')
                        .trim(),
                ];
            })
    );
}

/** A `--welcome-*` name, read as the app's token the screen gives it. */
function token(value: string): string {
    const name = /^var\((--welcome-[a-z-]+)\)$/.exec(value)?.[1];
    return name ? rule(screen, ':host')[name] : value;
}
const px = (value: string): number => Number.parseFloat(value);

describe('a box wears the fields of « Ajoute ton abonnement »', () => {
    const FIELD =
        '.app-dialog__body .mat-mdc-form-field.mat-form-field-appearance-outline';
    const field = rule(boxes, FIELD);
    const frame = rule(boxes, `${FIELD} .mat-mdc-text-field-wrapper`);
    const label = rule(
        boxes,
        `${FIELD} .mdc-notched-outline .mat-mdc-floating-label.mdc-floating-label`
    );

    it('the box of a field: its height, its corners, its line, its ground', () => {
        const mine = rule(screen, '.welcome-field__box');

        expect(
            px(field['--mat-form-field-container-height']) +
                2 * px(frame['border'])
        ).toBe(px(mine['height']));
        expect(frame['border-radius']).toBe(mine['border-radius']);
        expect(field['--mat-form-field-outlined-container-shape']).toBe(
            mine['border-radius']
        );
        expect(frame['transition']).toBe(mine['transition']);
        expect(mine['border']).toBe('1px solid var(--welcome-line)');
        expect(token('var(--welcome-line)')).toContain('--app-line-strong');
        expect(frame['border']).toBe('1px solid var(--app-line-strong)');
        expect(token(mine['background'])).toContain('--app-widget-bg');
        expect(frame['background']).toBe('var(--app-widget-bg)');
    });

    it("the line of the field in use is the screen's violet", () => {
        expect(
            token(
                rule(screen, '.welcome-field__box:focus-within')['border-color']
            )
        ).toContain('--app-selection-color');
        expect(
            rule(boxes, `${FIELD}.mat-focused .mat-mdc-text-field-wrapper`)[
                'border-color'
            ]
        ).toBe('var(--app-selection-color)');
        expect(
            rule(
                boxes,
                `${FIELD}.mat-form-field-invalid .mat-mdc-text-field-wrapper`
            )['border-color']
        ).toBe('var(--app-danger-text)');
    });

    it("Material's own outline never shows under that line", () => {
        const outlines = Object.entries(field).filter(([name]) =>
            name.endsWith('outline-color')
        );

        expect(outlines).toHaveLength(7);
        for (const [, value] of outlines) expect(value).toBe('transparent');
    });

    it('a label sits whole over its field, where a click reaches it', () => {
        const mine = rule(screen, '.welcome-field__label');

        for (const size of ['text-size', 'text-populated-size']) {
            expect(field[`--mat-form-field-outlined-label-${size}`]).toBe(
                mine['font-size']
            );
        }
        expect(field['--mat-form-field-outlined-label-text-weight']).toBe(
            mine['font-weight']
        );
        // The label's line and the gap under it, above the box.
        expect(px(frame['margin-top'])).toBe(
            px(label['line-height']) + px(mine['margin-bottom'])
        );
        expect(label['bottom']).toBe(
            `calc(100% + ${px(mine['margin-bottom']) + px(frame['border'])}px)`
        );
        expect(label['transform']).toBe('none !important');
        expect(label['pointer-events']).toBe('auto');
        // Material cuts what starts before its notch: « Nom » read « om ».
        expect(
            rule(
                boxes,
                `${FIELD} .mdc-notched-outline .mdc-notched-outline__notch`
            )['clip-path']
        ).toBe('none');
    });

    it('what is typed, and what waits to be', () => {
        const mine = rule(screen, '.welcome-field__input');

        const typed = rule(boxes, `${FIELD} .mat-mdc-input-element`);

        expect(typed['font-size']).toBe(mine['font-size']);
        // On its baseline, a text smaller than Material's 16px line made the
        // box 53px tall.
        expect(typed['vertical-align']).toBe('top');
        expect(
            rule(boxes, `${FIELD} .mat-mdc-input-element::placeholder`)[
                'opacity'
            ]
        ).toBe('1');
    });
});

describe("a box wears the tick of « N'afficher que le français »", () => {
    const tick = rule(screen, '.welcome-french__box');
    const mark = rule(screen, '.welcome-french__box svg');
    const CHECKED =
        '.mdc-checkbox__native-control:checked ~ .mdc-checkbox__background';

    it.each([
        ['what an account loads', kinds, 'mat-checkbox ::ng-deep'],
        [
            'the automatic update',
            edit,
            '.playlist-info-body mat-checkbox ::ng-deep',
        ],
    ])('%s', (_, sheet, at) => {
        const frame = rule(sheet, `${at} .mdc-checkbox`);
        const box = rule(sheet, `${at} .mdc-checkbox__background`);

        expect([frame['width'], frame['height']]).toEqual([
            tick['width'],
            tick['height'],
        ]);
        expect(box['border-radius']).toBe(tick['border-radius']);
        expect(tick['border']).toContain(box['border-width']);
        expect(rule(sheet, `${at} .mdc-checkbox__checkmark`)['width']).toBe(
            mark['width']
        );
        expect(rule(sheet, `${at} ${CHECKED}`)['background']).toContain(
            'var(--app-chosen-bg'
        );
        expect(
            rule(
                screen,
                '.welcome-french__input:checked + .welcome-french__box'
            )['background']
        ).toContain('var(--app-chosen-bg');
    });
});

describe('« Modifier le compte » speaks as « Ajoute ton abonnement »', () => {
    const fr = JSON.parse(
        readFileSync(resolve(ROOT, 'apps/web/src/assets/i18n/fr.json'), 'utf8')
    );
    const added = fr.WELCOME.ACCOUNT;

    it('the same field has the same name on both', () => {
        const edited = fr.HOME.PLAYLISTS.INFO_DIALOG;

        expect(edited.PLAYLIST_DETAILS).toBe('Modifier le compte');
        expect([
            edited.TITLE,
            edited.SERVER_URL,
            edited.USERNAME,
            edited.PASSWORD,
        ]).toEqual([added.NAME, added.SERVER, added.USERNAME, added.PASSWORD]);
        expect(fr.HOME.XTREAM_PLAYLIST.SERVER_URL).toBe(added.SERVER);
        expect(fr.HOME.XTREAM_PLAYLIST.USERNAME).toBe(added.USERNAME);
    });
});
