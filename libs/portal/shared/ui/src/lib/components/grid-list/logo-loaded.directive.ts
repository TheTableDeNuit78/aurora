import { DestroyRef, Directive, ElementRef, inject } from '@angular/core';

/**
 * Marks a channel logo `is-loaded` once it has painted, so the channel's
 * initials under it show until then: a logo that answers late (or never)
 * left an empty square for seconds (20 Nov 2026, 00:20 — IPTVnator's tile
 * was empty too, until its error icon). A native listener, outside Angular:
 * the app is zoneless, and a template `(load)` would run a detection for
 * each of the hundreds of logos a grid loads.
 */
@Directive({
    selector: 'img[appLogoLoaded]',
})
export class LogoLoadedDirective {
    constructor() {
        const image =
            inject<ElementRef<HTMLImageElement>>(ElementRef).nativeElement;
        const loaded = () => image.classList.add('is-loaded');
        image.addEventListener('load', loaded);
        inject(DestroyRef).onDestroy(() =>
            image.removeEventListener('load', loaded)
        );
    }
}
