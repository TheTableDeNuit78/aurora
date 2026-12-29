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

/**
 * Folds a channel list ahead, while the page is idle; handed a `computed`, it
 * is only worked out then.
 */
export const prepareLiveChannelSearch = (
    channels: FoldedTextSource<LiveChannelSearchText>
): void => liveChannelSearch.prepare(channels);
