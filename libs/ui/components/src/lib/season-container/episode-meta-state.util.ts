import { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { resolveEpisodeInfo } from './season-watch-toggle.util';

/**
 * How the selected season's episodes render:
 * - `loading`: metadata is still on its way — skeleton rows at final height;
 * - `full`: rows with thumbnails and plots (a missing still falls back to
 *   the series poster, else « 04 »; a missing plot leaves its line out);
 * - `bare`: IPTVnator's 44px text rows for a season with no plot and no
 *   usable still. Aurora no longer chooses it (C140 a, Hugo, 25 Nov 2026):
 *   like the old app, those seasons keep full rows (fiche-serie.md:70-71).
 */
export type EpisodeMetaState = 'loading' | 'full' | 'bare';

export interface EpisodeStillContext {
    /**
     * False when every episode of the season repeats one image: providers
     * often send the series poster as each episode's picture.
     */
    readonly distinctStills: boolean;
    /** Series poster and season cover: a "still" equal to either is none. */
    readonly posterUrls: readonly (string | null | undefined)[];
}

/**
 * True when the episodes carry genuinely distinct stills (TMDB or
 * per-episode provider art). When one image repeats across episodes
 * (providers often send the series poster as every still) the thumbnails
 * fall back instead of a column of identical bright posters. A still that
 * only one episode carries is its own, not a repeat: the other episodes
 * simply have none.
 */
export function hasDistinctStills(
    episodes: readonly XtreamSerieEpisode[]
): boolean {
    const images = episodes
        .map((episode) => resolveEpisodeInfo(episode)?.movie_image)
        .filter((image): image is string => !!image);
    // One image on one episode is a still; one image on several is a
    // repeat; two or more different images are stills.
    return images.length === 1 || new Set(images).size > 1;
}

/** The episode's own still, or null when it has none worth showing. */
export function usableStillUrl(
    episode: XtreamSerieEpisode,
    context: EpisodeStillContext
): string | null {
    const image = resolveEpisodeInfo(episode)?.movie_image?.trim();
    if (!image || !context.distinctStills) {
        return null;
    }
    return context.posterUrls.some((poster) => poster?.trim() === image)
        ? null
        : image;
}

function hasPlot(episode: XtreamSerieEpisode): boolean {
    return !!resolveEpisodeInfo(episode)?.plot?.trim();
}

export interface EpisodeLoadingState {
    /** The provider's season or episode list is still on its way. */
    readonly list: boolean;
    /** A TMDB lookup that could still fill the episodes is outstanding. */
    readonly metadata: boolean;
    /**
     * A lookup that could still bring the season's own synopsis is
     * outstanding, and none is known yet. The synopsis renders above the
     * rows: landing after them, it would push every row down.
     */
    readonly synopsis?: boolean;
}

/**
 * Decided from the data, never from timing alone: `loading` while the
 * provider list is outstanding; once it is in, `full` — and `loading`
 * instead while metadata that could still fill rows with nothing of their
 * own (no plot, no usable still) is outstanding, so their tiles do not
 * swap from the poster to a still on screen. A season the provider already
 * describes — its episodes, and its synopsis or no synopsis to come —
 * renders at once; the metadata then lands in place.
 */
export function resolveEpisodeMetaState(
    episodes: readonly XtreamSerieEpisode[],
    loading: EpisodeLoadingState,
    context: EpisodeStillContext
): EpisodeMetaState {
    if (loading.list) {
        return 'loading';
    }
    if (episodes.length === 0) {
        return 'full';
    }
    if (loading.synopsis) {
        return 'loading';
    }
    const nothingOwn = episodes.every(
        (episode) => !hasPlot(episode) && !usableStillUrl(episode, context)
    );
    return nothingOwn && loading.metadata ? 'loading' : 'full';
}
