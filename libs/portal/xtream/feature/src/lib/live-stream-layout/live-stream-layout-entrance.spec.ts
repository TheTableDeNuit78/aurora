import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// Direct arrives as the old page did (`.page`, styles.css:966, `fadeUp`
// :500-505; direct.md:134-137, 526, 550): from 6px lower and transparent, in
// 220ms on the old ease, keeping nothing once there (`backwards`), and still
// when the system asks for less motion. Compiled from the real stylesheet.
const ROOT = resolve(__dirname, '../../../../../../..');
const { compile } = createRequire(
    resolve(ROOT, 'node_modules/@angular/build/package.json')
)('sass') as {
    compile(
        path: string,
        options: { loadPaths: string[]; quietDeps: boolean }
    ): { css: string };
};

const css = compile(resolve(__dirname, 'live-stream-layout.component.scss'), {
    loadPaths: [resolve(ROOT, 'node_modules')],
    quietDeps: true,
})
    .css.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ');

describe('LiveStreamLayoutComponent — its entrance', () => {
    it('rises 6px from transparent in 220ms, keeping nothing after', () => {
        expect(css).toContain(
            'animation: live-page-fade-up 220ms cubic-bezier(0.2, 0.7, 0.3, 1) -16ms backwards;'
        );
        expect(css).toContain(
            '@keyframes live-page-fade-up { from { opacity: 0; transform: translateY(6px); } }'
        );
    });

    // H26-5-8: the old `fadeUp` drew its first frame at opacity 0, an empty
    // frame before the page showed — 30 to 47 ms of Direct's first paint
    // (notes/fenetre-1-26nov/vitesse-1a/RESULTATS.md). Starting 16 ms in (one
    // 60 Hz frame) keeps the same curve and length, and the first frame drawn
    // already shows the page, as the Accueil's showcase (H26-1-a).
    it('draws its first frame already faded in, never an empty one', () => {
        const [, duration, delay] =
            /animation: live-page-fade-up (\d+)ms cubic-bezier\(0\.2, 0\.7, 0\.3, 1\) (-?\d+)ms backwards;/.exec(
                css
            ) ?? [];
        const progress = -Number(delay) / Number(duration);
        expect(progress).toBeGreaterThan(0);
        // At most a frame and a bit: the fade keeps its length and its look.
        expect(-Number(delay)).toBeLessThanOrEqual(17);
        expect(easeOutput(0.2, 0.7, 0.3, 1, progress)).toBeGreaterThan(0.2);
    });

    it('stays still when the system asks for less motion', () => {
        expect(css).toMatch(
            /@media \(prefers-reduced-motion: reduce\) \{ :host \{ animation: none; \} \}/
        );
    });

    it('gives the page itself the entrance, the route kept through the categories', () => {
        const host = [...css.matchAll(/(?:^|\}) ?:host \{([^}]*)\}/g)].map(
            ([, body]) => body
        );
        expect(host.some((body) => body.includes('live-page-fade-up'))).toBe(
            true
        );
    });
});

// The CSS cubic-bezier easing: the output for a given time fraction.
function easeOutput(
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
