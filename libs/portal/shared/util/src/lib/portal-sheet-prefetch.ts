import { InjectionToken } from '@angular/core';

/**
 * C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
 * ect »): the sheet a card opens, asked for before the click — the
 * provider's detail, then its TMDB merge, both kept as an opening keeps them —
 * so a film or a series never opened before can open whole once the pointer
 * rested on its card long enough for both to come.
 */
export interface PortalSheetTarget {
    readonly kind: 'vod' | 'series';
    /** The provider's id of the film or the series. */
    readonly id: string | number;
    /** The category its card shows it in, when the surface knows it. */
    readonly categoryId?: string | number;
    /**
     * The playlist the card belongs to. Inside an Xtream workspace, another
     * than the open one asks nothing; outside it (the home page, the global
     * collections and search), the card's own is asked — none, nothing.
     */
    readonly playlistId?: string;
}

export interface PortalSheetPrefetch {
    /**
     * `urgent` false: a pointer or the keyboard focus rested 0.15 s on the
     * card — two such asks run at once at most, and only the latest one
     * waits for a place. `urgent` true: the primary button went down on it —
     * asked at once. Never throws and never shows anything: the click asks
     * again whatever did not come.
     */
    prefetch(target: PortalSheetTarget, urgent: boolean): void;
}

/**
 * The sheet an Xtream film's or series' link opens
 * (`/workspace/xtreams/<playlist>/<vod|series>/<category>/<id>`, as
 * `buildXtreamItemLink` writes it) — what the home page's cards hold — or null
 * for any other link (a channel, a list, Stalker, M3U).
 */
export function sheetTargetOfLink(
    link: readonly string[] | null | undefined
): PortalSheetTarget | null {
    if (!link || link.length !== 6) return null;
    const [root, provider, playlistId, section, categoryId, id] = link;
    if (
        root !== '/workspace' ||
        provider !== 'xtreams' ||
        (section !== 'vod' && section !== 'series') ||
        !playlistId ||
        !categoryId ||
        !id
    )
        return null;
    return { kind: section, id, categoryId, playlistId };
}

/** Provided by a portal that can ask a sheet ahead; inject it optionally. */
export const PORTAL_SHEET_PREFETCH = new InjectionToken<PortalSheetPrefetch>(
    'PORTAL_SHEET_PREFETCH'
);

/**
 * 5-VITRINE-PLACE-DEMANDEE-AVANT-LE-CLIC-F5: asks how many places a playlist's
 * account uses, ahead of a click that starts one of its titles as its sheet
 * opens (« Lire » on a showcase): before a start, « Compte plein » waits for
 * that answer, and the sheet asks it too late. As for the sheet, it never
 * throws nor shows anything: the start asks for itself when nothing came.
 */
export type AskPlaceAhead = (playlistId: string, film?: FilmOfButton) => void;

/**
 * 5-ACCUEIL-LIRE-UN-FILM-DE-LA-VITRINE-129MS-F4: the film such a button
 * starts, none for an episode; `pressed`: it goes down now, its click next.
 */
export interface FilmOfButton {
    readonly id: string | number;
    readonly pressed: boolean;
}

/** Provided by the app, its code loaded at the first use; inject it optionally. */
export const PORTAL_PLACE_AHEAD = new InjectionToken<AskPlaceAhead>(
    'PORTAL_PLACE_AHEAD'
);
