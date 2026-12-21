import { DOCUMENT } from '@angular/common';
import { DestroyRef, inject } from '@angular/core';

/**
 * Calls `retry` each time the network comes back (the window's « online »
 * event), for as long as the calling view lives — idea 37. Call it from an
 * injection context; the listener goes with the view.
 */
export function whenOnline(retry: () => void): void {
    const view = inject(DOCUMENT).defaultView;
    if (!view) return;
    const listener = () => retry();
    view.addEventListener('online', listener);
    inject(DestroyRef).onDestroy(() =>
        view.removeEventListener('online', listener)
    );
}
