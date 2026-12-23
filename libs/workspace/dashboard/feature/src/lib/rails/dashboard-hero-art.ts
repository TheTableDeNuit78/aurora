import type { DashboardHeroSlide } from './dashboard-hero.utils';

/** A title with no 16:9 backdrop: its poster stands on the right, whole. */
export function showsSharpPoster(slide: DashboardHeroSlide): boolean {
    return (
        slide.backdropSource === 'poster' &&
        slide.contentType !== 'live' &&
        !!slide.backdropUrl
    );
}

/**
 * Over a 16:9 backdrop or a live channel's stage, the text gets a soft shade
 * behind it (`.hero__content--on-art`); a poster's darkened wash and the
 * no-image ground are dark enough on their own.
 */
export function isOnArt(slide: DashboardHeroSlide): boolean {
    return (
        slide.contentType === 'live' ||
        (slide.backdropSource === 'backdrop' && !!slide.backdropUrl)
    );
}

/** The sharp poster a slide stands on the right, or null. */
export function sharpPosterUrl(
    slide: DashboardHeroSlide | undefined
): string | null {
    return slide && showsSharpPoster(slide)
        ? (slide.backdropUrl ?? null)
        : null;
}
