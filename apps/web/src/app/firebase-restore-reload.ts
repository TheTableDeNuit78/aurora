import {
    DestroyRef,
    inject,
    provideAppInitializer,
    type EnvironmentProviders,
} from '@angular/core';
import { Store } from '@ngrx/store';
import {
    XTREAM_OPEN_CATALOGS,
    type XtreamOpenCatalog,
} from '@iptvnator/services';
import type {
    ElectronBridgeApi,
    FirebaseBackupState,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';

/**
 * 3R-FIREBASE-CATEGORIES-RELUES (Hugo, 7 Dec 2026): Firebase's read-back
 * writes in the base (a category hidden on the other PC); once it is over,
 * each open Xtream catalog reads its categories, then its content, again:
 * Films and Series show them as the other PC left them, without a relaunch.
 * Only a read-back that worked: « restoring » to another state, no error,
 * and a new last success (the read-back sets it; a sign-out clears it and
 * closing the app keeps it, so neither reloads). Never a send, never a
 * read-back that failed or tries again. Two read-backs ending close
 * together reload in turns, never two reads of one catalog at once.
 * Listening starts with the app and asks the main process its state once,
 * so a read-back begun before it (the window reloaded during one) is seen
 * to its end; a state pushed before the answer wins over it. Listening
 * stops with the app; nothing without the desktop bridge (the browser, an
 * older preload).
 */
export function provideFirebaseRestoreReload(): EnvironmentProviders {
    return provideAppInitializer(() => {
        const electron = window.electron;
        startFirebaseAppliedRefresh(electron);
        if (!electron?.onFirebaseBackupStatus) return;
        const catalogs = inject(XTREAM_OPEN_CATALOGS);
        let previous: FirebaseBackupState | null = null;
        let successBefore: number | null = null;
        let reloads: Promise<void> = Promise.resolve();
        const seen = (status: FirebaseBackupStatus) => {
            previous = status.state;
            successBefore = status.lastSuccessAt ?? null;
        };
        const stop = electron.onFirebaseBackupStatus((status) => {
            const readBack =
                previous === 'restoring' &&
                status.state !== 'restoring' &&
                status.lastError === null &&
                typeof status.lastSuccessAt === 'number' &&
                status.lastSuccessAt !== successBefore;
            seen(status);
            if (!readBack) return;
            // The catalogs open when its turn comes (one opened meanwhile too).
            reloads = reloads.then(() => reloadOpen(catalogs));
        });
        inject(DestroyRef).onDestroy(stop);
        // The state when listening starts; a failed, missing or odd answer
        // changes nothing.
        try {
            void electron
                .firebaseBackupStatus?.()
                .then((current) => {
                    if (previous === null) seen(current);
                })
                .catch(() => undefined);
        } catch {
            // A bridge that throws at once: the listening goes on.
        }
    });
}

/**
 * 3R-FIREBASE-PAGE-PREVENUE: what the backup wrote from another PC, read
 * again by the page (`firebase-applied-refresh.ts`), from the app's start to
 * its end. Its code loads only with a bridge that has the channel, none of
 * it in the first load (R-octets-initiaux); the app gone before it loaded,
 * it never listens.
 */
function startFirebaseAppliedRefresh(
    bridge: ElectronBridgeApi | undefined
): void {
    if (typeof bridge?.onFirebaseBackupApplied !== 'function') return;
    const store = inject(Store, { optional: true });
    let stop: (() => void) | null = null;
    let gone = false;
    inject(DestroyRef).onDestroy(() => {
        gone = true;
        stop?.();
    });
    void import('./firebase-applied-refresh')
        .then(({ listenFirebaseApplied }) => {
            if (gone) return;
            stop = listenFirebaseApplied(bridge, (action) =>
                store?.dispatch(action)
            );
        })
        .catch(() => undefined);
}

/**
 * Each open catalog's categories, then its content; settles once all have.
 * A store that fails is its own: its reloads log their failure
 * (withContent's logger) and decide what its lists keep; no message is
 * shown.
 */
function reloadOpen(catalogs: Set<XtreamOpenCatalog>): Promise<void> {
    const each = [...catalogs].map((catalog) => {
        try {
            return catalog
                .reloadCategories()
                .then(() => catalog.reloadCachedContent())
                .catch(() => undefined);
        } catch {
            // A reload that throws at once: nothing to undo here.
            return undefined;
        }
    });
    return Promise.all(each).then(() => undefined);
}
