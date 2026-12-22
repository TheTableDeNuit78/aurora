import {
    computed,
    DestroyRef,
    inject,
    signal,
    type Signal,
} from '@angular/core';
import {
    readXtreamNewTitlesList,
    XTREAM_NEW_TITLES_LIST_EVENT,
    XTREAM_NEW_TITLES_URL,
} from '@iptvnator/services';

/**
 * 3R-NOUVEAUTES-ECRAN (C371 2 b; Hugo, 5 Dec 2026 at 20:59): « Nouveautés › »
 * on the dashboard's « Nouveaux films » and « Nouvelles séries » rows while
 * the last update's titles are kept — none before the first update that
 * brought new ones. It follows the list as an update changes it.
 */
export function injectNewTitlesLink(): Signal<string | null> {
    const changed = signal(0);
    const follow = () => changed.update((count) => count + 1);
    globalThis.addEventListener?.(XTREAM_NEW_TITLES_LIST_EVENT, follow);
    inject(DestroyRef).onDestroy(() =>
        globalThis.removeEventListener?.(XTREAM_NEW_TITLES_LIST_EVENT, follow)
    );
    return computed(() => {
        changed();
        const list = readXtreamNewTitlesList(globalThis.localStorage);
        return list && list.accounts.length > 0 ? XTREAM_NEW_TITLES_URL : null;
    });
}
