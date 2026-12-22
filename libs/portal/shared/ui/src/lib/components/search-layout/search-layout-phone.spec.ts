import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The search's frame on a phone held upright (3R-TEL-RECHERCHE-F5; Hugo, 7
// Dec 2026 at 19:53: « fait les autres ecrans de telephone »), as the
// account's search mock-up draws it (`recherche.html:88-97`, `:228-246`): the
// mock-up's 16 px margin, the filters' whole line under the title and the
// count, « nothing found » in its violet round. Only inside the shell's phone
// query, in a sheet of its own read after the PC's. Compiled from the real
// stylesheet, as `content-hero.phone.spec.ts`.
const ROOT = process.cwd();
const DIR = resolve(
    ROOT,
    'libs/portal/shared/ui/src/lib/components/search-layout'
);
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

/** The shell's `TOUCH_PHONE_MEDIA`, as Sass writes it. */
const PHONE_MEDIA =
    /@media\s*\(hover:\s*none\)\s*and\s*\(pointer:\s*coarse\)\s*and\s*\(max-width:\s*699px\)\s*\{/g;

/** The phone blocks' insides, and the selectors of every rule out of them. */
function phoneRules(css: string): {
    telephone: string;
    horsTelephone: string[];
} {
    let telephone = '';
    let outside = '';
    let from = 0;
    for (const match of css.matchAll(PHONE_MEDIA)) {
        const start = match.index ?? 0;
        if (start < from) continue;
        outside += css.slice(from, start);
        let depth = 1;
        let end = start + match[0].length;
        for (; end < css.length && depth > 0; end++) {
            if (css[end] === '{') depth++;
            if (css[end] === '}') depth--;
        }
        telephone += css.slice(start + match[0].length, end - 1) + '\n';
        from = end;
    }
    outside += css.slice(from);
    const horsTelephone = (outside.match(/[^{}]+\{/g) ?? [])
        .map((rule) => rule.replace('{', '').trim())
        .filter((rule) => rule.length > 0);
    return { telephone, horsTelephone };
}

/** One rule's declarations in the phone's CSS, by its exact selector. */
function declarations(css: string, selector: string): string {
    const escaped = selector
        .replace(/\s+/g, ' ')
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/ /g, '\\s+');
    const found = new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`).exec(
        css
    );
    return found ? found[1] : '';
}

describe('the phone sheet of the search layout', () => {
    const regles = phoneRules(
        compile(resolve(DIR, 'search-layout-phone.scss'), {
            loadPaths: [ROOT],
            quietDeps: true,
        }).css
    );

    it('keeps every rule inside the phone query, and is read after the PC sheet', () => {
        expect(regles.telephone).toContain('--search-layout-gutter: 16px');
        expect(regles.horsTelephone).toEqual([]);
        const source = readFileSync(
            resolve(DIR, 'search-layout.component.ts'),
            'utf8'
        );
        expect(source.indexOf("'./search-layout-phone.scss'")).toBeGreaterThan(
            source.indexOf("'./search-layout.component.scss'")
        );
    });

    it('gives the filters the whole line under the title and the count, never past the edge', () => {
        expect(
            declarations(regles.telephone, ':host .header .header-top')
        ).toContain('grid-template-columns: minmax(0, 1fr) auto');
        const filters = declarations(
            regles.telephone,
            ':host .header .header-left .type-filters'
        );
        expect(filters).toContain('grid-column: 1/-1');
        expect(filters).toContain('flex-wrap: wrap');
        expect(filters).toContain('min-width: 0');
    });

    it('draws « nothing found » with its loupe in a 72 px violet round', () => {
        const round = declarations(
            regles.telephone,
            ':host .results-container app-empty-state ::ng-deep .no-data-state .empty-icon-container'
        );
        expect(round).toContain('width: 72px');
        expect(round).toContain('height: 72px');
        expect(round).toContain('border-radius: 50%');
    });
});
