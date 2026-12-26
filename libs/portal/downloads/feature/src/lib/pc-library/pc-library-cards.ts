import type { GridListItem } from '@iptvnator/portal/shared/ui';
import {
    getPortalPlaybackProgressPercent,
    isPortalPlaybackInProgress,
    isPortalPlaybackWatched,
    pcLibraryPosition,
    portalSeriesBadge,
    type PcLibraryFilm,
    type PcLibrarySeries,
    type PcLibraryTitle,
} from '@iptvnator/portal/shared/util';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';

/**
 * A film or a series of « Mes fichiers » as a card of Films or Séries. No
 * `xtream_id`: it is of no account, and has no star. `yearOf` and `offeredOf`
 * (« 4K dispo ») are read when the card is drawn, as its poster
 * (`withPcLibraryPoster`).
 */
export function pcLibraryCard(
    title: PcLibraryTitle,
    yearOf: () => number | undefined,
    offeredOf: () => string | null
): GridListItem {
    return {
        id: title.key,
        // Its name alone would take another film's poster.
        ownPosterOnly: true,
        get title() {
            const year = yearOf();
            return year ? `${title.title} (${year})` : title.title;
        },
        get offeredQuality() {
            return offeredOf();
        },
        ...(title.kind === 'film' ? filmState(title) : seriesState(title)),
    };
}

function filmState({ file }: PcLibraryFilm): Partial<GridListItem> {
    const position = pcLibraryPosition(file.place);
    if (isPortalPlaybackWatched(position)) return { watchState: 'watched' };
    return isPortalPlaybackInProgress(position)
        ? {
              progress: getPortalPlaybackProgressPercent(position),
              watchState: 'in-progress',
          }
        : {};
}

function seriesState({ seasons }: PcLibrarySeries): Partial<GridListItem> {
    const played: PlaybackPositionData[] = [];
    let whole = true;
    for (const { episodes, number } of seasons) {
        const seen = new Set<number | undefined>();
        for (const file of episodes) {
            const position = pcLibraryPosition(file.place);
            const watched = isPortalPlaybackWatched(position);
            if (watched) seen.add(file.episode);
            if (position && (watched || isPortalPlaybackInProgress(position))) {
                played.push({
                    ...position,
                    episodeNumber: file.episode,
                    seasonNumber: number,
                });
            }
        }
        // An episode kept twice is watched once.
        whole = whole && episodes.every(({ episode }) => seen.has(episode));
    }
    if (whole) return { watchState: 'watched' };
    const seriesBadge = portalSeriesBadge(played);
    return seriesBadge ? { seriesBadge, watchState: 'in-progress' } : {};
}
