import {
    DestroyRef,
    inject,
    Injector,
    provideAppInitializer,
    type EnvironmentProviders,
} from '@angular/core';
import { Store } from '@ngrx/store';
import {
    XTREAM_OPEN_CATALOGS,
    type XtreamOpenCatalog,
} from '@iptvnator/services';
import type { ElectronBridgeApi } from '@iptvnator/shared/interfaces';

/**
 * 3R-FIREBASE-CATEGORIES-RELUES (Hugo, 7 Dec 2026): Firebase's read-back
 * writes in the base (a category hidden on the other PC); once it is over,
 * each open Xtream catalog reads its categories, then its content, again:
 * Films and Series show them as the other PC left them, without a relaunch.
 * Only a read-back that worked, which the engine dates (`lastReadBackAt`):
 * never a send, a sign-out, the app closing, nor a read-back that failed or
 * tries again. Two read-backs ending close together reload in turns, never
 * two reads of one catalog at once. Listening starts with the app and asks
 * nothing (5-LANCEMENT-COMPTEURS-REMONTES-F2, a call less at each launch): a
 * read-back begun before it (the window reloaded during one) is dated after
 * the page's start. Listening stops with the app; nothing without the
 * desktop bridge (the browser, an older preload).
 */
export function provideFirebaseRestoreReload(): EnvironmentProviders {
    return provideAppInitializer(() => {
        const electron = window.electron;
        startFirebaseAppliedRefresh(electron);
        if (!electron?.onFirebaseBackupStatus) return;
        const catalogs = inject(XTREAM_OPEN_CATALOGS);
        const listeningAt = Date.now();
        /** The last read-back told, null for none; undefined: nothing told yet. */
        let seen: number | null | undefined;
        let reloads: Promise<void> = Promise.resolve();
        const stop = electron.onFirebaseBackupStatus((status) => {
            const at = status.lastReadBackAt ?? null;
            const readBack =
                at !== null &&
                (seen === undefined ? at >= listeningAt : at !== seen);
            seen = at;
            if (!readBack) return;
            // The catalogs open when its turn comes (one opened meanwhile too).
            reloads = reloads.then(() => reloadOpen(catalogs));
        });
        inject(DestroyRef).onDestroy(stop);
    });
}

/**
 * 3R-FIREBASE-PAGE-PREVENUE: what the backup wrote from another PC, read
 * again by the page (`firebase-applied-refresh.ts`), from the app's start to
 * its end. Its code loads only with a bridge that has the channel, none of
 * it in the first load (R-octets-initiaux); the app gone before it loaded,
 * it never listens. Idea 166 starts there too: the backup stopped, said by a
 * dot and one message (`firebase-stopped-notice.ts`).
 */
function startFirebaseAppliedRefresh(
    bridge: ElectronBridgeApi | undefined
): void {
    if (typeof bridge?.onFirebaseBackupApplied !== 'function') return;
    const store = inject(Store, { optional: true });
    const injector = inject(Injector);
    const stops: (() => void)[] = [];
    let gone = false;
    inject(DestroyRef).onDestroy(() => {
        gone = true;
        for (const stop of stops) stop();
    });
    void import('./firebase-applied-refresh')
        .then(({ listenFirebaseApplied, startFirebaseStopped }) => {
            if (gone) return;
            stops.push(startFirebaseStopped(bridge, injector));
            stops.push(
                listenFirebaseApplied(bridge, (action) =>
                    store?.dispatch(action)
                )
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
