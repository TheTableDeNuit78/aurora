import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Hugo, 1 Dec 2026 at 14:13: « Direct il y a encore un bloc noir.
// Téléchargement, c'est le bas qui est en bloc noir, un peu quand même.
// Compte c'est pareil. » After C263 a (one surface: the window's #0e0e12 and
// its halos up to the top), the pages that still laid an opaque ground of
// their own over it. Aurora alone drops it; every other theme keeps its own.
// (Direct's bar: `workspace-shell.component.spec.ts`, « rests the bar over
// Direct ».)
const ROOT = resolve(__dirname, '../../../../../../..');
const read = (path: string): string =>
    readFileSync(resolve(ROOT, path), 'utf8');

/** The rule `selector { … }` as written, its nested blocks included. */
function block(scss: string, selector: string): string {
    const start = scss.indexOf(`${selector} {`);
    expect(start).toBeGreaterThan(-1);
    let depth = 0;
    for (let i = scss.indexOf('{', start); i < scss.length; i++) {
        if (scss[i] === '{') depth++;
        if (scss[i] === '}' && --depth === 0) {
            return scss.slice(start, i + 1);
        }
    }
    return '';
}

describe('Aurora — one surface under the bar: Direct, Downloads, Accounts', () => {
    const palettes = read('apps/web/src/_theme-palettes.scss');
    // The last mixin since the other presets left (4 b): its block, up to its
    // closing brace.
    const aurora = block(palettes, '@mixin aurora()');
    /** Every declaration of a custom property, across all the themes. */
    const declared = (name: string): string[] =>
        palettes.match(new RegExp(`(?<![\\w-])${name}: [^;]+;`, 'g')) ?? [];

    it('finds the Aurora theme, and only it', () => {
        expect(aurora).toMatch(/^@mixin aurora\(/);
        expect(aurora).toMatch(/--app-shell-gradient:/);
        expect(aurora).not.toMatch(/@mixin (?!aurora\()/);
    });

    it('drops the Downloads page’s ground in Aurora, keeps it elsewhere', () => {
        const downloads = read(
            'libs/portal/downloads/feature/src/lib/downloads.component.scss'
        );
        // The page reads the theme's ground, IPTVnator's surface failing it.
        expect(block(downloads, '\n.downloads')).toMatch(
            /background: var\(\s*--app-downloads-page-bg,\s*var\(--app-content-bg, var\(--mat-sys-surface\)\)\s*\);/
        );
        // Aurora alone declares it, and none: the window's ground runs under
        // the whole page (it was #0e0e12, a flat block over the halos).
        expect(declared('--app-downloads-page-bg')).toEqual([
            '--app-downloads-page-bg: transparent;',
        ]);
        expect(aurora).toMatch(/--app-downloads-page-bg: transparent;/);
        // Its panel and its rows keep their own.
        expect(aurora).toMatch(/--app-downloads-panel-bg: #15151c;/);
        expect(aurora).toMatch(/--app-downloads-row-bg: #1a1a22;/);
    });

    it('lets the Accounts page show the window’s ground in Aurora, the old one elsewhere', () => {
        const sources = read(
            'libs/workspace/shell/feature/src/lib/workspace-sources/workspace-sources.component.scss'
        );
        const poster = block(sources, '\n.sources-page--poster');
        // The page's ground first (none in Aurora, as `.workspace-content`
        // has), then the one it had (#0e0e12 there, nothing elsewhere).
        expect(poster).toMatch(
            /background: var\(--app-page-bg, var\(--app-hero-page, transparent\)\);/
        );
        expect(poster).not.toMatch(/background: var\(--app-hero-page/);
        expect(declared('--app-page-bg')).toEqual([
            '--app-page-bg: transparent;',
        ]);
        expect(aurora).toMatch(/--app-page-bg: transparent;/);
        // The heroes still fade into the old page (#0e0e12): untouched.
        expect(declared('--app-hero-page')).toEqual([
            '--app-hero-page: #0e0e12;',
        ]);
    });

    it('fades Direct’s own halos in under the bar: no edge where they start', () => {
        const live = read(
            'libs/portal/xtream/feature/src/lib/live-stream-layout/live-stream-layout.component.scss'
        );
        const halos = block(live, '    &::before');
        // They start 40px above the page's top, under the bar's band…
        expect(halos).toMatch(
            /inset: calc\(var\(--workspace-under-bar, 0px\) - 40px\) -40px auto;/
        );
        expect(halos).toMatch(/height: 640px;/);
        expect(halos).toMatch(
            /background: var\(--app-live-page-halos, none\);/
        );
        // …and fade in over those 40px: under a bar with no background of
        // its own, no line at 50px; below the bar, the same pixels as before.
        expect(halos).toMatch(
            /mask-image: linear-gradient\(180deg, transparent, #000 40px\);/
        );
        // Aurora alone paints them.
        expect(palettes.match(/--app-live-page-halos:/g)).toHaveLength(1);
        expect(aurora).toMatch(/--app-live-page-halos:/);
    });
});
