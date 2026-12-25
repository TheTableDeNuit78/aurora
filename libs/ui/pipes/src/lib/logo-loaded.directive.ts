import {
    DestroyRef,
    Directive,
    ElementRef,
    inject,
    type OnInit,
} from '@angular/core';

/**
 * Marks a channel logo `is-loaded` once it has painted, so the channel's
 * initials under it show until then: a logo that answers late (or never)
 * left an empty square for seconds (20 Nov 2026, 00:20 — IPTVnator's tile
 * was empty too, until its error icon). A native listener, outside Angular:
 * the app is zoneless, and a template `(load)` would run a detection for
 * each of the hundreds of logos a grid loads.
 *
 * A picture the page still holds is there as soon as it gets its address, but
 * its `load` only comes after the frame that shows the grid: back on Films or
 * Séries, that first frame was painted without a single poster, and they came
 * one frame later (5-SERIES-F3, 22 Dec 2026). It is marked at once, with no
 * fade: nothing arrived.
 */
@Directive({
    selector: 'img[appLogoLoaded]',
})
export class LogoLoadedDirective implements OnInit {
    private readonly image =
        inject<ElementRef<HTMLImageElement>>(ElementRef).nativeElement;

    constructor() {
        const { image } = this;
        const loaded = () => {
            const root = document.documentElement;
            if (root.classList.contains('f8-hors')) {
                const { top, bottom } = image.getBoundingClientRect();
                if (bottom <= 0 || top >= root.clientHeight)
                    image.classList.add('is-there');
            }
            image.classList.add('is-loaded');
        };
        image.addEventListener('load', loaded);
        inject(DestroyRef).onDestroy(() =>
            image.removeEventListener('load', loaded)
        );
    }

    /** After the address is bound; a broken picture is complete too, 0 wide. */
    ngOnInit(): void {
        if (this.image.complete && this.image.naturalWidth > 0) {
            this.image.classList.add('is-loaded');
        }
    }
}
