import {
    groupLiveTwins,
    sinkStreamingPlatformChannels,
} from '@iptvnator/portal/xtream/data-access';
import {
    xtreamCategoryKey,
    xtreamRowsByStreamId,
    type XtreamLiveChannelItem,
} from './xtream-live-channel-navigation.service';

/**
 * The rows of the guide's « Toutes les chaînes » (`'all'`) or of one group,
 * by stream id, in the order of Direct's tiles. C87 A: « Toutes les chaînes »
 * follows Direct's « Tout », its sort then the platforms' channels last
 * (C84 A), and is numbered so. Idea 3: a channel sent twice under one name is
 * one row, the one Direct keeps (its first in that order), in « Tout » and
 * per group (defect (n), seen in the exe on 23 Nov 2026 at 05:07: two
 * « FRANCE 2 » rows). C108 A: `shown` comes without the muted channels while
 * Direct's switch hides them, before the twins are grouped, so a twin that
 * answers stands in for a muted one.
 */
export function xtreamGuideScopeRows(
    scope: string,
    shown: readonly XtreamLiveChannelItem[],
    categories: Parameters<typeof sinkStreamingPlatformChannels>[1]
): Map<string, XtreamLiveChannelItem> {
    return xtreamRowsByStreamId(
        groupLiveTwins(
            scope === 'all'
                ? sinkStreamingPlatformChannels(shown, categories)
                : shown.filter(
                      (item) => xtreamCategoryKey(item.category_id) === scope
                  )
        )
    );
}
