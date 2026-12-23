import { InjectionToken } from '@angular/core';

/**
 * What the provider says of the account of a film it just cut:
 * - `free`: a place is left, the film may start again;
 * - `full`: somebody holds the places — starting again would cut them;
 * - `unreachable`: no answer in time, so nobody knows;
 * - `unknown`: nothing to ask (an M3U or Stalker address, a plan that does
 *   not say its places).
 */
export type PlaceAfterCut = 'free' | 'full' | 'unreachable' | 'unknown';

/** The stream that was cut, as its player reads it. */
export interface CutStream {
    readonly streamUrl: string;
    readonly userAgent?: string;
    /**
     * Not cut: this app closed it itself (a phone whose screen went off). The
     * provider still counts the streams stopped a moment ago, which are ours.
     */
    readonly letGo?: boolean;
}

export type AskPlaceAfterCut = (stream: CutStream) => Promise<PlaceAfterCut>;

/**
 * 3R-FILM-COUPE-REPART-SEUL-F1 (C647 B, Hugo, 22 Dec 2026 at 21:35: « B. »):
 * asked before a cut film starts again by itself, so that the app never cuts
 * the person who took the place (« il faut pas que ça coupe personne »,
 * 4 Oct 2026). One question to the provider's account, never to the film: a
 * request for the film would itself take the place. The app provides it
 * (`placeAfterCutFactory`); without it, nothing can be asked.
 */
export const ASK_PLACE_AFTER_CUT = new InjectionToken<AskPlaceAfterCut>(
    'ASK_PLACE_AFTER_CUT',
    {
        providedIn: 'root',
        factory: () => () => Promise.resolve('unknown' as const),
    }
);
