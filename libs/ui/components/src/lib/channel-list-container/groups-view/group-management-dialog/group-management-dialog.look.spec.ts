import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// 3R-ECRANS-IPTVNATOR (Hugo, 19 Dec 2026 at 01:12): the box of an M3U list's
// groups was still IPTVnator's. It asks what « Catégories à afficher » asks, so
// it is the same box: every measure is compared to it, from the real sheets.
const ROOT = process.cwd();
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};
const sheet = (path: string): string =>
    compile(resolve(ROOT, path), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    })
        .css.replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ');

const GROUPS = sheet(
    'libs/ui/components/src/lib/channel-list-container/groups-view/group-management-dialog/group-management-dialog.component.scss'
);
const CATEGORIES = sheet(
    'libs/portal/xtream/feature/src/lib/category-management-dialog/category-management-dialog.component.scss'
);

/** What every rule of `css` about `part` declares, by the rest of its selector. */
function rules(css: string, part: string): Record<string, string[]> {
    const found: Record<string, string[]> = {};
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        for (const one of selectors.split(',').map((s) => s.trim())) {
            const rest = one.slice(part.length);
            // Not `.bulk-actions` for `.bulk-action`.
            if (!one.startsWith(part) || /^[\w-]/.test(rest)) continue;
            found[rest] = [
                ...(found[rest] ?? []),
                ...body
                    .split(';')
                    .map((line) => line.trim())
                    .filter(Boolean),
            ].sort();
        }
    }
    return found;
}

describe("the groups' box is « Catégories à afficher »", () => {
    it.each([
        ['the column', '.group-management', '.category-management'],
        ['the field', '.search-inline', '.search-inline'],
        ['the magnifier', '.search-inline__icon', '.search-inline__icon'],
        ['its cross', '.search-inline__clear', '.search-inline__clear'],
        ['the line over the list', '.header-actions', '.header-actions'],
        ['« N/M affichés »', '.selection-info', '.selection-info'],
        ['« Tout » and « Rien »', '.bulk-action', '.bulk-action'],
        ['their gap', '.bulk-actions', '.bulk-actions'],
        ['the list', '.groups-list', '.categories-list'],
        ['a row and its tick', '.group-item', '.category-item'],
        ['a name', '.group-name', '.category-name'],
        ['a count', '.item-count', '.item-count'],
        ['nothing found', '.empty-message', '.empty-message'],
    ])('%s', (_, mine, theirs) => {
        const expected = rules(CATEGORIES, theirs);

        expect(Object.keys(expected).length).toBeGreaterThan(0);
        expect(rules(GROUPS, mine)).toEqual(expected);
    });

    it('a row has the 13px tick, the list its frame', () => {
        expect(
            rules(GROUPS, '.group-item')[
                ' mat-checkbox ::ng-deep .mdc-checkbox__background'
            ]
        ).toContain('width: 13px');
        expect(rules(GROUPS, '.groups-list')['']).toContain(
            'border: 1px solid var(--app-separator, #24242e)'
        );
    });

    it('speaks as it does', () => {
        const fr = JSON.parse(
            readFileSync(
                resolve(ROOT, 'apps/web/src/assets/i18n/fr.json'),
                'utf8'
            )
        );
        const mine = fr.CHANNELS.GROUP_MANAGEMENT;
        const theirs = fr.XTREAM.CATEGORY_MANAGEMENT;

        expect(mine.TITLE).toBe('Groupes à afficher');
        for (const word of [
            'ALL',
            'NONE',
            'HINT',
            'SELECT_ALL',
            'DESELECT_ALL',
            'SELECT_FILTERED',
            'DESELECT_FILTERED',
            'SEARCH_PLACEHOLDER',
            'SAVE',
        ]) {
            expect(mine[word]).toBe(theirs[word]);
        }
    });
});
