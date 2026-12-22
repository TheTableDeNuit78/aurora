import { computed, inject, type Signal } from '@angular/core';
import { signalStoreFeature, withComputed } from '@ngrx/signals';
import {
    type HiddenTitle,
    type HiddenTitleType,
    hiddenTitleKey,
    XtreamHiddenTitlesService,
} from '../../services/xtream-hidden-titles.service';
import type { ContentType } from '../../xtream-state';
import {
    type ShownListStore,
    withoutMutedTitles,
} from './with-muted-titles.feature';
import { mergeWhenOn } from './with-selection-content.util';
import type {
    XtreamMergeDuplicates,
    XtreamSelectionItem,
} from './with-selection.models';
import {
    hideWatchedOn,
    type WatchedListStore,
    withoutWatchedTitles,
} from './with-watched-titles.feature';

/** The name a catalog row is hidden by (`title` in the database, `name` from the API). */
export function hiddenTitleNameOf(item: {
    readonly title?: unknown;
    readonly name?: unknown;
}): string {
    const name = typeof item.title === 'string' ? item.title : item.name;
    return typeof name === 'string' ? name.trim() : '';
}

export type HiddenTitleKeys = Readonly<
    Record<HiddenTitleType, ReadonlySet<string>>
>;

export function hiddenTitleKeysOf(
    titles: readonly HiddenTitle[]
): HiddenTitleKeys {
    const keys = { vod: new Set<string>(), series: new Set<string>() };
    for (const title of titles)
        keys[title.type].add(hiddenTitleKey(title.name));
    return keys;
}

/**
 * « Masquer ce titre » (C73 B): the store reads the titles hidden by hand
 * from {@link XtreamHiddenTitlesService}, which owns the list.
 */
export function withHiddenTitles() {
    return signalStoreFeature(
        withComputed(() => {
            const hidden = inject(XtreamHiddenTitlesService);
            return {
                hiddenTitleKeys: computed(() =>
                    hiddenTitleKeysOf(hidden.titles())
                ),
            };
        })
    );
}

/** What the filter reads; the list is absent from a store without it. */
type HiddenListStore = {
    readonly selectedContentType: Signal<ContentType>;
    readonly hiddenTitleKeys?: Signal<HiddenTitleKeys>;
};

/** The list shown without the titles hidden by hand on its screen. */
export function withoutHiddenTitles(
    store: HiddenListStore,
    items: XtreamSelectionItem[]
): XtreamSelectionItem[] {
    const type = store.selectedContentType();
    const keys =
        type === 'vod' || type === 'series'
            ? store.hiddenTitleKeys?.()[type]
            : undefined;
    return keys?.size
        ? items.filter(
              (item) => !keys.has(hiddenTitleKey(hiddenTitleNameOf(item)))
          )
        : items;
}

/** {@link withoutSetAsideTitles}, then « Sans doublons » where it is on. */
export function shownTitles(
    store: Parameters<typeof withoutSetAsideTitles>[0] & {
        readonly mergeDuplicates: Signal<XtreamMergeDuplicates>;
    },
    items: XtreamSelectionItem[]
): XtreamSelectionItem[] {
    return mergeWhenOn(
        store.selectedContentType(),
        store.mergeDuplicates(),
        withoutSetAsideTitles(store, items)
    );
}

/**
 * Whether « Masquer les vus » alone left nothing to show: what its switch
 * hides is the only thing missing (not an empty category, not a rating).
 */
export function emptiedByWatched(
    store: ShownListStore & HiddenListStore & WatchedListStore,
    items: XtreamSelectionItem[],
    shown: readonly unknown[]
): boolean {
    return (
        shown.length === 0 &&
        hideWatchedOn(store) &&
        withoutMutedTitles(store, withoutHiddenTitles(store, items)).length > 0
    );
}

/**
 * The list without what the user set aside: the finished titles when their
 * switch is on, the titles hidden by hand, then the muted ones when theirs is
 * — all before « Sans doublons ». The finished ones first: a copy that was
 * seen says so for its title even when it is muted or hidden itself.
 */
export function withoutSetAsideTitles(
    store: ShownListStore & HiddenListStore & WatchedListStore,
    items: XtreamSelectionItem[]
): XtreamSelectionItem[] {
    return withoutMutedTitles(
        store,
        withoutHiddenTitles(store, withoutWatchedTitles(store, items))
    );
}
