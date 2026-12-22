import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 3R-ECRANS-IPTVNATOR (Hugo, 19 Dec 2026 at 01:12): the details of a channel
// were still IPTVnator's: a violet band, four tiles, panels, code lettering.
// The box « Choisir le bon guide », which opens from this one, is the model:
// its frames, its greys. Measured in the real sheets.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};
const FOLDER = 'libs/ui/components/src/lib/channel-list-container';
const sheet = (path: string): string =>
    compile(resolve(ROOT, FOLDER, path), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    })
        .css.replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ');

const DETAILS = sheet(
    'channel-details-dialog/channel-details-dialog.component.scss'
);
const GUIDE = sheet('epg-mapping-dialog/epg-mapping-dialog.component.scss');

/** What the rules of `css` that name exactly `selector` declare. */
function style(css: string, selector: string): Record<string, string> {
    const found: Record<string, string> = {};
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!selectors.split(',').some((one) => one.trim() === selector)) {
            continue;
        }
        for (const line of body.split(';')) {
            const colon = line.indexOf(':');
            if (colon > 0) {
                found[line.slice(0, colon).trim()] = line
                    .slice(colon + 1)
                    .trim();
            }
        }
    }
    return found;
}

const pick = (
    from: Record<string, string>,
    names: string[]
): Record<string, string | undefined> =>
    Object.fromEntries(names.map((name) => [name, from[name]]));

describe('the details of a channel are drawn as « Choisir le bon guide »', () => {
    it('a frame has the same line and corners, a row the same padding', () => {
        const theirs = style(GUIDE, '.epg-mapping-result');
        expect(theirs['border']).toBe('1px solid var(--app-separator)');

        expect(
            pick(style(DETAILS, '.channel-dialog__section dl'), [
                'border',
                'border-radius',
            ])
        ).toEqual(pick(theirs, ['border', 'border-radius']));
        const row = style(DETAILS, '.channel-dialog__row');
        expect(row['padding']).toBe(theirs['padding']);
        expect(
            style(DETAILS, '.channel-dialog__row + .channel-dialog__row')
        ).toEqual({ 'border-top': theirs['border'] });
    });

    it('a name is grey, its value is not, as what is chosen today', () => {
        const grey = style(GUIDE, '.epg-mapping-current span')['color'];
        const value = style(GUIDE, '.epg-mapping-current strong');
        expect(grey).toBe('var(--app-muted-color)');

        expect(style(DETAILS, '.channel-dialog__row dt')['color']).toBe(grey);
        expect(style(DETAILS, '.channel-dialog__row dd')['color']).toBe(
            value['color']
        );
        expect(
            pick(style(DETAILS, '.channel-dialog__head strong'), [
                'color',
                'font-weight',
            ])
        ).toEqual(pick(value, ['color', 'font-weight']));
        expect(
            pick(style(DETAILS, '.channel-dialog__row'), [
                'font-size',
                'line-height',
            ])
        ).toEqual(
            pick(style(GUIDE, '.epg-mapping-current'), [
                'font-size',
                'line-height',
            ])
        );
    });

    it('an address breaks inside the box', () => {
        const value = style(DETAILS, '.channel-dialog__row dd');
        expect(value['overflow-wrap']).toBe('anywhere');
        expect(value['min-width']).toBe('0');
    });

    it('nothing is left of the band, the tiles and the code lettering', () => {
        expect(DETAILS).not.toMatch(
            /gradient|monospace|uppercase|letter-spacing|box-shadow|--app-dialog-bleed|--mat-sys/
        );
        const html = readFileSync(
            resolve(
                ROOT,
                FOLDER,
                'channel-details-dialog/channel-details-dialog.component.html'
            ),
            'utf8'
        );
        expect(html).not.toMatch(/<code|hero|eyebrow|channel-stat|-panel/);
    });
});
