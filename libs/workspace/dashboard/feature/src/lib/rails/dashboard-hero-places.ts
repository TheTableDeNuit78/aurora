import { dashboardHeroSlideId } from './dashboard-hero-slide-fields';
import {
    HERO_SLOT_TYPES,
    type DashboardHeroSource,
} from './dashboard-hero-slides.utils';
import { isTmdbImage } from './dashboard-image-quality';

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

/** A title still off screen whose wide image is known: its thumbnail. */
export interface DashboardHeroTitleAhead {
    readonly place: number;
    readonly id: string;
    readonly title: string;
    readonly picture: string;
}

/**
 * What a title's thumbnail says before its slide. TMDB's wide images only:
 * its thumbnail draws their small rendition, while a provider's would put
 * the whole image on the page before it is decoded (#11).
 */
export function dashboardHeroTitleAhead(
    source: DashboardHeroSource,
    picture: string | undefined,
    titleOf: () => string
): Omit<DashboardHeroTitleAhead, 'place'> | null {
    return picture && isTmdbImage(picture)
        ? { id: dashboardHeroSlideId(source), title: titleOf(), picture }
        : null;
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
    /** Those of the waiting titles whose thumbnail can already be drawn. */
    readonly ahead: readonly DashboardHeroTitleAhead[];
}

export const HERO_THUMBNAILS_ALL_SHOWN: DashboardHeroThumbnailRow = {
    waiting: [],
    order: [],
    ahead: [],
};

export function dashboardHeroThumbnailRow(
    places: readonly DashboardHeroSource[],
    shown: readonly DashboardHeroSource[],
    aheadOf: (
        source: DashboardHeroSource
    ) => Omit<DashboardHeroTitleAhead, 'place'> | null
): DashboardHeroThumbnailRow {
    const order = shown.map((source) => places.indexOf(source));
    const waiting = places
        .map((_, place) => place)
        .filter((place) => !order.includes(place));
    if (waiting.length === 0) {
        return HERO_THUMBNAILS_ALL_SHOWN;
    }
    const ahead: DashboardHeroTitleAhead[] = [];
    for (const place of waiting) {
        const title = aheadOf(places[place]);
        if (title) {
            ahead.push({ place, ...title });
        }
    }
    return { waiting, order, ahead };
}
