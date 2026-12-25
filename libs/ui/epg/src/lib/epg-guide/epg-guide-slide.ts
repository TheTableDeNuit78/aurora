import type { DestroyRef } from '@angular/core';
import type { EpgGuideRowPrograms } from './epg-guide-known-reading';
import {
    type GuideScrollTarget,
    scrollElementTo,
} from './epg-guide-scroll.util';

/** Who hears where the lane is, and whether it slid there. */
export interface EpgGuideLaneHost {
    readonly programs: EpgGuideRowPrograms;
    setScrollLeft(left: number, sliding?: boolean): void;
}

/**
 * 5-GUIDE-MOLETTE-PAS-MESUREE-F4 — tells a lane that slides sideways from one
 * whose rows move. The words of a programme begun before the visible lane are
 * held beside the channel column. Sticky, they were asked their place for
 * every programme drawn, on every frame, and the wheel lost most of its frames
 * there. The guide puts them there itself (`guideWordsHeld`) as soon as the
 * rows move; from its first step sideways until then, it leaves them to the
 * browser: put back at each notch, they cost more than they saved.
 */
export class EpgGuideSlide {
    private left = 0;
    /** It slid at the last event: a jump both ways may leave it there for one. */
    private mayGoOn = false;

    /** `host` is asked for later: its owner may not hold it yet. */
    constructor(private readonly host: () => EpgGuideLaneHost) {}

    /** The lane is there, at rest: the guide holds the words. */
    put(left: number): void {
        this.left = left;
        this.mayGoOn = false;
        this.host().setScrollLeft(left);
    }

    /** A scroll event: the wheel moves the rows and leaves the lane there. */
    scrolled(left: number): void {
        if (left !== this.left) this.slideFrom(left);
        else if (this.mayGoOn) this.mayGoOn = false;
        else this.put(left);
    }

    /**
     * Scroll the guide (`scrollElementTo`). A smooth scroll reports its own way
     * there. Another one's event comes with the next frame: said now, the rows
     * draw there in this one, and theirs is no step of someone scrolling.
     */
    go(element: HTMLElement, to: GuideScrollTarget, animate: boolean): void {
        const { scrollLeft } = element;
        if (animate && Math.abs(to.left - scrollLeft) >= 1) {
            this.slideFrom(scrollLeft);
        }
        scrollElementTo(element, to, animate);
        if (animate) return;
        this.put(element.scrollLeft);
        if (to.top !== undefined)
            this.host().programs.knownReading.placed(element);
    }

    /** Hear the press on the lane's own scrollbar, before it moves. */
    watch(element: HTMLElement, destroyRef: DestroyRef): void {
        const press = ({ target, offsetY }: PointerEvent) => {
            if (target === element && offsetY >= element.clientHeight) {
                this.slideFrom(element.scrollLeft);
            }
        };
        element.addEventListener('pointerdown', press);
        destroyRef.onDestroy(() =>
            element.removeEventListener('pointerdown', press)
        );
    }

    private slideFrom(left: number): void {
        this.left = left;
        this.mayGoOn = true;
        this.host().setScrollLeft(left, true);
    }
}
