import { inject, Signal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import {
    CollectionLoadRequest,
    CollectionMode,
    UnifiedCollectionDataService,
} from '@iptvnator/portal/shared/data-access';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { favoriteToggleErrorKey } from './unified-collection-labels';

/**
 * Says that a change to the collection was not saved — the home's words for
 * the same gestures. Must run in an injection context; what it returns
 * outlives the page, left before the database answered.
 */
export function createCollectionNotSaved(): (key?: string) => void {
    const snackBar = inject(MatSnackBar);
    const translate = inject(TranslateService);

    return (key = 'WORKSPACE.DASHBOARD.ACTION_FAILED') =>
        void snackBar.open(translate.instant(key), undefined, {
            duration: 6000,
        });
}

/**
 * What one row of a unified collection does: leave it, toggle its heart,
 * move. A write the database refuses is said, and the screen keeps what is
 * stored: the row stays, the order comes back. Must run in an injection
 * context.
 */
export function createCollectionRowActions(options: {
    mode: Signal<CollectionMode>;
    data: UnifiedCollectionDataService;
    /** Scope of the rows on screen, the ones a move saves. */
    request: () => CollectionLoadRequest;
    /** Restore the collection from storage after a failed move. */
    reload: () => Promise<void>;
}) {
    const sayNotSaved = createCollectionNotSaved();

    return {
        async remove(item: UnifiedCollectionItem): Promise<void> {
            try {
                await options.data.removeItem(options.mode(), item);
            } catch {
                sayNotSaved();
            }
        },
        async toggleFavorite(item: UnifiedCollectionItem): Promise<void> {
            if (options.mode() !== 'recent') return;
            try {
                await options.data.toggleFavorite(item);
            } catch (error) {
                sayNotSaved(favoriteToggleErrorKey(error));
            }
        },
        async reorder(items: UnifiedCollectionItem[]): Promise<void> {
            try {
                await options.data.reorder(items, options.request());
            } catch {
                sayNotSaved();
                await options.reload();
            }
        },
    };
}
