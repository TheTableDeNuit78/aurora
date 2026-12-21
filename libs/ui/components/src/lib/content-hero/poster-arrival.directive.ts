import { Directive, ElementRef, Input, inject, signal } from '@angular/core';

/**
 * A sheet's poster as the old `Poster` showed it (`common.tsx:384-465`;
 * `.posterImg`, styles.css:2690-2698): hidden on its avatar until it has
 * arrived, then faded in over 130 ms — or there at once when the browser
 * already holds it. The old D1200: an image in the browser's memory is
 * `complete` as soon as its address is set (the HTML spec's « list of
 * available images »), and a poster the grid already painted no longer
 * starts again from nothing.
 *
 * It sets the address itself, so that « already there » is read as the
 * address is set, before its class is first applied: a picture already there
 * is not faded in. Once a picture is shown, a new address — TMDB's poster
 * after the provider's — keeps the old one up until the new one has arrived
 * (the browser's own way, which the old sheet relied on: D1200, D1229), and
 * the initials never come back between the two.
 */
@Directive({
    selector: 'img[appPosterArrival]',
    standalone: true,
    host: {
        '[class.poster__image--shown]': 'shown()',
        '(load)': 'onLoad()',
    },
})
export class PosterArrivalDirective {
    private readonly image =
        inject<ElementRef<HTMLImageElement>>(ElementRef).nativeElement;

    /** True once a picture has arrived in this element. */
    readonly shown = signal(false);
    /**
     * C145 d3: the address of the picture this element shows now — the last
     * one that arrived (`ContentHeroComponent.leavingPoster` fades the one
     * before out once the next is here).
     */
    readonly arrived = signal<string | null>(null);

    /** The poster's address. */
    @Input({ required: true })
    set appPosterArrival(url: string) {
        if (this.image.getAttribute('src') !== url) {
            this.image.src = url;
        }
        if (this.image.complete && this.image.naturalWidth > 0) {
            this.shown.set(true);
            this.arrived.set(url);
        }
    }

    protected onLoad(): void {
        this.shown.set(true);
        this.arrived.set(this.image.getAttribute('src'));
    }
}
