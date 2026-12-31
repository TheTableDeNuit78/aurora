import { inject, Injector, runInInjectionContext, Signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { UnifiedCollectionDataService } from '@iptvnator/portal/shared/data-access';
import {
    CATALOG_LIST_SEARCH,
    CollectionContentType,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { DialogService } from '@iptvnator/ui/components';
import { FavoritesEmptyPillDef } from './unified-collection-favorites-empty';
import { shownCollectionRows } from './unified-collection-french-only';
import { createCollectionNotSaved } from './unified-collection-row-actions';

/**
 * The old app's history pills, kept to IPTVnator's kinds (`historique.md`
 * § 0 point 3): « Tout · Films · Séries · Chaînes ». « En cours »,
 * « Terminés », « Épisodes » and « Rattrapage » need data IPTVnator's
 * history does not keep; no pill counts anything (Hugo, 20 Nov 2026, 04:11).
 */
export const HISTORY_PILLS: readonly FavoritesEmptyPillDef[] = [
    { key: 'all', labelKey: 'WORKSPACE.GLOBAL_FAVORITES.TAB_ALL' },
    { key: 'movie', labelKey: 'WORKSPACE.GLOBAL_FAVORITES.TAB_MOVIES' },
    { key: 'series', labelKey: 'WORKSPACE.GLOBAL_FAVORITES.TAB_SERIES' },
    { key: 'live', labelKey: 'WORKSPACE.GLOBAL_FAVORITES.TAB_LIVE' },
];

const KINDS: readonly CollectionContentType[] = ['live', 'movie', 'series'];

/**
 * « Tout vider » and « Filtrer… ». Their services are read on use, through
 * the page's injector: the page provides the collection's data, and the
 * screens' state is built where they are not all provided.
 *
 * Must run in an injection context (the page's field initializer).
 */
export function createHistoryActions(
    /** The rows on screen, every kind: hidden ones (C56 B) are never cleared. */
    items: Signal<readonly UnifiedCollectionItem[]>
) {
    const injector = inject(Injector);

    return {
        /**
         * Ask with IPTVnator's dialog, then take every shown row off the
         * screen, and the whole history out of storage, further than the
         * rows the page read. Refused by the database, it is said and the
         * rows come back.
         */
        clearAll(): void {
            const rows = [...items()];
            const data = injector.get(UnifiedCollectionDataService);
            const request = data.loadedRequest();
            if (rows.length === 0 || !request) return;
            const translate = injector.get(TranslateService);
            const sayNotSaved = runInInjectionContext(
                injector,
                createCollectionNotSaved
            );
            const shownRows = runInInjectionContext(
                injector,
                shownCollectionRows
            );
            const oneAccount = request.scope === 'playlist';
            injector.get(DialogService).openConfirmDialog({
                title: translate.instant('WORKSPACE.HISTORY.CLEAR_ALL'),
                message: translate.instant(
                    oneAccount
                        ? 'WORKSPACE.HISTORY.CLEAR_ALL_MESSAGE_PLAYLIST'
                        : 'WORKSPACE.HISTORY.CLEAR_ALL_MESSAGE_ALL'
                ),
                confirmLabel: translate.instant('WORKSPACE.HISTORY.CLEAR_ALL'),
                tone: 'destructive',
                onConfirm: async () => {
                    const shown = new Set(rows.map((row) => row.uid));
                    for (const kind of KINDS) data.dropContentType(kind, shown);
                    try {
                        await data.clearHistory(request, shownRows);
                    } catch {
                        sayNotSaved();
                        await data.load({
                            mode: 'recent',
                            ...(data.loadedRequest() ?? request),
                        });
                    }
                },
            });
        },
        /**
         * The page's own filter is IPTVnator's `?q=`, which the shell's
         * search writes once the typing pauses, the rows ahead of it at
         * each letter. Without a shell, the field writes it, in place.
         */
        filter(value: string): void {
            const listSearch = injector.get(CATALOG_LIST_SEARCH);
            if (listSearch) {
                listSearch.input(value);
                return;
            }
            void injector.get(Router).navigate([], {
                relativeTo: injector.get(ActivatedRoute),
                queryParams: { q: value.trim() ? value : null },
                queryParamsHandling: 'merge',
                replaceUrl: true,
            });
        },
    };
}
