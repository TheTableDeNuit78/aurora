import { EnvironmentInjector, inject } from '@angular/core';
import type { AskPlaceAfterCut } from '@iptvnator/services';

/**
 * 3R-FILM-COUPE-REPART-SEUL-F1 (C647 B): what the player asks before it
 * brings back a film its provider cut (`ASK_PLACE_AFTER_CUT`). Loaded at the
 * first cut, never on the startup path; the feature library is lazy-loaded
 * by the routes, and imported the same way here.
 */
export function placeAfterCutFactory(): AskPlaceAfterCut {
    const injector = inject(EnvironmentInjector);
    return async (stream) => {
        const { PlaceAfterCutService } =
            await import('@iptvnator/portal/xtream/feature');
        return injector.get(PlaceAfterCutService).ask(stream);
    };
}
