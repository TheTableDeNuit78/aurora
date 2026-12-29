import { DestroyRef, type Injector } from '@angular/core';
import { NavigationError, Router } from '@angular/router';
import type { TranslateService } from '@ngx-translate/core';
import type { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { requestFailureToasts } from './request-failure-toast';

/**
 * Loaded with this module, while the PC still answers: the transport whose
 * failure toast says the PC is gone (`pwa-xtream-request.ts`). The phone's
 * Films may come from the PC's catalog without a single Xtream request, so
 * its first one could be the film touched once the PC has gone — the code
 * that would have said so could no longer be fetched.
 */
export { forwardPwaXtreamRequest } from './pwa-xtream-request';

/** A module the browser could not fetch: Chromium, Firefox, Safari. */
const MODULE_LOAD_FAILURE =
    /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;

/** Whether `error` is a module the browser could not fetch. */
export function isModuleLoadFailure(error: unknown): boolean {
    const message = (error as { message?: unknown } | null | undefined)
        ?.message;
    return typeof message === 'string' && MODULE_LOAD_FAILURE.test(message);
}

/**
 * 3R-TEL-PC-INJOIGNABLE-QUESTION-F4 (Hugo, 10 Dec 2026 at 15:45: « Je n'ai
 * pas vu le bandeau en bas de mon écran »): on the phone, the PC serves the
 * app's code too, and over plain http no service worker keeps it. Once the
 * PC has gone, a screen whose code was not fetched yet cannot open: the
 * film touched did nothing, without a word (the e2e
 * `aurora-telephone-pc-injoignable`, its film sheet's code not warmed yet).
 * Such a navigation now says what a request the PC no longer answers says,
 * once while that sentence shows (`requestFailureToasts`). Never on the
 * desktop: its code is on its own disk, and only the phone's service loads
 * this module. The toast and the words come from that service, as
 * `pwa-xtream-request.ts` gets them: importing `LazySnackBar` here split its
 * module off the startup chunk, one more file to fetch at every start (the
 * initial-bytes ratchet, 10 Dec 2026: 49 → 50 files).
 * The phone app holds its own code (4.37): there, it is opened again.
 */
export function watchPcUnreachable(
    injector: Injector,
    snackBar: Pick<LazySnackBar, 'open'>,
    translate: Pick<TranslateService, 'instant'>
): void {
    const subscription = injector.get(Router).events.subscribe((event) => {
        if (
            !(event instanceof NavigationError) ||
            !isModuleLoadFailure(event.error)
        )
            return;
        void requestFailureToasts(snackBar).open(
            translate.instant(
                phoneApp()
                    ? 'STARTUP.LOST_PC'
                    : 'PORTALS.REQUEST_ERRORS.PC_UNREACHABLE'
            ),
            translate.instant('CLOSE'),
            { duration: 5000 }
        );
    });
    injector.get(DestroyRef).onDestroy(() => subscription.unsubscribe());
}
