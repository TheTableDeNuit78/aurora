import { Injectable, signal } from '@angular/core';

/** The side list a phone may open in full screen, and how. */
export interface FullscreenPanelOffer {
    /** « Liste des chaînes », or « Liste des épisodes ». */
    readonly labelKey: string;
    readonly open: () => void;
}

/**
 * Between the side list and the player's controls, on a phone (the mobile
 * app, 4.57). A finger has no edge to rest on and no `C` key: the invisible
 * strip along the left edge took the taps meant for the picture, and nothing
 * said it was there. The list offers itself here while it can open, and the
 * controls show a button for it in their corner.
 *
 * Provided by `WebPlayerViewComponent`, under which the two are siblings.
 */
@Injectable()
export class FullscreenPanelOpener {
    readonly offer = signal<FullscreenPanelOffer | null>(null);
}
