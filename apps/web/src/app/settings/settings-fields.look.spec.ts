import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';

// 3R-ECRANS-IPTVNATOR (Hugo, 19 Dec 2026 at 01:12): what is typed on a page of
// the settings goes in the page's own field, the mock-up's search; a guide
// source tells its state as « Santé des serveurs » tells a server's. A value
// changed there is to be changed here: this says which. Compiled from the real
// sheets, as `playlist-info.look.spec.ts`.
const ROOT =
    basename(process.cwd()) === 'web'
        ? resolve(process.cwd(), '../..')
        : process.cwd();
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

const SETTINGS = 'apps/web/src/app/settings';
const fields = compiled(`${SETTINGS}/settings-fields.scss`);
const search = compiled(`${SETTINGS}/settings-page-head.component.scss`);
const sources = compiled(`${SETTINGS}/settings-epg-section.component.scss`);
const state = compiled(
    'libs/ui/epg/src/lib/epg-source-status/epg-source-status.component.scss'
);
const health = compiled(
    'libs/workspace/shell/feature/src/lib/workspace-sources/server-health.component.scss'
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
const px = (value: string): number => Number.parseFloat(value);

const FIELD =
    '.settings-container .mat-mdc-form-field.mat-form-field-appearance-outline:has(input.mat-mdc-input-element)';

describe("a typed field of the settings is the page's search", () => {
    const field = rule(fields, FIELD);
    const frame = rule(fields, `${FIELD} .mat-mdc-text-field-wrapper`);
    const mine = rule(search, '.settings-search');

    it('its height, its line, its ground and its text', () => {
        expect(
            px(field['--mat-form-field-container-height']) +
                2 * px(frame['border'])
        ).toBe(px(mine['height']));
        // What is typed is 24px tall: the box grows with a larger padding.
        expect(
            2 * px(field['--mat-form-field-container-vertical-padding']) + 24
        ).toBe(px(field['--mat-form-field-container-height']));
        expect(frame['border']).toBe(mine['border']);
        expect(frame['background']).toBe(mine['background']);
        expect(
            rule(fields, `${FIELD} .mat-mdc-input-element`)['font-size']
        ).toBe(mine['font-size']);
    });

    it('in use, its violet and its halo', () => {
        const used = rule(
            fields,
            `${FIELD}.mat-focused .mat-mdc-text-field-wrapper`
        );
        const searched = rule(search, '.settings-search:focus-within');

        expect(used['border-color']).toBe(searched['border-color']);
        expect(used['box-shadow']).toBe(searched['box-shadow']);
    });

    it('a field its row names leaves no room for a name', () => {
        expect(px(frame['margin-top'])).toBe(24);
        expect(
            px(
                rule(
                    fields,
                    `${FIELD} .mat-mdc-text-field-wrapper.mdc-text-field--no-label`
                )['margin-top']
            )
        ).toBe(0);
    });

    it('a list keeps its compact box', () => {
        const selectors = [...fields.matchAll(/([^{}]+)\{/g)].map(([, list]) =>
            list.replace(/\s+/g, ' ').trim()
        );

        expect(selectors.length).toBeGreaterThan(5);
        for (const selector of selectors) {
            for (const one of selector.split(/,(?![^(]*\))/)) {
                expect(one.trim().startsWith(FIELD)).toBe(true);
            }
        }
    });
});

describe('a guide source tells its state as a server tells its own', () => {
    it('the same dot', () => {
        const dot = rule(state, '.status::before');
        const server = rule(health, '.dot');

        for (const name of ['width', 'height', 'border-radius', 'flex']) {
            expect(dot[name]).toBe(server[name]);
        }
    });

    it('the same green and the same orange', () => {
        const inks = rule(health, ':host');

        expect(rule(health, '.dot--ok')['background']).toBe('var(--ok)');
        expect(rule(health, '.dot--slow')['background']).toBe('var(--slow)');
        expect(rule(state, '.status--fresh::before')['background']).toBe(
            inks['--ok']
        );
        expect(rule(state, '.status--stale::before')['background']).toBe(
            inks['--slow']
        );
    });

    // 3R-EPG-LIEN-FAUX-POUSSE-DESSOUS-F4 (20 Dec 2026): the red line pushed
    // all that follows by 26 px.
    it('keeps the room of the line that says an address is wrong', () => {
        const room = rule(
            sources,
            '.epg-source-row .mat-mdc-form-field-subscript-wrapper'
        )['min-height'];
        const text = rule(
            fields,
            `${FIELD} .mat-mdc-form-field-subscript-wrapper`
        );
        const error = rule(fields, `${FIELD} .mat-mdc-form-field-error`);
        const line = px(text['font-size']) * Number(text['line-height']);

        expect(line).toBeGreaterThan(0);
        expect(px(room)).toBeGreaterThanOrEqual(line + px(error['margin-top']));
    });

    it("stands level with the address's box, whatever is under it", () => {
        const height = rule(search, '.settings-search')['height'];

        for (const part of ['state', 'actions']) {
            expect(rule(sources, `.epg-source-row__${part}`)['height']).toBe(
                height
            );
        }
        expect(rule(sources, '.epg-source-row')['align-items']).toBe('start');
    });
});
