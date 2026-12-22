import type { Injector } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import {
    countXtreamNewTitles,
    XTREAM_NEW_TITLES_KEYS,
    XTREAM_NEW_TITLES_TOAST_MS,
    XTREAM_NEW_TITLES_URL,
    xtreamNewTitlesText,
} from '@iptvnator/services';
import type { XtreamCatalogUpdateOutcome } from '@iptvnator/shared/interfaces';

const DIALOG_KEYS = 'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG';

/** « s est à jour. » alone stays as long as before C322. */
const UPDATED_TOAST_MS = 3000;

/**
 * The last word of « Préparer » once an account is up to date (C322 A; Hugo,
 * 3 Dec 2026 at 15:08: « normalement il doit avoir une notif qui dit X films
 * et X series nouveaux ou quoi et quand je clique ca me dit les nouveaux
 * film/serie ? »). One message, never two: « s est à jour : 3 nouveaux films,
 * 1 nouvelle série » with « Voir » for 15 s when the provider added films or
 * series — « Voir » opens what the update alone's announcement opens —, else
 * « s est à jour. » for 3 s, as before. They count as the update alone counts
 * them (`countXtreamNewTitles`): never a channel, never a catalog a guard kept.
 *
 * On its own beside `XtreamRefreshFlowService`, whose file is at its line
 * limit; it reads the flow's own services through its injector.
 */
export function sayXtreamUpdated(
    injector: Injector,
    name: string,
    outcome: XtreamCatalogUpdateOutcome
): void {
    const translate = injector.get(TranslateService);
    const snackBar = injector.get(MatSnackBar);
    const titles = xtreamNewTitlesText(
        translate,
        countXtreamNewTitles(outcome)
    );
    if (!titles) {
        snackBar.open(
            translate.instant(`${DIALOG_KEYS}.UPDATED`, { name }),
            undefined,
            { duration: UPDATED_TOAST_MS }
        );
        return;
    }
    const router = injector.get(Router);
    snackBar
        .open(
            translate.instant(`${DIALOG_KEYS}.UPDATED_NEW`, { name, titles }),
            translate.instant(`${XTREAM_NEW_TITLES_KEYS}.VIEW`),
            { duration: XTREAM_NEW_TITLES_TOAST_MS }
        )
        .onAction()
        .subscribe(() => void router.navigateByUrl(XTREAM_NEW_TITLES_URL));
}
