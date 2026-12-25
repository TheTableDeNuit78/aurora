import {
    sameLiveLines,
    sinkStreamingPlatformChannels,
} from '@iptvnator/portal/xtream/data-access';
import {
    xtreamCategoryKey,
    type XtreamLiveChannelItem,
} from './xtream-live-channel-navigation.service';

/**
 * The channels of the guide's « Toutes les chaînes » (`'all'`) or of one
 * group, in the order of Direct's tiles, before they are its rows. C87 A:
 * « Toutes les chaînes » follows Direct's « Tout », its sort then the
 * platforms' channels last (C84 A), and is numbered so.
 */
export function xtreamGuideScopeChannels(
    scope: string,
    shown: readonly XtreamLiveChannelItem[],
    categories: Parameters<typeof sinkStreamingPlatformChannels>[1]
): readonly XtreamLiveChannelItem[] {
    return scope === 'all'
        ? sinkStreamingPlatformChannels(shown, categories)
        : shown.filter((item) => xtreamCategoryKey(item.category_id) === scope);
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
