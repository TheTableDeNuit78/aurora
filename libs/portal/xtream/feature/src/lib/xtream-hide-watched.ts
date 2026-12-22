import { computed, Signal } from '@angular/core';
import type {
    PortalCatalogWatchedTitles,
    PortalWatchStateFilter,
} from '@iptvnator/portal/shared/util';

/**
 * Where C109 1 kept each screen's choice (`…vod`, `…series`). Read no more,
 * and left on disk: « Masquer les vus » is gone (Hugo, 29 Nov 2026 at 03:05).
 */
export const HIDE_WATCHED_STORAGE_PREFIX = 'aurora-catalog-hide-watched-';

type WatchedScreen = 'vod' | 'series';

/** What « Masquer les vus » needs of the Xtream store. */
export interface XtreamHideWatchedStore {
    selectedContentType: Signal<string>;
    hideWatchedTitles: Signal<Readonly<Record<WatchedScreen, boolean>>>;
    watchedVodIds: Signal<ReadonlySet<number>>;
    watchedSeriesIds: Signal<ReadonlySet<number>>;
    emptiedByWatchedTitles: Signal<boolean>;
    watchStateFilter: Signal<PortalWatchStateFilter>;
    setHideWatchedTitles(screen: WatchedScreen, value: boolean): void;
    setWatchStateFilter(value: PortalWatchStateFilter): void;
}

const screenOf = (type: string): WatchedScreen | null =>
    type === 'vod' || type === 'series' ? type : null;

/**
 * Xtream's whole-list filter of the finished titles, on Films and Series
 * (C109 1, Hugo, 24 Nov 2026 at 13:31). Its button left with « Masquer les
 * vus » (Hugo, 29 Nov 2026 at 03:05: « je ne veux plus les voir, que ce soit
 * dans séries, films ou autre »): `restore` turns it off on each catalog
 * entry, whatever a screen saved before — no title stays hidden with nothing
 * left to show it — and nothing is saved any more.
 *
 * « Vus » in the watch list (C170 a) asks for what this hides: the last one
 * asked wins, the other goes off, so neither says one thing while the list
 * shows another.
 */
export function createXtreamHideWatched(
    store: XtreamHideWatchedStore
): PortalCatalogWatchedTitles & {
    restore(): void;
    statusAsked(value: PortalWatchStateFilter): void;
} {
    const screen = computed(() => screenOf(store.selectedContentType()));
    const enabled = computed(() => {
        const shown = screen();
        return shown !== null && store.hideWatchedTitles()[shown];
    });
    const setEnabled = (value: boolean): void => {
        const shown = screen();
        if (!shown) return;
        if (value && store.watchStateFilter() === 'watched') {
            store.setWatchStateFilter(null);
        }
        store.setHideWatchedTitles(shown, value);
    };
    return {
        supported: computed(() => screen() !== null),
        count: computed(() => {
            const shown = screen();
            if (!shown) return 0;
            return shown === 'series'
                ? store.watchedSeriesIds().size
                : store.watchedVodIds().size;
        }),
        enabled,
        emptied: store.emptiedByWatchedTitles,
        setEnabled,
        restore(): void {
            store.setHideWatchedTitles('vod', false);
            store.setHideWatchedTitles('series', false);
        },
        statusAsked(value): void {
            if (value === 'watched' && enabled()) setEnabled(false);
        },
    };
}
