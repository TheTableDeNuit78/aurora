import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// Direct on a phone held upright (Hugo, 8 Dec 2026 at 01:33 : « quand je
// defile el gros bloc direct recherche categoris ect reste il prend plus de
// la moitier du tel » ; « la grandeur des fiches pour le direct quand je
// change ca ne change pas donc en vrai enleve cette option nan ? » ; 01:38 :
// « les enlever au téléphone »): the head scrolls with the channels, inside
// the grid, and the four sizes are gone; the PC keeps both. Compiled from the
// real stylesheets, as `grid-list-phone.spec.ts`.
const ROOT = process.cwd();
const DIR = resolve(
    ROOT,
    'libs/portal/xtream/feature/src/lib/live-stream-layout'
);
const TOOLBAR = resolve(
    ROOT,
    'libs/portal/shared/ui/src/lib/live-page/live-showcase-toolbar.component.scss'
);
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const PHONE =
    '@media (hover: none) and (pointer: coarse) and (max-width: 699px) {';

const read = (sheet: string) =>
    compile(resolve(DIR, sheet), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    })
        .css.replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ');

/** The phone block's body, and the sheet without it. */
function split(css: string): { phone: string; pc: string } {
    const from = css.indexOf(PHONE);
    expect(from).toBeGreaterThan(-1);
    let depth = 0;
    let end = from + PHONE.length - 1;
    for (; end < css.length; end++) {
        if (css[end] === '{') depth++;
        if (css[end] === '}' && --depth === 0) break;
    }
    expect(css.indexOf(PHONE, end)).toBe(-1);
    return {
        phone: css.slice(from + PHONE.length, end),
        pc: css.slice(0, from) + css.slice(end + 1),
    };
}

describe('Direct on a phone held upright', () => {
    it('hides the four sizes on a phone only', () => {
        const { phone, pc } = split(read(TOOLBAR));
        expect(phone).toMatch(
            /\.catalog-toolbar__sizes\s*\{\s*display:\s*none;?\s*\}/
        );
        expect(pc).not.toMatch(/display:\s*none/);
        expect(pc).toMatch(/\.catalog-toolbar__sizes\s*\{/);
    });

    it('keeps the phone in its own sheet, after the PC one (the build budget)', () => {
        const ts = readFileSync(
            resolve(DIR, 'live-stream-layout.component.ts'),
            'utf8'
        ).replace(/\s+/g, ' ');
        expect(ts).toContain(
            "styleUrls: [ './live-stream-layout.component.scss', './live-stream-layout-phone.scss', ]"
        );
        expect(read('live-stream-layout.component.scss')).not.toContain(PHONE);
    });

    it('lays the head inside the grid on a phone, without a second gutter', () => {
        const { phone } = split(read('live-stream-layout-phone.scss'));
        expect(phone).toMatch(
            /app-grid-list\.live-all-items-grid > \.category-content-header\.live-page-header\s*\{\s*position:\s*static;\s*padding:\s*4px 0 0;\s*margin-bottom:\s*16px;?\s*\}/
        );
        // The PC's header sticks (the panel's mixin, compiled): never in the grid.
        expect(read('live-stream-layout.component.scss')).toMatch(
            /\.category-content-header \{[^}]*position: sticky; top: 0;/
        );
        expect(phone).toMatch(
            /app-grid-list\.live-all-items-grid > app-live-showcase-toolbar\.live-showcase-toolbar\s*\{[^}]*margin:\s*0 0 16px/
        );
        // The field fills the gutter's width, never past it.
        expect(phone).toMatch(
            /app-grid-list\.live-all-items-grid > app-live-list-search\.live-root-list-search\s*\{[^}]*width:\s*auto;/
        );
    });

    it('gives the grid the mock-up’s 16px, and none to the channels’ rows, the head keeping its 16px', () => {
        const { phone } = split(read('live-stream-layout-phone.scss'));
        const pc = read('live-stream-layout.component.scss');
        expect(phone).toMatch(
            /app-grid-list\.live-all-items-grid\s*\{\s*padding-inline:\s*16px;?\s*\}/
        );
        expect(phone).toMatch(
            /app-grid-list\.live-all-items-grid\.grid-list--tiles:not\(\.grid-list--channel-rows\)\s*\{\s*padding-inline:\s*0;?\s*\}/
        );
        for (const child of [
            '\\.category-content-header\\.live-page-header',
            'app-live-showcase-toolbar\\.live-showcase-toolbar',
            'app-live-list-search\\.live-root-list-search',
        ]) {
            expect(phone).toMatch(
                new RegExp(
                    `app-grid-list\\.live-all-items-grid\\.grid-list--tiles:not\\(\\.grid-list--channel-rows\\) > ${child}[^{]*\\{\\s*margin-inline:\\s*16px;?\\s*\\}`
                )
            );
        }
        // The PC's gutter is untouched.
        expect(pc).toMatch(
            /app-grid-list\.live-all-items-grid\s*\{[^}]*padding:\s*16px 20px 20px;/
        );
        expect(pc).not.toMatch(/grid-list--channel-rows/);
    });

    it('projects the head into the grid on a phone, above it on the PC', () => {
        const html = readFileSync(
            resolve(DIR, 'live-stream-layout.component.html'),
            'utf8'
        ).replace(/\s+/g, ' ');
        // The head is written once, in a template drawn in one place or
        // the other.
        expect(html.match(/#livePageLead/g)).toHaveLength(1);
        expect(html).toMatch(
            /@if \(!phone\(\)\) \{ <ng-container \*ngTemplateOutlet="liveLead" \/> \}/
        );
        expect(html).toMatch(
            /@if \(phone\(\)\) \{ (<!--[^>]*--> )?<ng-container ngProjectAs="\[gridListLead\]"> <ng-container \*ngTemplateOutlet="liveLead" \/> <\/ng-container> \}/
        );
    });
});
