import { computed, effect, type Signal, untracked } from '@angular/core';
import { accountCountriesApart } from '@iptvnator/shared/m3u-utils';
import { groupLiveTwins } from '../../live-twin-channels.util';
import { channelNamesAreRead, whenIdle } from '../../streaming-platforms.util';
import { buildCountMap } from './with-selection-content.util';
import type { XtreamSelectionItem } from './with-selection.models';

/** What Direct reads of its whole list. */
export interface LiveList {
    /** How many channels each category shows, twins counted once (idea 3). */
    readonly itemCounts: Signal<Map<number, number>>;
    /** The whole account in the provider's order, each twin shown once. */
    readonly root: Signal<XtreamSelectionItem[]>;
}

/**
 * Direct's whole list, read before it is opened (5-DIRECT-F5): each category's
 * count and the names a country tells apart took 10 ms of its first opening,
 * for Hugo's 21 735 channels. Both are worked out in idle moments of their
 * own, once every name of the list is read there (`readChannelNamesAhead`);
 * opened before that, Direct works them out itself, as before. Call it in an
 * injection context.
 */
export function injectLiveList(sources: {
    /** The list as the store holds it. */
    readonly streams: () => readonly XtreamSelectionItem[];
    /** Its channels a category counts. */
    readonly counted: () => XtreamSelectionItem[];
    /** Its channels shown, in the provider's order. */
    readonly inProviderOrder: () => XtreamSelectionItem[];
}): LiveList {
    const itemCounts = computed(() =>
        buildCountMap(
            groupLiveTwins(sources.counted(), (item) =>
                String(Number(item.category_id))
            ) as XtreamSelectionItem[]
        )
    );
    // Never `shownTitles` here: it reads which page is open, so a list made
    // ahead from Films was made as one of Films, and again for Direct.
    const root = computed(
        () => groupLiveTwins(sources.inProviderOrder()) as XtreamSelectionItem[]
    );
    const ahead = [itemCounts, () => accountCountriesApart(root())];
    effect(() => {
        const streams = sources.streams();
        if (!channelNamesAreRead(streams)) return;
        for (const work of ahead) {
            whenIdle(() => {
                // A newer list comes with its own reading.
                if (untracked(sources.streams) === streams) work();
            });
        }
    });
    return { itemCounts, root };
}
