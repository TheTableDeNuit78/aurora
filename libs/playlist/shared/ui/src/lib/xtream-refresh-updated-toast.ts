import type { Injector } from '@angular/core';
import { MatSnackBar, type MatSnackBarRef } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { WAITED_SEARCHES_AFTER_UPDATE } from '@iptvnator/portal/shared/util/tokens';
import { firstValueFrom } from 'rxjs';
import {
    countXtreamNewTitles,
    keepXtreamNewTitles,
    XTREAM_NEW_TITLES_KEYS,
    XTREAM_NEW_TITLES_TOAST_MS,
    XTREAM_NEW_TITLES_URL,
    xtreamNewTitleIds,
    XtreamNewTitlesLanguage,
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
 * Its titles become the « Nouveautés » page's list (3R-NOUVEAUTES-ECRAN): a
 * message of its own, so they replace the list kept before.
 *
 * On its own beside `XtreamRefreshFlowService`, whose file is at its line
 * limit; it reads the flow's own services through its injector.
 */
export async function sayXtreamUpdated(
    injector: Injector,
    account: { readonly _id: string; readonly title: string },
    outcome: XtreamCatalogUpdateOutcome
): Promise<void> {
    const name = account.title;
    const translate = injector.get(TranslateService);
    const snackBar = injector.get(MatSnackBar);
    // « Français seul » on: only what the « Nouveautés » page will show
    // (C372); nothing left, « s est à jour. » and the list kept before.
    const added = countXtreamNewTitles(outcome);
    const titles = xtreamNewTitlesText(
        translate,
        added.movies + added.series === 0
            ? added
            : await injector
                  .get(XtreamNewTitlesLanguage)
                  .count(account._id, outcome)
                  .catch(() => added)
    );
    if (!titles) {
        const ref = snackBar.open(
            translate.instant(`${DIALOG_KEYS}.UPDATED`, { name }),
            undefined,
            { duration: UPDATED_TOAST_MS }
        );
        checkWaitedAfter(injector, account._id, outcome, ref);
        return;
    }
    keepXtreamNewTitles(
        globalThis.localStorage,
        [{ playlistId: account._id, ...xtreamNewTitleIds(outcome) }],
        false
    );
    const router = injector.get(Router);
    const ref = snackBar.open(
        translate.instant(`${DIALOG_KEYS}.UPDATED_NEW`, { name, titles }),
        translate.instant(`${XTREAM_NEW_TITLES_KEYS}.VIEW`),
        { duration: XTREAM_NEW_TITLES_TOAST_MS }
    );
    ref.onAction().subscribe(
        () => void router.navigateByUrl(XTREAM_NEW_TITLES_URL)
    );
    checkWaitedAfter(injector, account._id, outcome, ref);
}

/**
 * Idea 15: the account's waited searches run again now, what arrived said
 * once this toast is gone — « à jour » stays the first word of his click.
 * Not awaited: « Préparer » ends with its toast, as before.
 */
function checkWaitedAfter(
    injector: Injector,
    playlistId: string,
    outcome: XtreamCatalogUpdateOutcome,
    ref: MatSnackBarRef<unknown>
): void {
    const after = injector.get(WAITED_SEARCHES_AFTER_UPDATE, null);
    if (!after) return;
    after(
        playlistId,
        outcome,
        firstValueFrom(ref.afterDismissed()).catch(() => undefined)
    );
}
