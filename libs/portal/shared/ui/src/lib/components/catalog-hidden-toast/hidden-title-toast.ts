import { inject, Injector } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import {
    CatalogHiddenToastComponent,
    type CatalogHiddenToastData,
} from './catalog-hidden-toast.component';

/** How long « Annuler » stays: the old toast's 6 000 ms. */
export const HIDDEN_TITLE_UNDO_MS = 6000;

/**
 * « Masqué », the name, then where the list is: « Réglages ▸ Général… » (the
 * old toast said « Réseau », stale there: its list was in Catalogue), and
 * « Annuler ». One toast for a film, a series and a channel of Direct; what
 * draws it is looked for at the click only.
 */
export function injectHiddenTitleToast(): (
    name: string,
    undo: () => void
) => void {
    const injector = inject(Injector);
    return (name, undo) => {
        const translate = injector.get(TranslateService);
        const data: CatalogHiddenToastData = {
            message: translate.instant('WORKSPACE.CARD_MENU.HIDDEN'),
            name,
            hint: translate.instant('WORKSPACE.CARD_MENU.HIDDEN_HINT'),
            undoLabel: translate.instant('PORTALS.MULTI_SOURCE.UNDO'),
            closeLabel: translate.instant('CLOSE'),
        };
        injector
            .get(MatSnackBar)
            .openFromComponent(CatalogHiddenToastComponent, {
                data,
                duration: HIDDEN_TITLE_UNDO_MS,
                panelClass: ['app-toast', 'app-toast--success'],
            })
            .onAction()
            .subscribe(() => undo());
    };
}
