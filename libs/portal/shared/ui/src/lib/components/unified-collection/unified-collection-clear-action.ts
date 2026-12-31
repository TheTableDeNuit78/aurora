import { inject, Signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import {
    CollectionLoadRequest,
    CollectionMode,
    UnifiedCollectionDataService,
} from '@iptvnator/portal/shared/data-access';
import { DialogService } from '@iptvnator/ui/components';
import { shownCollectionRows } from './unified-collection-french-only';
import { resolveClearCollectionDialogKeys } from './unified-collection-labels';
import { createCollectionNotSaved } from './unified-collection-row-actions';

export interface ClearCollectionAction {
    /** Ask for confirmation, then clear every row of the tab on screen. */
    run(): void;
}

/**
 * "Clear this tab" for a unified collection. The rows leave the screen as
 * soon as the user confirms; a write that then fails is said, and puts the
 * collection back the way storage has it. The history goes further than the
 * rows the page read: every one of the tab's kind. Must run in an injection
 * context.
 */
export function createClearCollectionAction(options: {
    mode: Signal<CollectionMode>;
    /** Rows of the tab on screen — the ones this clears. */
    items: Signal<UnifiedCollectionItem[]>;
    typeLabelKey: Signal<string>;
    /** What those rows were read for; a single playlist names the wording. */
    request: Signal<CollectionLoadRequest>;
    data: UnifiedCollectionDataService;
    /** Drop the cleared tab and move to one that still has rows. */
    dropCurrentType: () => void;
    /** Restore the collection from storage after a failed write. */
    reload: () => Promise<void>;
}): ClearCollectionAction {
    const dialogService = inject(DialogService);
    const translate = inject(TranslateService);
    const sayNotSaved = createCollectionNotSaved();
    const shownRows = shownCollectionRows();

    return {
        run(): void {
            const itemsToRemove = options.items();
            if (itemsToRemove.length === 0) {
                return;
            }

            const isFavorites = options.mode() === 'favorites';
            const request = options.request();
            const kind = itemsToRemove[0].contentType;
            const type = translate.instant(options.typeLabelKey());
            const { titleKey, messageKey } = resolveClearCollectionDialogKeys(
                options.mode(),
                request.scope === 'playlist'
            );

            dialogService.openConfirmDialog({
                title: translate.instant(titleKey, { type }),
                message: translate.instant(messageKey, { type }),
                confirmLabel: translate.instant('CLEAR'),
                tone: 'destructive',
                onConfirm: async () => {
                    options.dropCurrentType();
                    try {
                        await (isFavorites
                            ? options.data.clearFavorites(itemsToRemove)
                            : options.data.clearHistory(
                                  request,
                                  shownRows,
                                  kind
                              ));
                    } catch {
                        sayNotSaved();
                        await options.reload();
                    }
                },
            });
        },
    };
}
