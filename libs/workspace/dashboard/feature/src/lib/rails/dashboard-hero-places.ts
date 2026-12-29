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
