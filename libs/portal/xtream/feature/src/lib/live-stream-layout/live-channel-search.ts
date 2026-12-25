import {
    createFoldedTextFilter,
    type FoldedTextSource,
} from '@iptvnator/shared/interfaces';

/** What Direct's search reads of a channel: its title, then its name. */
export interface LiveChannelSearchText {
    readonly title?: string | null;
    readonly name?: string | null;
}

/**
 * 3R-FILTRES-PLI-LENTEUR-F5 — Direct's channel search (the list beside the
 * player and its zapping), through `foldSearchText` on both sides (no
 * accents, no apostrophes: 3R-FILTRES-SANS-ACCENTS-F5), each list folded
 * once instead of at each letter: 0.53 ms a letter on Hugo's 21 846
 * channels, against 2.18 for IPTVnator's fold (banc-chaine-1424). The list
 * handed in must stay the same array from one letter to the next (a
 * `computed`'s value).
 */
const liveChannelSearch = createFoldedTextFilter<LiveChannelSearchText>(
    (item) => `${item.title ?? ''} ${item.name ?? ''}`
);

/** The channels whose title or name holds the term; all for a blank one. */
export const searchLiveChannels = <T extends LiveChannelSearchText>(
    channels: readonly T[],
    term: string
): readonly T[] => liveChannelSearch(channels, term) as readonly T[];

/** A channel's row, and where the provider files it. */
interface FiledLiveChannel extends LiveChannelSearchText {
    readonly xtream_id: number;
    readonly category_id?: string | number | null;
}

/**
 * `category`, where a click on `line` goes, unless `word` finds none of the
 * channel's `rows` there: then one where it does, the line's own first.
 * `version`, the one chosen by then, shows in `category` wherever it is filed.
 * Null, nowhere to go, when it finds none of them at all.
 */
export function categoryUnderWord(
    word: string,
    rows: readonly FiledLiveChannel[],
    category: number,
    line: FiledLiveChannel,
    version: FiledLiveChannel
): number | null {
    if (!word.trim()) return category;
    const found = searchLiveChannels(rows, word);
    if (found.length === 0) return null;
    const filed = found.map((row) => Number(row.category_id));
    if (
        filed.includes(category) ||
        found.some((row) => row.xtream_id === version.xtream_id)
    )
        return category;
    const own = Number(line.category_id);
    return filed.includes(own) ? own : filed[0];
}

/**
 * Folds a channel list ahead, while the page is idle; handed a `computed`, it
 * is only worked out then.
 */
export const prepareLiveChannelSearch = (
    channels: FoldedTextSource<LiveChannelSearchText>
): void => liveChannelSearch.prepare(channels);
