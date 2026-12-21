import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (path: string) =>
    readFileSync(join(__dirname, path), 'utf8')
        .split(/\r?\n/)
        .filter((line) => !line.trim().startsWith('//'))
        .join('\n');
const SHEET = '../../../../../../ui/components/src/lib/season-container';
const offline = read('download-offline-detail.component.scss');
const rows = read(`${SHEET}/episode-item.component.scss`);
const tabs = read(`${SHEET}/season-tabs.component.scss`);
const list = read(`${SHEET}/season-container.component.scss`);

/**
 * The declarations of the first rule opened by `selector` past `from`, its
 * nested rules left out, on one line.
 */
function rule(sheet: string, selector: string, from = ''): string {
    const start = sheet.indexOf(`${selector} {`, sheet.indexOf(from));
    expect(start).toBeGreaterThan(-1);
    const body = sheet.slice(start + selector.length + 2);
    const end = body.search(/\n\s*(\}|[&.][^\n;]*\{)/);
    return body.slice(0, end).replace(/\s+/g, ' ');
}

/**
 * 3R-ECRANS-IPTVNATOR (Hugo, 19 Dec 2026 at 01:12): the seasons and the
 * episodes of a downloaded series are the series sheet's. A value changed
 * there is to be changed here: this says which.
 */
describe("a downloaded series wears the series sheet's values", () => {
    const row = ':host(.episode-list-item) {';

    it.each([
        {
            part: 'the seasons',
            mine: rule(offline, '.offline-detail__season-tab'),
            sheet: rule(tabs, '.season-tabs__pill', '.season-tabs--text'),
            values: [
                'padding: 8px 12px;',
                'font-size: 14px;',
                'font-weight: 400;',
                'line-height: 1.3;',
                'color: var(--app-muted-color, #9494a4);',
                'transition: background 130ms ease;',
            ],
        },
        {
            part: 'the line under the chosen season',
            mine: rule(offline, '&::after', '.offline-detail__season-tabs'),
            sheet: rule(tabs, '.season-tabs__line', '.season-tabs--text'),
            values: [
                'height: 3px;',
                'border-radius: 3px;',
                'background: var( --app-series-season-line, var(--app-selection-color, #7c5cff) );',
                'transition-duration: 300ms;',
                'transition-timing-function: cubic-bezier(0.2, 0.7, 0.3, 1);',
            ],
        },
        {
            part: 'the card',
            mine: rule(offline, '.offline-detail__episode-list'),
            sheet: rule(list, '.episodes-list'),
            values: [
                'border-radius: 18px;',
                'overflow: hidden;',
                'background: var(--app-series-episodes-bg, var(--app-widget-bg));',
            ],
        },
        {
            part: 'a row',
            mine: rule(offline, '.offline-detail__episode'),
            sheet: rule(rows, ':host(.episode-list-item)'),
            values: [
                'column-gap: 15px;',
                'border-bottom: 1px solid var( --app-series-episode-line, color-mix(in srgb, var(--app-on-surface) 7%, transparent) );',
                'background-color 130ms ease, padding-left 130ms ease;',
            ],
        },
        {
            part: 'the still',
            mine: rule(offline, '.offline-detail__thumb'),
            sheet: rule(rows, '.episode-item__thumb', row),
            values: ['height: 84px;', 'border-radius: 8px;'],
        },
        {
            part: 'the number',
            mine: rule(offline, '.offline-detail__coordinate'),
            sheet: rule(rows, '.episode-item__number', row),
            values: [
                'color: var(--app-series-episode-number,',
                'font-size: 14px;',
            ],
        },
        {
            part: 'the buttons',
            mine: rule(offline, '.offline-detail__action'),
            sheet: rule(rows, '.episode-item__action', row),
            values: [
                'width: 35px;',
                'height: 27px;',
                'padding: 5px 9px;',
                'border-radius: 9px;',
            ],
        },
    ])('$part', ({ mine, sheet, values }) => {
        for (const value of values) {
            expect(sheet).toContain(value);
            expect(mine).toContain(value);
        }
    });

    it("takes nothing from IPTVnator's kit any more", () => {
        expect(offline).not.toMatch(/app-controls|mat-flat-button/);
    });
});
