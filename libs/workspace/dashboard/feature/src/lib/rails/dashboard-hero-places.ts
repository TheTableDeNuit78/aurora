import {
    HERO_SLOT_TYPES,
    type DashboardHeroSource,
} from './dashboard-hero-slides.utils';

/**
 * Films' places: its titles in their order, the first five that may be
 * featured (a title with no wide image gives its place to the next, as
 * on the home page). Stops at five: a hundred titles are not all judged.
 * Never a channel.
 */
export function dashboardHeroFirstPlaces(
    candidates: readonly DashboardHeroSource[],
    canFeature: (source: DashboardHeroSource) => boolean = () => true
): DashboardHeroSource[] {
    const places: DashboardHeroSource[] = [];
    for (const source of candidates) {
        if (places.length >= HERO_SLOT_TYPES.length) {
            break;
        }
        if (source.item.type !== 'live' && canFeature(source)) {
            places.push(source);
        }
    }
    return places;
}

/**
 * The row of thumbnails (on a phone, of bars): a place per title from the
 * first one shown. Drawn only as each wide image came in, the row, held to
 * the right, jumped three times in 0.4 s when Films opened (22 Dec 2026,
 * 5-FILMS-VITRINE-VIGNETTES-SAUTENT-F6).
 */
export interface DashboardHeroThumbnailRow {
    /** The places, from 0, whose title is still off screen. */
    readonly waiting: readonly number[];
    /** Each shown title's place while others wait; empty once none does. */
    readonly order: readonly number[];
}

export const HERO_THUMBNAILS_ALL_SHOWN: DashboardHeroThumbnailRow = {
    waiting: [],
    order: [],
};

export function dashboardHeroThumbnailRow(
    places: readonly DashboardHeroSource[],
    shown: readonly DashboardHeroSource[]
): DashboardHeroThumbnailRow {
    const order = shown.map((source) => places.indexOf(source));
    const waiting = places
        .map((_, place) => place)
        .filter((place) => !order.includes(place));
    return waiting.length > 0 ? { waiting, order } : HERO_THUMBNAILS_ALL_SHOWN;
}
