import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The history on a phone held upright (T-TEL-HISTORIQUE; Hugo, 7 Dec 2026 at
// 19:53, #2170: « fait les autres ecrans de telephone »; 21:10, #2184:
// « termine aussi toute la maquette du téléphone »): the days on the mock's
// timeline (`historique.html:21-29`). Only inside the shell's phone query
// (`TOUCH_PHONE_MEDIA`), in a sheet of its own loaded after the PC's.
// Compiled from the real stylesheets, as `category-showcase-phone.spec.ts`.
const ROOT = process.cwd();
const DIR = resolve(
    ROOT,
    'libs/portal/shared/ui/src/lib/components/unified-collection'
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

/** The phone blocks' insides, and the rest of the sheet, by balanced braces. */
function split(css: string): { phone: string; outside: string } {
    let phone = '';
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
        phone += css.slice(start + match[0].length, end - 1) + '\n';
        from = end;
    }
    return { phone, outside: outside + css.slice(from) };
}

/** Every declaration of the rules of `css` that name exactly `selector`. */
function declarations(css: string, selector: string): string {
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selectors]) =>
            selectors
                .split(',')
                .map((s) => s.trim())
                .includes(selector)
        )
        .map(([, , body]) => body.replace(/\s+/g, ' ').trim())
        .join(' ');
}

/** The selectors of every rule and at-rule written in `css`. */
function rules(css: string): string[] {
    return [...css.matchAll(/([^{}]+)\{/g)].map(([, head]) => head.trim());
}

/** A length in px read from a declaration (`left: -26px;` → -26). */
function px(body: string, property: string): number {
    const found = new RegExp(`(?:^|; )${property}: (-?[\\d.]+)px`).exec(body);
    if (!found) throw new Error(`${property} in px not in « ${body} »`);
    return Number(found[1]);
}

const read = (sheet: string) =>
    compile(resolve(DIR, sheet), {
        loadPaths: [resolve(ROOT, 'node_modules')],
        quietDeps: true,
    }).css.replace(/\/\*[\s\S]*?\*\//g, '');
const sheet = split(read('unified-history-days-phone.scss'));
const phone = (selector: string) => declarations(sheet.phone, selector);

describe('UnifiedHistoryDaysComponent — the history on a phone held upright', () => {
    it('loads its sheet after the PC’s, which holds no phone block', () => {
        const component = readFileSync(
            resolve(DIR, 'unified-history-days.component.ts'),
            'utf8'
        );
        expect(component).toMatch(
            /styleUrls: \[\s*'\.\/unified-history-days\.component\.scss',\s*\/\/[^\n]*\n\s*'\.\/unified-history-days-phone\.scss',?\s*\]/
        );
        expect(
            read('unified-history-days.component.scss').search(PHONE_MEDIA)
        ).toBe(-1);
    });

    it('writes every rule inside the phone’s query, none outside it', () => {
        const regles = {
            horsTelephone: rules(sheet.outside),
            auTelephone: rules(sheet.phone),
        };
        expect(regles.horsTelephone).toEqual([]);
        expect(sheet.outside.trim()).toBe('');
        expect(regles.auTelephone.length).toBeGreaterThan(10);
    });

    it('hides the phone’s own pieces on the PC: what is left and the bar under the words', () => {
        const pc = read('unified-history-days.component.scss');
        expect(declarations(pc, '.hist-left')).toBe('display: none;');
        expect(declarations(pc, '.hist-bar')).toBe('display: none;');
        // The phone shows them, and hides the bar along the picture's foot.
        expect(phone('.hist-time .hist-left')).toBe('display: inline;');
        expect(phone('.hist-poster .hist-progress')).toBe('display: none;');
    });

    it('runs the timeline along the days: a 2 px line, violet fading into the line', () => {
        const days = phone('.hist-days');
        expect(days).toContain('position: relative;');
        expect(days).toContain('padding: 8px 0 0 28px;');
        const line = phone('.hist-days::before');
        // Sass writes the empty string in double quotes.
        expect(line).toMatch(/content: (""|'');/);
        for (const rule of [
            'position: absolute;',
            'top: 30px;',
            'bottom: 8px;',
            'left: 7px;',
            'width: 2px;',
            'border-radius: 2px;',
        ]) {
            expect(line).toContain(rule);
        }
        expect(line).toMatch(
            /background: linear-gradient\(var\(--app-favorites-focus, var\(--mat-sys-primary\)\), var\(\s*--app-favorites-line,[^;]*\) 70%\);/
        );
    });

    it('titles each day in 15 px bold, its 12 px ring on the line', () => {
        const title = phone('.hist-days .hist-day__title');
        expect(title).toContain('position: relative;');
        expect(title).toContain('margin: 0;');
        expect(title).toContain('padding: 16px 0 8px;');
        expect(title).toContain('font-size: 15px;');
        expect(title).toContain('font-weight: 700;');
        expect(title).toContain('line-height: 1.35;');
        const ring = phone('.hist-days .hist-day__title::before');
        expect(ring).toContain('border-radius: 50%;');
        expect(ring).toContain('width: 12px;');
        expect(ring).toContain('height: 12px;');
        expect(ring).toContain('box-sizing: border-box;');
        expect(ring).toContain(
            'border: 2px solid var(--app-favorites-focus, var(--mat-sys-primary));'
        );
        expect(ring).toContain('background: var(--app-shell-bg, #0b0b11);');
        // Centred on the title's line (16 px above it, 1.35 em high).
        expect(ring).toMatch(/top: calc\(16px \+ \(1\.35em - 12px\) \/ 2\);/);
        // Centred on the line too: the days 28 px in, the ring 26 px left of
        // them, 6 px its half; the line 7 px in, 1 px its half.
        const daysLeft = 28;
        expect(daysLeft + px(ring, 'left') + 12 / 2).toBe(
            px(phone('.hist-days::before'), 'left') + 2 / 2
        );
    });

    it('lays each row on a 48 px grid, without frame nor ground, 2 px apart', () => {
        expect(phone('.hist-days .hist-list')).toBe(
            'display: grid; gap: 2px; margin: 0;'
        );
        const row = phone('.hist-list .hist-row');
        expect(row).toContain('display: grid;');
        expect(row).toContain(
            'grid-template-columns: 48px minmax(0, 1fr) auto;'
        );
        expect(row).toContain('align-items: center;');
        expect(row).toContain('gap: 12px;');
        expect(row).toContain('padding: 8px 0;');
        expect(row).toContain('border: 0;');
        expect(row).toContain('border-radius: 0;');
        expect(row).toContain('background: none;');
        // The button (picture and words) over the first two columns, laid on
        // the same 48 px and 12 px.
        const main = phone('.hist-row .hist-main');
        expect(main).toMatch(/grid-column: 1 ?\/ ?3;/);
        expect(main).toContain('display: grid;');
        expect(main).toContain('grid-template-columns: 48px minmax(0, 1fr);');
        expect(main).toContain('gap: 12px;');
    });

    it('draws a film’s poster in 2:3 and a channel’s logo in a 48 px square', () => {
        const poster = phone('.hist-row .hist-poster');
        expect(poster).toContain('width: 48px;');
        expect(poster).toMatch(/aspect-ratio: 2 ?\/ ?3;/);
        expect(poster).toContain('border: 0;');
        expect(poster).toContain('border-radius: 8px;');
        const logo = phone('.hist-row .hist-poster.hist-poster--logo');
        expect(logo).toContain('aspect-ratio: 1;');
        expect(logo).toContain('border-radius: 12px;');
        expect(logo).not.toContain('width:');
    });

    it('writes the name in 15 px semi-bold and the date in 13 px, cut by « … »', () => {
        expect(phone('.hist-row .hist-info')).toBe('gap: 2px;');
        expect(phone('.hist-row .hist-title')).toBe(
            'font-size: 15px; font-weight: 600;'
        );
        const time = phone('.hist-row .hist-time');
        expect(time).toContain('font-size: 13px;');
        expect(time).toContain('white-space: nowrap;');
        expect(time).toContain('text-overflow: ellipsis;');
        expect(time).toContain('overflow: hidden;');
    });

    it('puts a started title’s 4 px bar under the words', () => {
        const bar = phone('.hist-info .hist-bar');
        for (const rule of [
            'display: block;',
            'height: 4px;',
            'margin-top: 4px;',
            'overflow: hidden;',
            'border-radius: 4px;',
            'background: rgba(255, 255, 255, 0.14);',
        ]) {
            expect(bar).toContain(rule);
        }
        const fill = phone('.hist-bar .hist-bar__fill');
        expect(fill).toContain('height: 100%;');
        expect(fill).toContain(
            'background: var(--app-offline-color, #4ea8f5);'
        );
    });

    it('rounds the bin to 30 px, 48 px under the finger', () => {
        const bin = phone('.hist-row .hist-remove');
        for (const rule of [
            'position: relative;',
            'display: grid;',
            'place-items: center;',
            'box-sizing: border-box;',
            'width: 30px;',
            'height: 30px;',
            'padding: 0;',
            'border-radius: 50%;',
        ]) {
            expect(bin).toContain(rule);
        }
        const area = phone('.hist-row .hist-remove::after');
        expect(area).toContain('position: absolute;');
        expect(area).toContain('width: max(100%, 48px);');
        expect(area).toContain('height: max(100%, 48px);');
    });

    it('starts the grey rows where the first day’s first row will', () => {
        const skeleton = phone('.hist-list.hist-list--skeleton');
        expect(skeleton).toContain('display: grid;');
        expect(skeleton).toContain('gap: 2px;');
        expect(skeleton).toContain('margin: 0;');
        // The timeline's 8 px, then the day's title: 16 px, a 15 px line at
        // 1.35, 8 px; the days' 28 px on the left.
        expect(skeleton).toContain(
            `padding: ${8 + 16 + 15 * 1.35 + 8}px 0 0 28px;`
        );
    });
});
