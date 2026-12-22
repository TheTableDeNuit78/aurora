import { DestroyRef, effect, inject, Signal, untracked } from '@angular/core';
import { WorkspaceHeaderContextService } from '@iptvnator/portal/shared/util';

/** The history's « Tout vider » in the phone's bar. */
export const HISTORY_CLEAR_PHONE_ACTION_ID = 'history-clear-all';

/**
 * T-TEL-HISTORIQUE (Hugo, 7 Dec 2026 at 19:53, #2170 : « fait les autres
 * ecrans de telephone » ; 21:10, #2184): on a phone held upright, « Tout
 * vider » sits at the right of the bar's « ‹ Historique », as
 * `historique.html:51` draws it. The page hands it to the bar while it has
 * rows to clear; the bar draws it only while it names the screen (never on
 * the PC), and the page's own button hides there (its phone sheet).
 */
export function setupHistoryClearPhoneAction(
    favorites: { isHistory: Signal<boolean>; clearHistory: () => void },
    rows: Signal<readonly unknown[]>
): void {
    const header = inject(WorkspaceHeaderContextService);
    effect(() => {
        const show = favorites.isHistory() && rows().length > 0;
        untracked(() => {
            if (show) {
                header.setPhoneAction({
                    id: HISTORY_CLEAR_PHONE_ACTION_ID,
                    icon: 'delete',
                    labelKey: 'WORKSPACE.HISTORY.CLEAR_ALL',
                    danger: true,
                    run: () => favorites.clearHistory(),
                });
            } else {
                header.clearPhoneAction(HISTORY_CLEAR_PHONE_ACTION_ID);
            }
        });
    });
    inject(DestroyRef).onDestroy(() =>
        header.clearPhoneAction(HISTORY_CLEAR_PHONE_ACTION_ID)
    );
}
