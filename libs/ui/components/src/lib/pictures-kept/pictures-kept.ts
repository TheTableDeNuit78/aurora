import { DOCUMENT } from '@angular/common';
import { DestroyRef, ElementRef, Injectable, inject } from '@angular/core';

/** The pictures of a usual size a screen keeps loaded (its cards). */
export const PICTURES_KEPT = 120;
/** The large ones it keeps (a showcase backdrop, a provider's big poster). */
export const LARGE_PICTURES_KEPT = 6;
/** Above this many pixels a picture counts as large (1920 × 1080 is 2.07 M). */
export const LARGE_PICTURE_PIXELS = 1_600_000;

/** One screen's pictures, each address once, the oldest let go first. */
export class ScreenPictures {
    private readonly usual = new Map<string, HTMLImageElement>();
    private readonly large = new Map<string, HTMLImageElement>();

    constructor(private readonly document: Document) {}

    /** A picture drawn: kept, as the newest; `pixels` sorts it. */
    keep(url: string, pixels: number): void {
        if (!url || url.startsWith('data:')) return;
        const isLarge = pixels > LARGE_PICTURE_PIXELS;
        const kept = isLarge ? this.large : this.usual;
        const other = isLarge ? this.usual : this.large;
        const held = kept.get(url) ?? other.get(url);
        other.delete(url);
        kept.delete(url);
        kept.set(url, held ?? this.hold(url));
        const limit = isLarge ? LARGE_PICTURES_KEPT : PICTURES_KEPT;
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

    /** A detached image of its own: never the page's, which holds its tree. */
    private hold(url: string): HTMLImageElement {
        const image = this.document.createElement('img');
        image.decoding = 'async';
        image.src = url;
        return image;
    }
}

/**
 * The pictures a screen drew, kept loaded once he leaves it, so that coming
 * back draws them in its first frame: the home page first
 * (3R-ACCUEIL-SERIES-LENTEUR-HORS-VITRINE-F2, 21 Dec 2026), then Films,
 * Series, Direct, Favourites and the history
 * (5-GRILLES-IMAGES-GARDEES-RETOUR-F8).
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
 * per address (no DOM tree, no component); the pictures of the screen as it
 * is now, not as it was at start; a bounded count, the oldest let go first,
 * the large ones apart so that a few backdrops never push out the posters.
 * Each screen has its own: a long scroll in Films never empties Series'.
 * 120 of the pictures his app had loaded weigh 8.8 MB, 10.8 MB at worst
 * (its disk cache, 23 Dec 2026, posters still at 600 × 900).
 */
@Injectable({ providedIn: 'root' })
export class PicturesKept {
    private readonly document = inject(DOCUMENT);
    private readonly screens = new Map<string, ScreenPictures>();

    /** The pictures of `screen`. */
    of(screen: string): ScreenPictures {
        let pictures = this.screens.get(screen);
        if (!pictures) {
            pictures = new ScreenPictures(this.document);
            this.screens.set(screen, pictures);
        }
        return pictures;
    }

    /**
     * Every picture loaded under `root` kept for the screen it then is: one
     * listener, captured (`load` does not bubble). Returns its removal.
     */
    watch(root: HTMLElement, screen: () => string): () => void {
        const loaded = ({ target }: Event) => {
            if (!(target instanceof HTMLImageElement)) return;
            this.of(screen()).keep(
                target.currentSrc || target.src,
                target.naturalWidth * target.naturalHeight
            );
        };
        root.addEventListener('load', loaded, true);
        return () => root.removeEventListener('load', loaded, true);
    }
}

/**
 * The pictures of `screen` kept while its component lives (its constructor).
 * No host — a component made bare in a test — keeps nothing.
 */
export function keepPictures(screen: () => string): void {
    const host = inject(ElementRef, { optional: true })?.nativeElement;
    if (!(host instanceof HTMLElement)) return;
    const stop = inject(PicturesKept).watch(host, screen);
    inject(DestroyRef).onDestroy(stop);
}
