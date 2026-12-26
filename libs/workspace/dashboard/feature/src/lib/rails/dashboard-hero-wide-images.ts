import { dashboardRowWideImage } from '@iptvnator/workspace/dashboard/data-access';
import type { DashboardHeroTmdbExtras } from './dashboard-hero-tmdb.service';
import { dashboardHeroBackdropUrl } from './dashboard-image-quality';

type Item = Parameters<typeof dashboardRowWideImage>[0];
type Extras = Pick<
    DashboardHeroTmdbExtras,
    'backdropUrl' | 'textlessBackdropUrl'
>;

/**
 * The wide images that may carry text, in Hugo's order: the provider's (the
 * row's), then TMDB's, each at the size the screen needs to keep it sharp.
 */
export function dashboardHeroWideCandidates(
    item: Item,
    extras: Extras | null,
    screenPixels: number
): string[] {
    return [dashboardRowWideImage(item), extras?.backdropUrl]
        .map((url) => dashboardHeroBackdropUrl(url, screenPixels))
        .filter((url): url is string => !!url);
}

/** Every wide image of a title, in Hugo's order: the one with no text first. */
export function dashboardHeroWideImages(
    item: Item,
    extras: Extras | null,
    screenPixels: number
): string[] {
    const textless = dashboardHeroBackdropUrl(
        extras?.textlessBackdropUrl,
        screenPixels
    );
    const others = dashboardHeroWideCandidates(item, extras, screenPixels);
    return textless ? [textless, ...others] : others;
}
