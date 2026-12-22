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
 */
export function inlinePlayerHeading(
    title: string,
    seriesTitle: string | null | undefined,
    metadata: SeriesEpisodeMetadata | null | undefined
): InlinePlayerHeading {
    if (!metadata) {
        return { title, episodeText: '' };
    }
    const series = collapse(seriesTitle ?? '');
    const heading = series || title;
    const name = episodeOwnName(
        metadata.title,
        series,
        metadata.seasonNumber,
        metadata.episodeNumber
    );
    return {
        title: heading,
        episodeText:
            name && !sameText(name, heading)
                ? `${metadata.label} - ${name}`
                : metadata.label,
    };
}

function collapse(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

function sameText(a: string, b: string): boolean {
    return a.toLocaleLowerCase() === b.toLocaleLowerCase();
}
