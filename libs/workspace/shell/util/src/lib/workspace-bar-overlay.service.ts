import { computed, Injectable, signal } from '@angular/core';

/** The top bar's height: the band the page runs under (barre.md § 1.5). */
export const WORKSPACE_BAR_HEIGHT = 90;

/**
 * Under this many pixels of showcase left below the bar, there is not enough
 * of it to carry the bar's white names: its background comes back. 1.6 times
 * the bar, the old Aurora's measure (`vitrineSousBarre.ts`, choice C40).
 */
export const SHOWCASE_UNDER_BAR_MIN = Math.round(WORKSPACE_BAR_HEIGHT * 1.6);

/**
 * Is the dashboard's showcase under the top bar right now?
 *
 * The old Aurora's home page ran its showcase up under the bar, which lost
 * its background over it and got it back as soon as the rows passed under it
 * (`notes/ecrans-ancien/barre.md` § 1.5, `.topbar.surVitrine`). The showcase
 * lives in the dashboard's lazy feature and the bar in the shell's: this root
 * service, in the shell's util lib, is the one both can reach.
 */
@Injectable({ providedIn: 'root' })
export class WorkspaceBarOverlayService {
    private readonly owners = signal<ReadonlySet<object>>(new Set());

    /** True while at least one showcase is under the bar. */
    readonly showcaseUnderBar = computed(() => this.owners().size > 0);

    setShowcaseUnderBar(owner: object, under: boolean): void {
        const current = this.owners();
        if (current.has(owner) === under) {
            return;
        }
        const next = new Set(current);
        if (under) {
            next.add(owner);
        } else {
            next.delete(owner);
        }
        this.owners.set(next);
    }

    /**
     * Watches `showcase` and reports to the bar whether it is under it: more
     * than `SHOWCASE_UNDER_BAR_MIN` pixels of it left from the top of the
     * window, and its top edge above the bar's foot. The top edge is read on
     * `topMark`, a pixel at the showcase's top, with a threshold of its own:
     * the observer only calls back when a threshold is crossed, so a showcase
     * that moved up without crossing one (an intro ending, a banner leaving)
     * would keep a stale answer (the old app's D622, 9 Oct 2026). Both watch
     * the window (`root: null`), whatever box scrolls the showcase.
     *
     * Returns the function that stops watching and clears the report.
     */
    watch(owner: object, showcase: Element, topMark: Element): () => void {
        if (typeof IntersectionObserver === 'undefined') {
            return () => undefined;
        }
        let enoughLeft = false;
        let topUnderBar = false;
        const decide = () =>
            this.setShowcaseUnderBar(owner, enoughLeft && topUnderBar);
        const onShowcase = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    enoughLeft = entry.isIntersecting;
                }
                decide();
            },
            { rootMargin: `-${SHOWCASE_UNDER_BAR_MIN}px 0px 0px 0px` }
        );
        // Out of the band that starts under the bar, and above it: the mark
        // has gone behind the bar.
        const onTopMark = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    topUnderBar =
                        !entry.isIntersecting &&
                        entry.boundingClientRect.top < WORKSPACE_BAR_HEIGHT;
                }
                decide();
            },
            { rootMargin: `-${WORKSPACE_BAR_HEIGHT}px 0px 0px 0px` }
        );
        onShowcase.observe(showcase);
        onTopMark.observe(topMark);
        return () => {
            onShowcase.disconnect();
            onTopMark.disconnect();
            this.setShowcaseUnderBar(owner, false);
        };
    }
}
