import { computed, inject, type Signal } from '@angular/core';
import { signalStoreFeature, withComputed } from '@ngrx/signals';
import {
    type HiddenTitle,
    type HiddenTitleType,
    hiddenTitleKey,
    XtreamHiddenTitlesService,
} from '../../services/xtream-hidden-titles.service';
import type { ContentType } from '../../xtream-state';
import { mergeWhenOn } from './with-selection-content.util';
import type {
    XtreamMergeDuplicates,
    XtreamSelectionItem,
} from './with-selection.models';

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

/** A row of a list that mixes its types: the type and the name it carries. */
export interface HiddenTitleCandidate {
    readonly type?: string | null;
    readonly title?: string | null;
}

/**
 * A film or a series hidden by hand from Films or Series (« Masquer ce
 * titre », C73 B): by its name, case and accents aside, on every account —
 * the lists those screens filter on. Films and series keep apart lists;
 * a channel is never hidden here.
 */
export function isTitleHiddenByHand(
    item: HiddenTitleCandidate,
    keys: HiddenTitleKeys
): boolean {
    const list =
        item.type === 'movie'
            ? keys.vod
            : item.type === 'series'
              ? keys.series
              : null;
    return !!list?.size && list.has(hiddenTitleKey(item.title ?? ''));
}

/**
 * A mixed list (Home's rows, the search) without them. The same list comes
 * back when nothing is hidden from it, so nothing is drawn again.
 */
export function withoutTitlesHiddenByHand<T extends HiddenTitleCandidate>(
    items: T[],
    keys: HiddenTitleKeys
): T[] {
    if (!keys.vod.size && !keys.series.size) return items;
    const kept = items.filter((item) => !isTitleHiddenByHand(item, keys));
    return kept.length === items.length ? items : kept;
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

/** Each row's folded name, worked out once: rows are kept objects. */
const hiddenKeys = new WeakMap<XtreamSelectionItem, string>();

/**
 * One title hidden, and each sort, category or letter folded the name of
 * every title of the account again (5-FILMS-F3).
 */
const hiddenKeyOf = (item: XtreamSelectionItem): string => {
    let key = hiddenKeys.get(item);
    if (key === undefined) {
        key = hiddenTitleKey(hiddenTitleNameOf(item));
        hiddenKeys.set(item, key);
    }
    return key;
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
        ? items.filter((item) => !keys.has(hiddenKeyOf(item)))
        : items;
}

/** {@link withoutHiddenTitles}, then « Sans doublons » where it is on. */
export function shownTitles(
    store: HiddenListStore & {
        readonly mergeDuplicates: Signal<XtreamMergeDuplicates>;
    },
    items: XtreamSelectionItem[]
): XtreamSelectionItem[] {
    return mergeWhenOn(
        store.selectedContentType(),
        store.mergeDuplicates(),
        withoutHiddenTitles(store, items)
    );
}
