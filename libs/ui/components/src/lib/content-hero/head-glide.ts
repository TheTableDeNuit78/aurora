/**
 * C145 d3 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
 * ect »): what arrives after the click glides instead of jumping. The head is
 * set on the band's foot (`align-items: end`, the old `.detailHead`), so a
 * summary that comes in pushes the title up — 47 to 161 px at once, measured
 * on Hugo's provider. Here each part of the head (the poster, then every
 * block of the details column) keeps the place it was laid out at; when the
 * head changes size, each one starts from where it was seen and glides to its
 * new place in 0.2 s. A part that was not there before fades in. Nothing when
 * the system asks for less motion, nor when the window's width changed (a
 * resize, not something that arrived). The animations fill nothing: once
 * played, the head paints as without them (the lesson of #33, 21 Nov 2026).
 */
export const HEAD_GLIDE_MS = 200;
/** The old app's `--ease`, as the sheet's entrance and its poster fade. */
export const HEAD_GLIDE_EASING = 'cubic-bezier(0.2, 0.7, 0.3, 1)';
/** Names the glide's animations, so a later one can find and end them. */
export const HEAD_GLIDE_ID = 'aurora-head-glide';

/** What the glide needs of an element: its layout place and its animations. */
type GlidePart = HTMLElement;

export class HeadGlide {
    private readonly tops = new WeakMap<GlidePart, number>();
    private observer: ResizeObserver | null = null;
    private width = -1;

    /**
     * @param hero the head's frame: places are read from its top.
     * @param parts the parts that glide, read again at each change.
     * @param lessMotion true when the system asks for less motion.
     */
    constructor(
        private readonly hero: HTMLElement,
        private readonly parts: () => readonly GlidePart[],
        private readonly lessMotion: () => boolean = prefersLessMotion
    ) {}

    /**
     * Follows the sizes of `watched`. Nothing is read here: a new sheet's
     * head starts while its page is still being built, and a place read then
     * laid the whole page out in the middle of it
     * (5-FICHE-GLISSEMENT-SANS-FORCER-F3). The browser always tells an
     * observer of the first size, once the page is laid out and before it is
     * painted: the places are recorded there, and nothing glides yet.
     */
    start(watched: readonly HTMLElement[]): void {
        this.stop();
        this.width = -1;
        if (typeof ResizeObserver === 'undefined') return;
        this.observer = new ResizeObserver(() => this.settle());
        for (const element of watched) this.observer.observe(element);
    }

    stop(): void {
        this.observer?.disconnect();
        this.observer = null;
    }

    /**
     * Reads each part's new place and moves each one from where it was seen —
     * its old place plus what is left of a glide under way. The first time,
     * nothing was seen yet (`width` is -1): the places are only recorded.
     */
    private settle(): void {
        const width = this.hero.clientWidth;
        const animate = width === this.width && !this.lessMotion();
        this.width = width;
        for (const part of this.parts()) {
            // A part with no box (`display: none`, as the empty
            // `.action-buttons` while a sheet's player plays) is nowhere to
            // be seen: its top would read 0, the head's top, and it flew from
            // there across the title and the credits when the player closed
            // (380 px in 0.13 s, M3U sheet, 26 Nov 2026). Forgotten, it fades
            // in as a new part when it shows again.
            if (!part.offsetParent) {
                this.tops.delete(part);
                continue;
            }
            const top = layoutTop(part, this.hero);
            const before = this.tops.get(part);
            this.tops.set(part, top);
            if (!animate || typeof part.animate !== 'function') continue;
            if (before === undefined) {
                part.animate([{ opacity: 0 }, { opacity: 1 }], {
                    duration: HEAD_GLIDE_MS,
                    // 16 ms in: its first frame is never an empty one.
                    delay: -16,
                    easing: HEAD_GLIDE_EASING,
                    id: HEAD_GLIDE_ID,
                });
                continue;
            }
            const shift = before + stopGlide(part) - top;
            if (Math.abs(shift) < 1) continue;
            part.animate(
                [
                    { transform: `translateY(${shift}px)` },
                    { transform: 'translateY(0)' },
                ],
                {
                    duration: HEAD_GLIDE_MS,
                    easing: HEAD_GLIDE_EASING,
                    id: HEAD_GLIDE_ID,
                }
            );
        }
    }
}

/** The part's top in the hero as laid out: transforms do not count. */
function layoutTop(part: HTMLElement, hero: HTMLElement): number {
    let top = 0;
    let node: HTMLElement | null = part;
    while (node && node !== hero) {
        top += node.offsetTop;
        node = node.offsetParent as HTMLElement | null;
    }
    return top;
}

/**
 * Ends a glide under way, and says how far from its place the part still
 * was (px), so the next glide starts where it is seen.
 */
function stopGlide(part: HTMLElement): number {
    let shift = 0;
    for (const animation of part.getAnimations?.() ?? []) {
        if (animation.id !== HEAD_GLIDE_ID) continue;
        if (animation.playState === 'running') {
            const matrix = getComputedStyle(part).transform;
            const values = /^matrix\(([^)]+)\)$/.exec(matrix)?.[1].split(',');
            shift = values ? Number(values[5]) || 0 : 0;
        }
        animation.cancel();
    }
    return shift;
}

function prefersLessMotion(): boolean {
    return (
        typeof matchMedia === 'function' &&
        matchMedia('(prefers-reduced-motion: reduce)').matches
    );
}
