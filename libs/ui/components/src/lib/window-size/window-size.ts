import { DOCUMENT } from '@angular/common';
import { DestroyRef, inject, Injectable } from '@angular/core';

/**
 * The window's size, under the window's own names, read once and at each
 * resize. To answer `innerWidth` or `innerHeight`, a phone's browser lays the
 * whole page out first: asked by a page that builds itself, each question laid
 * out what was built so far, then the rest was laid out again
 * (5-TEL-ONGLET-1RE-FOIS-LENT-F5: Direct's tiles, a series' sheet; traces of
 * 1 Jan 2027). Zero without a window.
 *
 * What also reads where an element stands asks for that layout anyway: the
 * window's own size serves it as well.
 */
@Injectable({ providedIn: 'root' })
export class WindowSize {
    private readonly view = inject(DOCUMENT).defaultView;
    innerWidth = this.view?.innerWidth ?? 0;
    innerHeight = this.view?.innerHeight ?? 0;

    constructor() {
        const view = this.view;
        if (!view) return;
        const read = () => {
            this.innerWidth = view.innerWidth;
            this.innerHeight = view.innerHeight;
        };
        view.addEventListener('resize', read, { passive: true });
        inject(DestroyRef).onDestroy(() =>
            view.removeEventListener('resize', read)
        );
    }
}
