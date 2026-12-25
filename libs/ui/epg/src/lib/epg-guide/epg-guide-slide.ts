import type { DestroyRef } from '@angular/core';
import {
    type GuideScrollTarget,
    scrollElementTo,
} from './epg-guide-scroll.util';

/** Who hears where the lane is, and whether it is still on its way. */
export interface EpgGuideLaneHost {
    setScrollLeft(left: number, sliding?: boolean): void;
}

/**
 * 5-GUIDE-MOLETTE-PAS-MESUREE-F4 — tells a lane at rest from one that slides
 * sideways. The words of a programme begun before the visible lane are held
 * beside the channel column. Sticky, they were asked their place for every
 * programme drawn, on every frame, and the wheel lost most of its frames
 * there. The guide puts them there itself at rest (`guideWordsHeld`); only a
 * sideways slide, which it hears of a frame late, leaves them to the browser.
 * One without `scrollend` keeps them sticky after its first slide, as before.
 */
export class EpgGuideSlide {
    private left = 0;
    private sliding = false;

    /** `host` is asked for later: its owner may not hold it yet. */
    constructor(private readonly host: () => EpgGuideLaneHost) {}

    /** The lane is there, at rest. */
    put(left: number): void {
        this.left = left;
        this.sliding = false;
        this.host().setScrollLeft(left);
    }

    /** A scroll event: the wheel moves the rows and leaves the lane there. */
    scrolled(left: number): void {
        if (this.sliding || left !== this.left) this.slideFrom(left);
        else this.put(left);
    }

    /**
     * Scroll the guide (`scrollElementTo`). A smooth scroll reports its own way
     * there. Another one's event comes with the next frame: said now, the rows
     * draw there in this one.
     */
    go(element: HTMLElement, to: GuideScrollTarget, animate: boolean): void {
        const { scrollLeft } = element;
        if (animate && Math.abs(to.left - scrollLeft) >= 1) {
            this.slideFrom(scrollLeft);
        }
        scrollElementTo(element, to, animate);
        if (!animate) this.put(element.scrollLeft);
    }

    /**
     * Hear the end of each scroll, and the press on the lane's own scrollbar,
     * before it moves. `settled` says whether the element's offset means
     * anything yet.
     */
    watch(
        element: HTMLElement,
        destroyRef: DestroyRef,
        settled: () => boolean
    ): void {
        const rest = () => {
            if (settled()) this.put(element.scrollLeft);
        };
        const press = ({ target, offsetY }: PointerEvent) => {
            if (target === element && offsetY >= element.clientHeight) {
                this.slideFrom(element.scrollLeft);
            }
        };
        element.addEventListener('scrollend', rest);
        element.addEventListener('pointerdown', press);
        destroyRef.onDestroy(() => {
            element.removeEventListener('scrollend', rest);
            element.removeEventListener('pointerdown', press);
        });
    }

    private slideFrom(left: number): void {
        this.left = left;
        this.sliding = true;
        this.host().setScrollLeft(left, true);
    }
}
