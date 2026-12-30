import type { DashboardHeroSlide } from './dashboard-hero.utils';

/**
 * The card of the phone's showcase the track rests on: the one whose left
 * edge (its `offsetLeft` less the track's margin) is nearest to the track's
 * `scrollLeft`. The first card when there is none. Pure, so jsdom, which
 * lays nothing out, can try it.
 */
export function heroPhoneIndexAt(
    scrollLeft: number,
    cardLefts: readonly number[]
): number {
    let nearest = 0;
    let nearestDistance = Number.POSITIVE_INFINITY;
    cardLefts.forEach((left, index) => {
        const distance = Math.abs(left - scrollLeft);
        if (distance < nearestDistance) {
            nearest = index;
            nearestDistance = distance;
        }
    });
    return nearest;
}

/**
 * The title's picture, laid blurred behind the bar and the phone's time (the
 * mobile app, 6.7): none for a channel, whose logo is not a picture of it.
 */
export function heroPhoneWash(slide: DashboardHeroSlide): string | null {
    return slide.contentType === 'live' ? null : (slide.backdropUrl ?? null);
}

/**
 * The pill of a phone's card (« FR | 1 h 40 »): the facts of the PC's plate
 * (`.hero__meta`), in its order — the language, the episode, then a
 * channel's category, time and account, or a title's technical line.
 */
export function heroPhonePill(slide: DashboardHeroSlide): string[] {
    const facts: (string | null)[] =
        slide.contentType === 'live'
            ? [
                  slide.language,
                  slide.episodeBadge,
                  slide.category,
                  slide.timeRange,
                  slide.source,
              ]
            : [slide.language, slide.episodeBadge, slide.technical];
    return facts.filter((fact): fact is string => !!fact);
}
