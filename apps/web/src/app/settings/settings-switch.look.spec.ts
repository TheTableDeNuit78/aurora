import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, relative, resolve } from 'node:path';

// 3R-INTERRUPTEUR-PASTILLE-DEPASSE (Hugo, 19 Dec 2026 at 01:12, « every screen
// of IPTVnator's is removed or made again »): a switch is the mock-up's
// (reglages.html `.bascule`, appareils.css `.interrupteur`). Material places
// its knob by a margin made for a 52px track: on our shorter one, the knob of
// a switch that is on ran 2px past the end. Compiled from the real sheets, as
// `settings-fields.look.spec.ts`.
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
    })
        .css.replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ');

const SETTINGS = 'apps/web/src/app/settings';
const MENU =
    'libs/ui/components/src/lib/vod-sources/vod-sources-menu.component';

/** Every declaration of the rules of `css` that name exactly `selector`. */
function rule(css: string, selector: string): Map<string, string> {
    const found = new Map<string, string>();
    for (const [, list, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!list.split(',').some((one) => one.trim() === selector)) {
            continue;
        }
        for (const line of body.split(';')) {
            const colon = line.indexOf(':');
            if (colon > 0) {
                found.set(
                    line.slice(0, colon).trim(),
                    line.slice(colon + 1).trim()
                );
            }
        }
    }
    expect(found.size).toBeGreaterThan(0);
    return found;
}

/** A length of the switch in pixels, its two variables read as `own` says. */
function px(value: string | undefined, own: Map<string, string>): number {
    const plain = (value ?? '').replace(
        /var\((--[\w-]+), ([\d.]+px)\)/g,
        (_, name: string, fallback: string) => own.get(name) ?? fallback
    );
    const sum = plain.replace(/^calc\((.*)\)$/, '$1');
    expect(sum).toMatch(/^[\d.]+(px)?( - [\d.]+px)*$/);
    return sum
        .split(' - ')
        .map(Number.parseFloat)
        .reduce((left, part) => left - part);
}

const ON_THE_PC = new Map<string, string>();
const ON_A_PHONE = rule(
    compiled(`${SETTINGS}/settings-phone.scss`),
    '.setting-item__toggle'
);
const settings = rule(
    compiled(`${SETTINGS}/settings-switch.scss`),
    '.settings-container .mat-mdc-slide-toggle'
);
const sources = rule(compiled(`${MENU}.scss`), '.sources-menu__toggle');

const SWITCHES: [string, Map<string, string>, Map<string, string>, number[]][] =
    [
        ['the settings', settings, ON_THE_PC, [46, 26, 20]],
        ['the settings on a phone', settings, ON_A_PHONE, [46, 28, 22]],
        ["the film's sources menu", sources, ON_THE_PC, [46, 26, 20]],
    ];

describe.each(SWITCHES)('the switch of %s', (_, css, own, sizes) => {
    const token = (name: string): string | undefined =>
        css.get(`--mat-slide-toggle-${name}`);
    const [width, height, knob] = sizes;

    it("has the mock-up's sizes, the same when pressed", () => {
        expect(px(token('track-width'), own)).toBe(width);
        expect(px(token('track-height'), own)).toBe(height);
        for (const state of ['selected', 'unselected', 'pressed']) {
            expect(px(token(`${state}-handle-size`), own)).toBe(knob);
        }
    });

    it('keeps its knob 3px inside the track, on every side', () => {
        for (const state of ['', '-pressed']) {
            const margin = (side: string): number => {
                const value = token(`${side}${state}-handle-horizontal-margin`);
                expect(value).toMatch(/^0 /);
                return px(value?.slice(2), own);
            };
            expect(margin('unselected')).toBe(3);
            expect(width - margin('selected') - knob).toBe(3);
        }
        expect((height - knob) / 2).toBe(3);
        for (const outline of [
            'track-outline-width',
            'selected-track-outline-width',
            'disabled-unselected-track-outline-width',
        ]) {
            expect(Number.parseFloat(token(outline) ?? 'none')).toBe(0);
        }
    });

    it('is white on the chosen gradient, out of use the same, paler', () => {
        for (const side of ['selected', 'unselected']) {
            for (const state of ['', '-hover', '-focus', '-pressed']) {
                expect(token(`${side}${state}-handle-color`)).toBe('#ffffff');
                expect(token(`${side}${state}-track-color`)).toBe(
                    token(`${side}-track-color`)
                );
            }
            expect(token(`disabled-${side}-handle-color`)).toBe('#ffffff');
            expect(token(`disabled-${side}-track-color`)).toBe(
                token(`${side}-track-color`)
            );
            expect(token(`disabled-${side}-handle-opacity`)).toBe('0.4');
        }
        expect(token('selected-track-color')).toContain('--app-chosen-bg');
        expect(token('disabled-track-opacity')).toBe('0.4');
    });
});

/** The templates and components of `dir` that draw a switch, with their text. */
function drawingASwitch(dir: string): [string, string][] {
    const found: [string, string][] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (!['node_modules', 'dist'].includes(entry.name)) {
                found.push(...drawingASwitch(path));
            }
        } else if (
            /\.(html|ts)$/.test(entry.name) &&
            !entry.name.endsWith('.spec.ts')
        ) {
            const source = readFileSync(path, 'utf8');
            if (source.includes('<mat-slide-toggle')) {
                found.push([
                    relative(ROOT, path).split('\\').join('/'),
                    source,
                ]);
            }
        }
    }
    return found;
}

// The settings take the tick off all theirs at once (settings.component.ts;
// settings.component.spec.ts opens the pages): elsewhere, each says so.
it('a switch outside the settings draws no tick either', () => {
    const elsewhere = [
        ...drawingASwitch(resolve(ROOT, 'apps/web/src')),
        ...drawingASwitch(resolve(ROOT, 'libs')),
    ].filter(([file]) => !file.startsWith(`${SETTINGS}/`));

    expect(elsewhere.map(([file]) => file)).toEqual([`${MENU}.html`]);
    for (const [, source] of elsewhere) {
        for (const tag of source.split('<mat-slide-toggle').slice(1)) {
            expect(tag.split('>')[0]).toMatch(/\shideIcon\s/);
        }
    }
});
