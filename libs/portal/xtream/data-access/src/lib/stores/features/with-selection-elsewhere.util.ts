import type { Signal } from '@angular/core';
import type {
    PortalCatalogSearchElsewhere,
    PortalWatchStateFilter,
} from '@iptvnator/portal/shared/util';
import { ContentType } from '../../xtream-state';
import { shownTitles } from './with-hidden-titles.feature';
import type { PlaybackPositionsState } from './with-playback-positions.feature';
import { filterBySearchTerm } from './with-selection-content.util';
import type {
    XtreamSelectionCategory,
    XtreamSelectionItem,
} from './with-selection.models';
import { filterXtreamVodByWatchState } from './xtream-vod-watch-filter';

interface WatchStateStoreLike {
    readonly selectedContentType: Signal<ContentType>;
    readonly watchStateFilter: Signal<PortalWatchStateFilter | null>;
    readonly currentPlaylist: Signal<{ id: string } | null>;
    readonly positionsPlaylistId: Signal<
        PlaybackPositionsState['positionsPlaylistId']
    >;
    readonly positionsLoadState: Signal<
        PlaybackPositionsState['positionsLoadState']
    >;
    readonly playbackPositions: Signal<
        PlaybackPositionsState['playbackPositions']
    >;
}

type SearchStoreLike = WatchStateStoreLike &
    Parameters<typeof shownTitles>[0] & {
        readonly selectedCategoryId: Signal<number | null>;
        readonly categorySearchTerm: Signal<string>;
    };

/** The films of the watch state chosen; every title without one. */
export function inWatchState(
    store: WatchStateStoreLike,
    content: XtreamSelectionItem[]
): XtreamSelectionItem[] {
    const filter = store.watchStateFilter();
    if (store.selectedContentType() !== 'vod' || filter === null)
        return content;
    if (
        store.positionsPlaylistId() !== store.currentPlaylist()?.id ||
        store.positionsLoadState() !== 'ready'
    )
        return [];
    return filterXtreamVodByWatchState(
        content,
        filter,
        store.playbackPositions()
    );
}

/**
 * The categories whose titles have the search's words, as « Tout » would show
 * them; null without a category or without words.
 */
export function foundElsewhere(
    store: SearchStoreLike,
    content: () => XtreamSelectionItem[],
    categories: () => readonly XtreamSelectionCategory[]
): PortalCatalogSearchElsewhere[] | null {
    const term = store.categorySearchTerm();
    if (
        store.selectedContentType() === 'live' ||
        !store.selectedCategoryId() ||
        !term.trim()
    )
        return null;
    const found = filterBySearchTerm(content(), term);
    return countByCategory(
        inWatchState(store, shownTitles(store, found)),
        categories()
    );
}

/** The categories of these titles, the fullest first, then by name. */
function countByCategory(
    items: readonly XtreamSelectionItem[],
    categories: readonly XtreamSelectionCategory[]
): PortalCatalogSearchElsewhere[] {
    const counts = new Map<number, number>();
    for (const item of items) {
        const id = Number(item.category_id);
        counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return [...counts]
        .map(([id, count]) => ({ name: categoryName(categories, id), count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function categoryName(
    categories: readonly XtreamSelectionCategory[],
    id: number
): string {
    const category = categories.find(
        (own) => Number(own.id) === id || Number(own.category_id) === id
    );
    return category?.name ?? category?.category_name ?? '';
}
