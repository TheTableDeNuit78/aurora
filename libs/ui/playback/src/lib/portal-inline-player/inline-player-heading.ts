import { episodeOwnName } from '@iptvnator/shared/m3u-utils';
import type { SeriesEpisodeMetadata } from './series-playback-navigation';

/**
 * The inline player's heading: its title, then « · » and the episode's own
 * text — « Insecure · S01E01 », « Insecure · S01E02 - Pilot ».
 */
export interface InlinePlayerHeading {
    readonly title: string;
    /**
     * The episode's code, followed by its own name when it has one; empty
     * for a film or a channel.
     */
    readonly episodeText: string;
}

/**
 * Seen in the exe on 20 Nov 2026 at 21:59: « FR - Insecure - S01E01 ·
 * S01E01 - FR - Insecure - S01E01 ». A provider names its episodes after
 * the series and the number; written beside that number, the name says
 * neither again (the old Aurora's D821, after Apple's video style guide:
 * « Don't include the series name or season name in an episode title »).
 * The series heads the line, as in the player's own title
 * (`playerMediaTitle`); an episode with no name of its own shows its code
 * alone. The name's rule (`episodeOwnName`) is shared with the series
 * sheet's rows (#27).
 *
 * `seriesTitle` is the name shown — the sheet's (3R-LECTEUR-TITRE-SERIE,
 * 5 Dec 2026: TMDB's title, without « FR - »); `seriesProviderName`, the
 * provider's own, the one its episodes repeat (see `inlineEpisodeOwnName`).
 * Without it (Stalker), `seriesTitle` does both, as before.
 */
export function inlinePlayerHeading(
    title: string,
    seriesTitle: string | null | undefined,
    metadata: SeriesEpisodeMetadata | null | undefined,
    seriesProviderName?: string | null
): InlinePlayerHeading {
    if (!metadata) {
        return { title, episodeText: '' };
    }
    const series = collapse(seriesTitle ?? '');
    const provider = collapse(seriesProviderName ?? '');
    const heading = series || title;
    const name = inlineEpisodeOwnName(metadata, series, provider);
    return {
        title: heading,
        episodeText:
            name && !sameText(name, heading) && !sameText(name, provider)
                ? `${metadata.label} - ${name}`
                : metadata.label,
    };
}

/**
 * The playing episode's own name when the series goes by two (the heading's
 * and the pause screen's rule): the provider's name comes off first — its
 * episodes repeat it, « FR - Money Heist - S01E03 - Le braquage » —, the name
 * shown when the provider's is not there (an episode TMDB named « La casa de
 * papel - S01E03 »). Without the provider's name, or the same, one call with
 * the name shown: the rule as it was.
 */
export function inlineEpisodeOwnName(
    metadata: SeriesEpisodeMetadata,
    seriesTitle: string,
    seriesProviderName: string
): string {
    const { title, seasonNumber, episodeNumber } = metadata;
    const own = episodeOwnName(
        title,
        seriesProviderName || seriesTitle,
        seasonNumber,
        episodeNumber
    );
    const untouched = own === collapse(title ?? '');
    return untouched &&
        seriesProviderName &&
        seriesTitle &&
        !sameText(seriesProviderName, seriesTitle)
        ? episodeOwnName(title, seriesTitle, seasonNumber, episodeNumber)
        : own;
}

function collapse(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

function sameText(a: string, b: string): boolean {
    return a.toLocaleLowerCase() === b.toLocaleLowerCase();
}
