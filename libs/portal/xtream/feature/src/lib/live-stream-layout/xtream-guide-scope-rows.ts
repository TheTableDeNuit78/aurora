import {
    sameLiveLines,
    sinkStreamingPlatformChannels,
    type XtreamLiveLines,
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
 * (C84 A), and is numbered so. Ideas 3 and 44: a channel is one row, the
 * version Direct's line shows (`lines`), in « Tout » and per group (defect
 * (n), seen in the exe on 23 Nov 2026 at 05:07: two « FRANCE 2 » rows).
 */
export function xtreamGuideScopeRows(
    scope: string,
    shown: readonly XtreamLiveChannelItem[],
    categories: Parameters<typeof sinkStreamingPlatformChannels>[1],
    lines: Pick<XtreamLiveLines, 'linesOf'>
): Map<string, XtreamLiveChannelItem> {
    return xtreamRowsByStreamId(
        lines.linesOf(
            scope === 'all'
                ? sinkStreamingPlatformChannels(shown, categories)
                : shown.filter(
                      (item) => xtreamCategoryKey(item.category_id) === scope
                  )
        )
    );
}

/**
 * The same rows in the same order: a channel opened, whose line was the one
 * shown already, reads no guide again.
 */
export const sameXtreamGuideRows = (
    left: ReadonlyMap<string, XtreamLiveChannelItem>,
    right: ReadonlyMap<string, XtreamLiveChannelItem>
): boolean =>
    left === right ||
    (left.size === right.size &&
        sameLiveLines([...left.values()], [...right.values()]));
