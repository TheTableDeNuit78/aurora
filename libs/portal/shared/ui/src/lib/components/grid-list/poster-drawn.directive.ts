import {
    DestroyRef,
    Directive,
    ElementRef,
    inject,
    input,
} from '@angular/core';
import type { GridPosterArtwork } from './grid-poster-artwork';

/**
 * Tells the card's {@link GridPosterArtwork} that its poster drew (C160 b: a
 * site with one drawn poster stays alive), through a native listener,
 * outside Angular — as {@link LogoLoadedDirective} does for the logos. The
 * app is zoneless: the template `(load)` of 2bcafaabf marked the grid for
 * check at every poster that loaded, and each detection re-read every card's
 * addresses (`shownPoster`). Nothing on screen changes when a poster draws,
 * so no detection is owed (`grid-list.poster-twins.spec.ts`: 3 re-reads
 * before, none after).
 */
@Directive({
    selector: 'img[appPosterDrawn]',
})
export class PosterDrawnDirective {
    /** The grid's artwork, which keeps the sites' state. */
    readonly appPosterDrawn = input.required<GridPosterArtwork>();

    constructor() {
        const image =
            inject<ElementRef<HTMLImageElement>>(ElementRef).nativeElement;
        // The address as bound (`[src]`), not the resolved `image.src`.
        const drew = () =>
            this.appPosterDrawn().drew(image.getAttribute('src') ?? '');
        image.addEventListener('load', drew);
        inject(DestroyRef).onDestroy(() =>
            image.removeEventListener('load', drew)
        );
    }
}
