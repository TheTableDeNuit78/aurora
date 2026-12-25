import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 3R-LECTEUR-RETOUR-COUVRE-TITRE-DEFILE-F4 (seen by the 4 on 12 Dec 2026 at
// 23:46, a playing film's page scrolled a few pixels: « Retour » covered
// « En lecture » and the title). A sheet runs under the bar and the band
// where Back hangs (C263 a); the bar took its background over the page, the
// band never did. It now takes the bar's, in the bar's states.

/** The block opened by `head`, its braces balanced. */
function block(source: string, head: string): string {
    const start = source.indexOf(`${head} {`);
    expect(start).toBeGreaterThan(-1);
    let depth = 0;
    for (let i = source.indexOf('{', start); i < source.length; i++) {
        if (source[i] === '{') depth++;
        if (source[i] === '}' && --depth === 0) {
            return source.slice(start, i + 1);
        }
    }
    return '';
}

/** A stylesheet, its line ends as one (a checkout may write CRLF). */
const sheet = (path: string) =>
    readFileSync(resolve(__dirname, path), 'utf8').replace(/\r\n/g, '\n');

const rail = sheet('workspace-shell-rail.component.scss');
const shell = sheet('../../workspace-shell.component.scss');

const EASE = 'cubic-bezier\\(0\\.2, 0\\.7, 0\\.3, 1\\)';

describe('the band under the bar where Back hangs (3R-LECTEUR-RETOUR-COUVRE-TITRE-DEFILE-F4)', () => {
    // From 641px: below, Back sits in the bar's second line (the header's
    // `@media (max-width: 640px)`, `position: static`).
    // Read in each test, so a missing block names the tests it fails.
    let pc = '';
    let band = '';
    beforeEach(() => {
        pc = block(rail, '@media (min-width: 641px)');
        band = block(pc, '    :host(.back-band)::after');
    });

    it('lies under the bar, as tall as the band the shell keeps for Back', () => {
        expect(band).toMatch(/content: '';/);
        expect(band).toMatch(
            /position: absolute;\s*top: 100%;\s*right: 0;\s*left: 0;/
        );
        expect(band).toMatch(/height: var\(--workspace-back-band, 38px\);/);
        expect(shell).toMatch(/--workspace-back-band: 38px;/);
    });

    it('takes the bar’s background and blur over a page that runs under it', () => {
        const background =
            /background: var\(\s*--app-bar-bg,\s*var\(--app-rail-bg, var\(--mat-sys-surface-container-low\)\)\s*\);/;
        const blur = /backdrop-filter: var\(--app-bar-under-filter, none\);/;
        expect(band).toMatch(background);
        expect(band).toMatch(blur);
        // The bar's own: its background, and its blur over such a page.
        expect(block(rail, '.app-rail')).toMatch(background);
        expect(block(rail, '    &.is-over-content')).toMatch(blur);
    });

    // 5-MOLETTE-ACCUEIL-F3: each fade here is drawn on every picture of the
    // wheel; Home lost up to 132 ms more of them for 1,000 px.
    it('changes at once, as the bar does, and is clear as the bar over the image', () => {
        expect(band).not.toMatch(/transition/);
        expect(block(rail, '.app-rail')).not.toMatch(/transition/);
        // The tabs fade with the mouse on the bar only.
        expect(block(rail, '\n.bar-tab').match(/transition: [^;]+;/g)).toEqual([
            'transition: color 130ms;',
        ]);
        expect(block(rail, '    .app-rail:hover &')).toMatch(
            /transition: color 130ms;/
        );
        // Clear as `.is-over-showcase`, written after the band (same weight:
        // the later wins).
        expect(block(pc, '    :host(.back-band--clear)::after')).toMatch(
            /background: transparent;\s*backdrop-filter: none;/
        );
        expect(block(rail, '    &.is-over-showcase')).toMatch(
            /background: transparent;\s*backdrop-filter: none;/
        );
        expect(pc.indexOf(':host(.back-band--clear)::after')).toBeGreaterThan(
            pc.indexOf(':host(.back-band)::after')
        );
    });

    it('sits under the bar’s content and over the page, and lets clicks and the wheel through', () => {
        expect(band).toMatch(/z-index: -1;/);
        expect(band).toMatch(/pointer-events: none;/);
        // The host stacks above the page: the band's -1 stays inside it.
        expect(block(shell, 'app-workspace-shell-rail')).toMatch(
            /position: relative;\s*z-index: 2;/
        );
    });

    // `.app-rail` has a backdrop-filter over such a page: a backdrop root,
    // where a blur inside would see the bar alone, never the page.
    it('is drawn on the host, never inside the bar', () => {
        expect(block(rail, '.app-rail')).not.toMatch(/::after|back-band/);
        expect(rail.match(/back-band(--clear)?\)::after \{/g)).toHaveLength(3);
    });

    it('fades in as it comes, as Back does, and not under reduced motion', () => {
        expect(band).toMatch(
            new RegExp(`animation: back-band-enter 220ms ${EASE} -16ms;`)
        );
        expect(block(rail, '@keyframes back-band-enter')).toMatch(
            /from \{\s*opacity: 0;\s*\}/
        );
        expect(block(rail, '@media (prefers-reduced-motion: reduce)')).toMatch(
            /:host\(\.back-band\)::after \{\s*animation: none;\s*\}/
        );
    });
});
