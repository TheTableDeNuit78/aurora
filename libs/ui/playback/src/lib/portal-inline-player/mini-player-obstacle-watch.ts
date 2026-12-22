import type { MiniPlayerObstacles } from '@iptvnator/ui/components/mini-player-keep-clear';

const SCROLLED = { capture: true, passive: true };

/**
 * 4b-1 — `changed` each time what the PC's mini must not cover may have
 * moved, until the answer is called: a mark that comes or goes, its own size
 * or that of anything around it (a summary that arrives pushes a sheet's
 * buttons down), a scroll (a sticky bar moves too), and the end of what was
 * still moving it (a page's entrance, the head of a sheet that glides). One
 * watch for them all, only while the mini is small.
 */
export function watchMiniObstacles(
    doc: Document,
    obstacles: MiniPlayerObstacles,
    changed: () => void
): () => void {
    const view = doc.defaultView;
    const Sizes = view?.ResizeObserver;
    const Children = view?.MutationObserver;
    const awaited = new WeakSet<Animation>();
    let around = new Set<HTMLElement>();
    let frame: number | null = null;
    let over = false;

    const settled = (): void => {
        if (!over) {
            changed();
        }
    };
    /** Read again once nothing around them moves any more. */
    const awaitMoves = (): void => {
        frame = null;
        for (const element of Array.from(around)) {
            for (const animation of element.getAnimations?.() ?? []) {
                if (
                    animation.playState === 'running' &&
                    !awaited.has(animation)
                ) {
                    awaited.add(animation);
                    animation.finished.then(settled, settled);
                }
            }
        }
    };
    const moved = (): void => {
        changed();
        // The next frame: a glide starts in a size observer of its own.
        if (frame === null && view) {
            frame = view.requestAnimationFrame(awaitMoves);
        }
    };
    const sizes = Sizes ? new Sizes(moved) : null;
    const children = Children ? new Children(() => follow()) : null;

    const follow = (): void => {
        const next = new Set<HTMLElement>();
        for (const element of obstacles.elements()) {
            let part: HTMLElement | null = element;
            while (part && !next.has(part)) {
                next.add(part);
                part = part.parentElement;
            }
        }
        for (const element of Array.from(around)) {
            if (!next.has(element)) {
                sizes?.unobserve(element);
            }
        }
        for (const element of Array.from(next)) {
            if (!around.has(element)) {
                sizes?.observe(element);
            }
        }
        around = next;
        children?.disconnect();
        for (const row of obstacles.rows()) {
            children?.observe(row, { childList: true });
        }
        moved();
    };

    const unwatch = obstacles.watch(follow);
    doc.addEventListener('scroll', changed, SCROLLED);
    follow();
    return () => {
        over = true;
        unwatch();
        doc.removeEventListener('scroll', changed, SCROLLED);
        sizes?.disconnect();
        children?.disconnect();
        if (frame !== null) {
            view?.cancelAnimationFrame(frame);
        }
    };
}
