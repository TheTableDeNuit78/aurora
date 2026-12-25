import { computed, effect, type Signal, untracked } from '@angular/core';
import { accountCountriesApart } from '@iptvnator/shared/m3u-utils';
import { liveGuideIdOf } from '../../live-twin-channels.util';
import type { LiveLineRow } from '../../live-version-lines.util';
import { channelNamesAreRead, whenIdle } from '../../streaming-platforms.util';
import type { injectLiveLines } from './with-selection-live-lines.util';
import type { XtreamSelectionItem } from './with-selection.models';

/** What Direct reads of its whole list. */
export interface LiveList {
    /** How many lines each category shows, a channel once (ideas 3 and 44). */
    readonly itemCounts: Signal<Map<number, number>>;
    /** The whole account in the provider's order, a line per channel. */
    readonly root: Signal<XtreamSelectionItem[]>;
    /** How many of its lines have a guide, their own or a sister's. */
    readonly guided: Signal<number>;
}

/**
 * Direct's whole list, read before it is opened (5-DIRECT-F5): each category's
 * count and the names a country tells apart took 10 ms of its first opening,
 * for Hugo's 21 735 channels. Both are worked out in idle moments of their
 * own, once every name of the list is read there (`readChannelNamesAhead`);
 * opened before that, Direct works them out itself, as before. The header's
 * « avec programme » goes with them, and is counted once for each list: the
 * page counted every channel again each time it opened. `live` makes its
 * lines. Call it in an injection context.
 */
export function injectLiveList(
    live: ReturnType<typeof injectLiveLines>,
    sources: {
        /** The list as the store holds it. */
        readonly streams: () => readonly XtreamSelectionItem[];
        /** Its channels a category counts. */
        readonly counted: () => XtreamSelectionItem[];
        /** Its channels shown, in the provider's order. */
        readonly inProviderOrder: () => XtreamSelectionItem[];
    }
): LiveList {
    const itemCounts = computed(() => live.counts(sources.counted()));
    // Never `shownTitles` here: it reads which page is open, so a list made
    // ahead from Films was made as one of Films, and again for Direct.
    const root = live.shown(sources.inProviderOrder);
    const guided = computed(() => {
        let count = 0;
        for (const row of root() as unknown as readonly LiveLineRow[])
            if (liveGuideIdOf(row) || live.lines.guideLenderOf(row)) count++;
        return count;
    });
    const ahead = [itemCounts, () => accountCountriesApart(root()), guided];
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
    return { itemCounts, root, guided };
}
