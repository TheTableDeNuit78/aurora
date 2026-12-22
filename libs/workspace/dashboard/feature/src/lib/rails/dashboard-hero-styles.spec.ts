import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HERO_VIGNETTE_CSS_WIDTH } from './dashboard-image-quality';

// A sibling source, with "\n" line ends whatever git checked out (with
// core.autocrlf, a file rewritten by a checkout comes back with "\r\n").
const readSibling = (file: string) =>
    readFileSync(resolve(__dirname, file), 'utf8').replace(/\r\n/g, '\n');

// The old showcase's sharp poster has a stylesheet of its own
// beside the hero's, so each stays under the component-style budget.
const SHOWCASE_STYLES = readSibling('dashboard-hero-showcase.scss');

describe('DashboardHeroComponent stylesheets', () => {
    it("loads Aurora's showcase stylesheet after the hero's own", () => {
        const source = readSibling('dashboard-hero.component.ts');

        expect(source).toMatch(
            /styleUrls: \[\s*'\.\/dashboard-hero\.component\.scss',\s*'\.\/dashboard-hero-showcase\.scss',\s*\]/
        );
    });
});

describe('DashboardHeroComponent poster', () => {
    const styles = SHOWCASE_STYLES;
    const rule = (selector: string) =>
        new RegExp(
            `\\n${selector.replace(/[.]/g, '\\.')} \\{([\\s\\S]*?)\\n\\}`
        ).exec(styles)?.[1] ?? '';

    // Hugo, 17 Nov 2026: the poster is shown whole and sharp, "jamais
    // rognée, jamais agrandie".
    it('never crops nor enlarges the sharp poster', () => {
        const image = rule('.hero__poster-image');

        expect(image).toMatch(/\bwidth: auto;/);
        expect(image).toMatch(/\bheight: auto;/);
        expect(image).toMatch(/max-width: 100%;/);
        expect(image).toMatch(/max-height: 100%;/);
        expect(image).toMatch(/object-fit: contain;/);
        expect(image).not.toMatch(/transform|scale|filter/);
    });

    // The old `.heroAffiche`: against the right gutter, from under the bar.
    // A poster smaller than that box keeps its right edge there, in line
    // with the thumbnails, instead of floating in its middle.
    it('keeps a smaller poster against the right gutter, under the bar', () => {
        const box = rule('.hero__poster');

        expect(box).toMatch(/\btop: var\(--hero-top\);/);
        expect(box).toMatch(/\bright: var\(--hero-inset\);/);
        expect(box).toMatch(/align-items: flex-start;/);
        expect(box).toMatch(/justify-content: flex-end;/);
    });

    // The old poster lived inside its backdrop (`.heroBg`, which zoomed from
    // 1 to 1.06 in 16s; BandeauVitrine.tsx:528-541, styles.css:3888-3899):
    // it grew with it, round the hero's centre. Its layer, as big as the
    // stage, takes the same zoom, on the compositor, only while its slide is
    // shown and the showcase turns; the image itself keeps its own size.
    it('zooms the sharp poster with its backdrop, round the hero centre', () => {
        const layer = rule('.hero__poster-layer');

        expect(layer).toMatch(/\bposition: absolute;/);
        expect(layer).toMatch(/\binset: 0;/);
        expect(styles).toMatch(
            /\n\.hero--rotating \.hero__poster-layer \{\s*animation: hero-poster-zoom 16s linear both paused;\s*\}/
        );
        // Angular scopes keyframes to their stylesheet: this one has its
        // own, the backdrop's frame for frame.
        const frames = (name: string, source: string) =>
            new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(
                source
            )?.[1] ?? '';
        const backdropZoom = frames(
            'hero-zoom',
            readSibling('dashboard-hero.component.scss')
        );
        expect(backdropZoom).toMatch(/scale\(1\.06\)/);
        expect(frames('hero-poster-zoom', styles)).toBe(backdropZoom);
        expect(styles).toMatch(
            /\n\.hero--rotating:not\(\.hero--paused\) \.hero__poster-layer--active \{\s*animation-play-state: running;\s*\}/
        );
        expect(rule('.hero__poster')).not.toMatch(/animation|transform/);
    });
});

describe('DashboardHeroComponent rotation animation', () => {
    const styles = readSibling('dashboard-hero.component.scss');
    const keyframes = (name: string, source = styles) =>
        new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(
            source
        )?.[1] ?? '';

    // The fill runs for the whole time an idle dashboard is on screen: a
    // layout property here means style, layout and paint on every frame.
    it('fills the active dot with a compositor-only animation', () => {
        const frames = keyframes('hero-dot-fill');
        const properties = Array.from(
            frames.matchAll(/^\s*([a-z-]+)\s*:/gm),
            (match) => match[1]
        );

        expect(properties.length).toBeGreaterThan(0);
        expect(new Set(properties)).toEqual(new Set(['transform']));
    });

    // The old showcase's slow zoom (16s, 1 → 1.06) runs while an idle
    // dashboard stays on screen: compositor only, on the shown slide alone.
    it('zooms the shown backdrop on the compositor only', () => {
        const frames = keyframes('hero-zoom');
        const properties = Array.from(
            frames.matchAll(/^\s*([a-z-]+)\s*:/gm),
            (match) => match[1]
        );
        expect(new Set(properties)).toEqual(new Set(['transform']));
        expect(frames).toMatch(/scale\(1\.06\)/);
        expect(styles).toMatch(/animation: hero-zoom 16s linear both paused;/);
        expect(styles).toMatch(
            /\.hero__backdrop--active\s+\.hero__backdrop-image \{\s*animation-play-state: running;/
        );
    });

    // Hugo, 17 Nov 2026 (R1): the old app's look, never the September
    // mock-ups: the no-image stage is the old showcase's own ground, and
    // Films-B's gliding light is gone.
    it("paints the old showcase's ground where no image is", () => {
        expect(styles).toMatch(
            /background: linear-gradient\(\s*105deg,\s*color-mix\(in srgb, var\(--hero-accent\) 14%, var\(--hero-raised\)\) 0%,\s*var\(--hero-raised\) 58%,\s*var\(--hero-scrim\) 100%\s*\);/
        );
        expect(styles + SHOWCASE_STYLES).not.toMatch(/hero-aurora-glide/);
    });

    // `.hero.sousLaBarre`: margin-top -90px, padding-top 90px, the height
    // 90px + clamp(360px, 56.25vw - 90px, 100vh - 90px - 426px) (accueil.md);
    // Films keeps another room for its first row (films.md § 0 ter).
    it('runs up under the bar on the home page and gives its band back', () => {
        expect(styles).toMatch(
            /--hero-top: var\(--workspace-under-bar, 0px\);/
        );
        expect(styles).toMatch(
            /margin: calc\(-1 \* \(var\(--dashboard-top-gutter, 20px\) \+ var\(--hero-top\)\)\)/
        );
        expect(styles).toMatch(/padding: calc\(var\(--hero-top\) \+ 24px\)/);
        expect(styles).toMatch(
            /min-height: calc\(\s*var\(--hero-top\) \+\s*clamp\(\s*360px,\s*56\.25vw - 90px,\s*100vh - 90px - var\(--hero-below, 426px\)\s*\)\s*\);/
        );
        expect(styles).toMatch(
            /\.hero__top-mark \{\s*position: absolute;\s*top: 0;\s*left: 0;\s*width: 1px;\s*height: 1px;/
        );
    });

    // The old showcase came in as its rows did (`fadeUp`, 220ms, the old
    // `--ease`; accueil.md, "Entrée de la vitrine"). On `.hero` itself: the
    // host is `display: contents`, an animation there would do nothing.
    // Backwards only, like the rows: no transform left once it has arrived.
    it('fades the showcase in rising 6px, unless motion is reduced', () => {
        const hero = /\n\.hero \{([\s\S]*?)\n\}/.exec(styles)?.[1] ?? '';
        expect(hero).toMatch(
            /animation: hero-fade-up 220ms var\(--hero-ease\) -16ms backwards;/
        );
        expect(hero).toMatch(
            /@media \(prefers-reduced-motion: reduce\) \{\s*animation: none;/
        );
        const frames = keyframes('hero-fade-up');
        expect(frames).toMatch(/opacity: 0;/);
        expect(frames).toMatch(/transform: translateY\(6px\);/);
        expect(styles).toMatch(
            /--hero-ease: cubic-bezier\(0\.2, 0\.7, 0\.3, 1\);/
        );
    });

    // The old `fadeUp` drew its first frame at opacity 0: an empty frame
    // before anything showed, the 22 to 26 ms the Accueil lost with the
    // showcase's fade (notes/fenetre-1-24nov/vitesse-1.4/RESULTATS.md).
    // Starting 16 ms in (one 60 Hz frame) keeps the same curve and length,
    // and the first frame drawn already shows the showcase.
    it('draws its first frame already faded in, never an empty one', () => {
        const hero = /\n\.hero \{([\s\S]*?)\n\}/.exec(styles)?.[1] ?? '';
        const [, duration, delay] =
            /animation: hero-fade-up (\d+)ms var\(--hero-ease\) (-?\d+)ms/.exec(
                hero
            ) ?? [];
        const progress = -Number(delay) / Number(duration);
        expect(progress).toBeGreaterThan(0);
        // At most a frame and a bit: the fade keeps its length and its look.
        expect(-Number(delay)).toBeLessThanOrEqual(17);
        expect(easeOpacity(0.2, 0.7, 0.3, 1, progress)).toBeGreaterThan(0.2);
    });
});

// The CSS cubic-bezier easing: the output for a given time fraction.
function easeOpacity(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    time: number
): number {
    const at = (a: number, b: number, s: number) =>
        3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
    let low = 0;
    let high = 1;
    for (let i = 0; i < 60; i++) {
        const mid = (low + high) / 2;
        if (at(x1, x2, mid) < time) low = mid;
        else high = mid;
    }
    return at(y1, y2, (low + high) / 2);
}

// accueil.md, `.heroText h2.heroTitre` and `.heroVignette`
// (styles.css:3795-3801, 3877-3881, 3967-3976).
describe('DashboardHeroComponent title and thumbnails', () => {
    const styles = readSibling('dashboard-hero.component.scss');
    const rule = (selector: string) =>
        new RegExp(
            `\\n${selector.replace(/[.]/g, '\\.')} \\{([\\s\\S]*?)\\n\\}`
        ).exec(styles)?.[1] ?? '';

    it('leaves 12px under the title, as the old showcase', () => {
        expect(rule('.hero__title')).toMatch(/^\s*margin: 0 0 12px;/);
    });

    it("grounds a thumbnail with no picture in the old app's grey", () => {
        const vignette = rule('.hero__vignette');
        expect(vignette).toMatch(/background: rgba\(238, 238, 242, 0\.08\);/);
        expect(vignette).not.toMatch(/hero-hue|hsl\(/);
    });

    it('draws a thumbnail at most as wide as the picture it asks TMDB for', () => {
        expect(rule('.hero__controls')).toContain(
            `--vignette: clamp(84px, 7vw, ${HERO_VIGNETTE_CSS_WIDTH}px);`
        );
        expect(rule('.hero__dot')).toContain('width: var(--vignette);');
    });

    // 5-FILMS-VITRINE-VIGNETTES-SAUTENT-F6: hidden, the pause keeps its box;
    // the rail is full under reduced motion alone, never while one title
    // waits for the others.
    it('keeps the place of the pause before it can be used', () => {
        expect(rule('.hero__pause')).toMatch(
            /&--waiting \{\s*visibility: hidden;\s*\}/
        );
        expect(rule('.hero__trait')).toMatch(
            /\.hero__controls--still \.hero__dot--active & \{\s*background: var\(--hero-pink\);/
        );
    });
});
