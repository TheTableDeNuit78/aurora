import { inject } from '@angular/core';
import { Router } from '@angular/router';

/**
 * The part of a catalogue address that names its page: up to its type
 * (`/workspace/xtreams/<id>/vod`, `/workspace/stalker/<id>/series`). « Tout »,
 * a category and a film's sheet share it; another type, another account or
 * another screen do not. No type in the address: no page to name.
 */
export function catalogPageOf(url: string): string | null {
    const path = url.split(/[?#]/, 1)[0];
    return /^(.*?\/(?:vod|series))(?:\/|$)/.exec(path)?.[1] ?? null;
}

/**
 * Whether the page arrives from elsewhere: the old Films and Series came in
 * as the old `.page` (`fadeUp`, 220ms; films.md:84-85, series.md:172-173,
 * communs.md:220-224) once a visit — a category, « Tout » or a closed sheet
 * stayed on the same page. Here a sheet (`vod/:categoryId/:id`) is a route
 * of its own — on Stalker, « Tout » (`vod`) and a category
 * (`vod/:categoryId`) are two as well —, so the page is built again after
 * it: it comes in only when the address it leaves is not this page's. The
 * app's first page comes in.
 */
export function arrivesFromElsewhere(from: string | null, to: string): boolean {
    if (from === null) return true;
    const page = catalogPageOf(to);
    return page === null || catalogPageOf(from) !== page;
}

/**
 * Read once, as the page is built: the navigation that builds it, and the
 * address it leaves (the last one that succeeded). Called in the page's
 * injection context.
 */
export function createCatalogPageEntrance(): boolean {
    const router = inject(Router);
    const navigation = router.currentNavigation();
    const left = navigation?.previousNavigation?.finalUrl;
    return arrivesFromElsewhere(
        left ? router.serializeUrl(left) : null,
        navigation?.finalUrl
            ? router.serializeUrl(navigation.finalUrl)
            : router.url
    );
}
