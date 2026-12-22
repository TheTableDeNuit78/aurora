import { DOCUMENT } from '@angular/common';
import { DestroyRef, ElementRef, Injectable, inject } from '@angular/core';

/** The pictures of a usual size the home page keeps loaded (its cards). */
export const DASHBOARD_PICTURES_KEPT = 120;
/** The large ones it keeps (a showcase backdrop, a provider's big poster). */
export const DASHBOARD_LARGE_PICTURES_KEPT = 6;
/** Above this many pixels a picture counts as large (1920 × 1080 is 2.07 M). */
export const DASHBOARD_LARGE_PICTURE_PIXELS = 1_600_000;

/**
 * 3R-ACCUEIL-SERIES-LENTEUR-HORS-VITRINE-F2 (21 Dec 2026): the pictures the
 * home page drew, kept loaded once he leaves it, so that coming back draws
 * them in its first frame.
 *
 * An `<img>` whose picture this document still holds is complete the moment
 * it is made (the HTML « list of available images »); one whose picture was
 * let go waits for the disk cache, two or three frames. Until 4c5603e211, the
 * channel checker kept the first home page's whole view by accident — its
 * `usePlayback` held the page's injector for good — and with it every
 * picture of that page: the home page and the first visit of Series drew
 * their pictures at once, 40-45 ms and 30 ms sooner. Without that leak the
 * pictures went with the next garbage collection.
 *
 * Kept here on purpose, and better than the leak: no view, only one image
 * per address (no DOM tree, no component); the pictures of the home page as
 * it is now, not as it was at start; a bounded count, the oldest let go
 * first, the large ones apart so that a few backdrops never push out the
 * posters.
 */
@Injectable({ providedIn: 'root' })
export class DashboardPicturesKept {
    private readonly document = inject(DOCUMENT);
    private readonly usual = new Map<string, HTMLImageElement>();
    private readonly large = new Map<string, HTMLImageElement>();

    /** A picture drawn: kept, as the newest; `pixels` sorts it. */
    keep(url: string, pixels: number): void {
        if (!url || url.startsWith('data:')) return;
        const isLarge = pixels > DASHBOARD_LARGE_PICTURE_PIXELS;
        const kept = isLarge ? this.large : this.usual;
        const other = isLarge ? this.usual : this.large;
        const held = kept.get(url) ?? other.get(url);
        other.delete(url);
        kept.delete(url);
        kept.set(url, held ?? this.hold(url));
        const limit = isLarge
            ? DASHBOARD_LARGE_PICTURES_KEPT
            : DASHBOARD_PICTURES_KEPT;
        for (const oldest of kept.keys()) {
            if (kept.size <= limit) break;
            kept.delete(oldest);
        }
    }

    /** Whether `url` is kept (for its tests). */
    has(url: string): boolean {
        return this.usual.has(url) || this.large.has(url);
    }

    /** How many pictures are kept (for its tests). */
    get size(): number {
        return this.usual.size + this.large.size;
    }

    /**
     * Every picture loaded under `root` kept: one listener, captured (`load`
     * does not bubble). Returns its removal.
     */
    watch(root: HTMLElement): () => void {
        const loaded = ({ target }: Event) => {
            if (!(target instanceof HTMLImageElement)) return;
            this.keep(
                target.currentSrc || target.src,
                target.naturalWidth * target.naturalHeight
            );
        };
        root.addEventListener('load', loaded, true);
        return () => root.removeEventListener('load', loaded, true);
    }

    /** A detached image of its own: never the page's, which holds its tree. */
    private hold(url: string): HTMLImageElement {
        const image = this.document.createElement('img');
        image.decoding = 'async';
        image.src = url;
        return image;
    }
}

/**
 * The home page's pictures kept while it lives (its constructor). No host —
 * a component made bare in a test — keeps nothing.
 */
export function keepDashboardPictures(): void {
    const host = inject(ElementRef, { optional: true })?.nativeElement;
    if (!(host instanceof HTMLElement)) return;
    const stop = inject(DashboardPicturesKept).watch(host);
    inject(DestroyRef).onDestroy(stop);
}
