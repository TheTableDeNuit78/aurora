import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// A sibling source, with "\n" line ends whatever git checked out.
const styles = readFileSync(
    resolve(__dirname, 'grid-list-aurora.scss'),
    'utf8'
).replace(/\r\n/g, '\n');

// The poster fades in once painted, over its initials, as the old
// `.posterImg` did (films.md:663-664). From opacity 0, the first frame drawn
// once it had loaded was empty: Films' and Séries' five posters showed 28 to
// 104 ms later with the fades than without them (window 1, 27 Nov 2026,
// notes/fenetre-1-26nov/vitesse-1a/RESULTATS.md). Starting 16 ms in (one
// 60 Hz frame) keeps the same curve and length, and the first frame drawn
// already shows the poster — as the Home's showcase (1-a).
describe('GridListComponent poster fade', () => {
    const ease = /\$ease: cubic-bezier\(([^)]+)\);/.exec(styles)?.[1] ?? '';
    const poster =
        /\n {8}\.stream-icon \{\n([\s\S]*?)\n {8}\}/.exec(styles)?.[1] ?? '';

    it('fades the poster from 0 to 1 once loaded, in 130ms on the old curve', () => {
        expect(ease).toBe('0.2, 0.7, 0.3, 1');
        expect(poster).toMatch(/^\s*opacity: 0;/);
        expect(poster).toMatch(/transition: opacity 130ms \$ease( -?\d+ms)?;/);
        expect(poster).toMatch(/&\.is-loaded \{\s*opacity: 1;\s*\}/);
    });

    it('draws its first frame already faded in, never an empty one', () => {
        const [, duration, delay] =
            /transition: opacity (\d+)ms \$ease (-?\d+)ms;/.exec(poster) ?? [];
        const progress = -Number(delay) / Number(duration);
        expect(progress).toBeGreaterThan(0);
        // At most a frame and a bit: the fade keeps its length and its look.
        expect(-Number(delay)).toBeLessThanOrEqual(17);
        const [x1, y1, x2, y2] = ease.split(',').map(Number);
        expect(easeOutput(x1, y1, x2, y2, progress)).toBeGreaterThan(0.2);
    });

    it('still hides the initials only once the poster is opaque', () => {
        expect(styles).toMatch(
            /\.stream-icon\.is-loaded ~ \.grid-poster-initials \{\s*visibility: hidden;\s*transition: visibility 0s 130ms;\s*\}/
        );
    });

    // An opacity that waits is a layer of its own: one per card, for 300 ms, each
    // time a card first came on screen (window 3, 24 Dec 2026: 133 ms of images
    // lost per 1 000 px of wheel, 20 to 36 once the cards had been seen).
    it('makes the letters wait hidden, never see-through', () => {
        expect(styles).toMatch(
            /\.grid-poster-initials--waiting::before \{\s*animation: grid-poster-letters 0s 300ms both;\s*\}/
        );
        // Only its start is said: over, the letters follow their card's again,
        // hidden under a poster that came.
        expect(styles).toMatch(
            /@keyframes grid-poster-letters \{\s*from \{\s*visibility: hidden;\s*\}\s*\}/
        );
    });

    // While the list scrolls too: `entrance-first-frame.spec.ts` holds it.
    it('drops the fade when the system asks for less motion', () => {
        expect(styles).toMatch(
            /@mixin still \{[^}]*\.grid-list__grid mat-card \.stream-icon,[^}]*transition: none;/
        );
        expect(styles).toMatch(
            /@media \(prefers-reduced-motion: reduce\) \{\s*@include still;\s*\}/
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
