/**
 * J3's guide ribbon must stay as wide as the journey-live guide was laid out
 * for. That guide (`generateClockAlignedEpgListings`,
 * apps/xtream-mock-server/src/app/generators/live.generator.ts) centres the
 * ribbon so that it renders the same six ticks and 17 blocks at any time of
 * day, but only while the ribbon's width stays in this band: outside it,
 * `renderer.domMutationsToPlaying` moves with the hour again. The band is the
 * one apps/xtream-mock-server/src/app/clock-aligned-epg.spec.ts computes from
 * the ribbon's geometry, and that spec fails if the two differ. The width is
 * set by the player's layout and the journey's window, which no constant of
 * either spec pins, so the journey reads it in every run.
 */
export const PLAYBACK_JOURNEY_RIBBON_WIDTH_BAND_PX = {
    min: 556,
    max: 603,
} as const;

/** The guide ribbon component (libs/ui/epg, `EpgTimelineComponent`). */
export const PLAYBACK_JOURNEY_RIBBON_SELECTOR = 'app-epg-timeline';
/** Its scrolling strip, whose width can widen the rendered range. */
export const PLAYBACK_JOURNEY_RIBBON_SCROLLER_SELECTOR =
    '.epg-timeline__ribbon';

export interface PlaybackJourneyRibbonWidth {
    /** How many guide ribbons the page holds. */
    readonly ribbons: number;
    /** The ribbon host's clientWidth, which opens the rendered range. */
    readonly hostPx: number | null;
    /** The scrolling strip's clientWidth, which widens it if larger. */
    readonly scrollerPx: number | null;
}

/** The ribbon's rendered range is opened by the host and widened by the strip. */
export function playbackJourneyRibbonWidthPx(
    read: PlaybackJourneyRibbonWidth
): number {
    return Math.max(read.hostPx ?? 0, read.scrollerPx ?? 0);
}

/** Null when the ribbon is in the band; otherwise why the journey fails. */
export function playbackJourneyRibbonWidthError(
    read: PlaybackJourneyRibbonWidth
): string | null {
    const { min, max } = PLAYBACK_JOURNEY_RIBBON_WIDTH_BAND_PX;
    if (read.ribbons !== 1) {
        return (
            `playback-journey-ribbon-missing: the page holds ${read.ribbons} guide ribbons (${PLAYBACK_JOURNEY_RIBBON_SELECTOR}) ` +
            'instead of one; the journey-live guide is laid out for the one under the player ' +
            '(apps/xtream-mock-server/src/app/clock-aligned-epg.spec.ts)'
        );
    }
    const widthPx = playbackJourneyRibbonWidthPx(read);
    if (widthPx >= min && widthPx <= max) {
        return null;
    }
    return (
        `playback-journey-ribbon-width: the guide ribbon is ${widthPx} px wide (host ${read.hostPx}, strip ${read.scrollerPx}), ` +
        `outside ${min}-${max} px, where the journey-live guide renders the same ticks and blocks at any time of day, so ` +
        'renderer.domMutationsToPlaying would move with the hour again. Lay the guide out for this width ' +
        '(generateClockAlignedEpgListings in apps/xtream-mock-server/src/app/generators/live.generator.ts and ' +
        'apps/xtream-mock-server/src/app/clock-aligned-epg.spec.ts), then set the band here to the one that spec computes.'
    );
}
