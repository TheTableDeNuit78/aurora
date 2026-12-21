import type { PlayerPauseDetails } from '../player-controls/player-controls.model';
import { inlineEpisodeOwnName } from './inline-player-heading';
import type { SeriesEpisodeMetadata } from './series-playback-navigation';

export interface InlinePauseSources {
    readonly isLive: boolean;
    /** The series' name shown (a sheet's `h1`). */
    readonly seriesTitle: string | null | undefined;
    /**
     * The provider's own name, the one its episodes repeat, when the host
     * shows another (3R-LECTEUR-TITRE-SERIE); absent, `seriesTitle` is both.
     */
    readonly seriesProviderName?: string | null;
    readonly metadata: SeriesEpisodeMetadata | null | undefined;
    /** The playing episode's summary, off the episode list (TMDB or provider). */
    readonly episodeOverview: string | null | undefined;
    /** What a film's sheet passes: its summary and its year. */
    readonly overview: string | null | undefined;
    readonly year: string | null | undefined;
}

/**
 * What the pause screen recalls under the title (idea 24): an episode's
 * numbers, its own name and its summary — the series' only when the episode
 * has none —, or a film's year and summary. Nothing for a live channel. The
 * name follows the inline heading's rule (`episodeOwnName`): never the
 * series nor the code again.
 */
export function inlinePauseDetails(
    sources: InlinePauseSources
): PlayerPauseDetails | null {
    if (sources.isLive) {
        return null;
    }
    const overview = text(sources.overview);
    const metadata = sources.metadata;
    if (!metadata) {
        return { year: text(sources.year), overview };
    }
    const series = text(sources.seriesTitle);
    const provider = text(sources.seriesProviderName);
    const name = text(
        inlineEpisodeOwnName(metadata, series ?? '', provider ?? '')
    );
    return {
        season: metadata.seasonNumber,
        episode: metadata.episodeNumber,
        episodeTitle:
            name && !repeats(name, series) && !repeats(name, provider)
                ? name
                : null,
        overview: text(sources.episodeOverview) ?? overview,
    };
}

/** A name that only says the series' again. */
function repeats(name: string, series: string | null): boolean {
    return (
        series !== null &&
        name.toLocaleLowerCase() === series.toLocaleLowerCase()
    );
}

function text(value: string | null | undefined): string | null {
    const trimmed = value?.replace(/\s+/g, ' ').trim();
    return trimmed ? trimmed : null;
}
