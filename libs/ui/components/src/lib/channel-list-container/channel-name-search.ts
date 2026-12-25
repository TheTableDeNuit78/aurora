import { Channel, createFoldedTextFilter } from '@iptvnator/shared/interfaces';

/**
 * 5-DIRECT-F5 — an M3U playlist's channel search (« Toutes les chaînes », its
 * groups, and the tiles), through `foldSearchText` on both sides, each list
 * folded once instead of at each letter: Direct's own way
 * (`live-channel-search.ts`). The list handed in must stay the same array
 * from one letter to the next (a `computed`'s value).
 */
const channelNameSearch = createFoldedTextFilter<Channel>(
    (channel) => channel.name ?? ''
);

/** The channels whose name holds the term; all for a blank one. */
export const searchChannelsByName = (
    channels: readonly Channel[],
    term: string
): readonly Channel[] => channelNameSearch(channels, term);

/** Folds a channel list ahead, while the page is idle. */
export const prepareChannelNameSearch = (channels: readonly Channel[]): void =>
    channelNameSearch.prepare(channels);
