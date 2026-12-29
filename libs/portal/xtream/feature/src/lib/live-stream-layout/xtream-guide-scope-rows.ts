import { computed, inject, type Signal } from '@angular/core';
import {
    sameLiveLines,
    sinkStreamingPlatformChannels,
    withoutHiddenChannels,
    XtreamHiddenTitlesService,
    type XtreamLiveLines,
} from '@iptvnator/portal/xtream/data-access';
import {
    xtreamCategoryKey,
    xtreamRowsByStreamId,
    type XtreamLiveChannelItem,
} from './xtream-live-channel-navigation.service';

interface XtreamGuideCatalogue {
    readonly getCategoriesBySelectedType: () => Parameters<
        typeof sinkStreamingPlatformChannels
    >[1];
    readonly liveLines: () => Pick<XtreamLiveLines, 'linesOf'>;
}

/** What the guide lists and searches of `all`: not the channels he hid. */
export function injectXtreamGuideListed(
    all: Signal<readonly XtreamLiveChannelItem[]>
): Signal<readonly XtreamLiveChannelItem[]> {
    const { channels } = inject(XtreamHiddenTitlesService);
    return computed(() => withoutHiddenChannels(all(), channels()));
}

/**
 * The rows of the guide's « Toutes les chaînes » (`'all'`), of its favorites
 * (`'favorites'`) or of one group, by stream id, in the order of Direct's
 * tiles. C87 A: « Toutes les chaînes » follows Direct's « Tout », its sort then
 * the platforms' channels last (C84 A), and is numbered so. Ideas 3 and 44: a
 * channel is one row, the version Direct's line shows (`linesOf`), in « Tout »
 * and per group (defect (n), seen in the exe on 23 Nov 2026 at 05:07: two
 * « FRANCE 2 » rows). The favorites stay as the Favorites screen keeps them,
 * from `all`: a channel he hid keeps its star, and leaves `shown` (C704 A).
 */
export function xtreamGuideRows(
    scope: Signal<string>,
    shown: Signal<readonly XtreamLiveChannelItem[]>,
    all: Signal<readonly XtreamLiveChannelItem[]>,
    favorites: Signal<ReadonlyMap<number, XtreamLiveChannelItem>>,
    store: XtreamGuideCatalogue
): Signal<ReadonlyMap<string, XtreamLiveChannelItem>> {
    // One list whichever channel plays: `linesOf` joins its versions once.
    const channels = computed(() => {
        const id = scope();
        return id === 'all'
            ? sinkStreamingPlatformChannels(
                  shown(),
                  store.getCategoriesBySelectedType()
              )
            : shown().filter(
                  (item) => xtreamCategoryKey(item.category_id) === id
              );
    });
    return computed(
        () => {
            if (scope() !== 'favorites')
                return xtreamRowsByStreamId(
                    store.liveLines().linesOf(channels())
                );
            const kept = favorites();
            return xtreamRowsByStreamId(
                all().filter((item) => kept.get(item.xtream_id) === item)
            );
        },
        { equal: sameXtreamGuideRows }
    );
}

/**
 * The same rows in the same order: a channel opened, whose line was the one
 * shown already, reads no guide again.
 */
const sameXtreamGuideRows = (
    left: ReadonlyMap<string, XtreamLiveChannelItem>,
    right: ReadonlyMap<string, XtreamLiveChannelItem>
): boolean =>
    left === right ||
    (left.size === right.size &&
        sameLiveLines([...left.values()], [...right.values()]));
