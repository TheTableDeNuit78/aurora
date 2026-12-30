import { DestroyRef, effect, inject, untracked } from '@angular/core';
import {
    asksCatalogAgain,
    NetworkStatusService,
    type XtreamOpenCatalog,
} from '@iptvnator/services';
import {
    heavyWaits,
    internetWorks,
    phoneApp,
} from '@iptvnator/shared/interfaces';

/**
 * How long after an ask that failed the next one goes, once the network is
 * back: a device says « back » before anything answers (the router's own
 * Internet, its name server). The sheets do the same (detail-failure-watch.ts).
 */
export const CATALOG_ASKED_AGAIN_AFTER_MS = [1_000, 2_000, 4_000];

/** Then this often, the provider still out of reach: one light ask, no list. */
export const PROVIDER_OUT_ASKED_EVERY_MS = 15_000;

/**
 * How long after the return a failure may still come from it. A box that
 * restarts gives its own network first, the Internet minutes later, and no
 * second « online » says so; a load the return cut takes up to 30 s to fail.
 * Past this, it is left to the button.
 */
export const RETURN_COUNTS_FOR_MS = 300_000;

type CatalogAskedAgain = Pick<
    XtreamOpenCatalog,
    | 'isContentBlocked'
    | 'contentInitBlockReason'
    | 'isContentInitialized'
    | 'portalStatus'
> & {
    retryContentInitialization(byItself?: boolean): Promise<void>;
    recheckPortal(): Promise<void>;
};

/**
 * Whether the whole lists nobody asked for wait for another network (the
 * mobile app, 4.74): up to 83 MB each time, where the phone app lets what is
 * heavy wait (4.16). His own ask, « Réessayer » or a page he opens, never does.
 */
export const wholeListsWait = (): boolean =>
    phoneApp() !== null && heavyWaits();

/**
 * 3R-HORS-LIGNE-RETOUR-AUTRE-PAGE-F1 (fenêtre 1, 14 Dec 2026): the network
 * back (`online`, as the film sheet does: detail-failure-watch.ts), a load
 * that failed — or a provider out of reach — asks again by itself, wherever
 * the user is: on Films while only Séries failed, or away from the account.
 * Lived in the content gate, which saw it only from the section showing the
 * error (3R-HORS-LIGNE-PENDANT-LE-CHARGEMENT-F1).
 *
 * DEFAUT-CATALOGUE-RETOUR-RESEAU-UNE-FOIS-F1 (26 Dec 2026): it asked once, at
 * « online ». That ask lost, « injoignable » stayed until a click; and a first
 * load still under way at the return failed after it, unheard. The lists still
 * missing, it asks {@link CATALOG_ASKED_AGAIN_AFTER_MS} more, one at a time,
 * then every {@link PROVIDER_OUT_ASKED_EVERY_MS} while the provider is out of
 * reach, and stops {@link RETURN_COUNTS_FOR_MS} after the return: one really
 * down is left alone. Called in an injection context (the store's `onInit`),
 * and ends with it.
 *
 * Where {@link wholeListsWait}, only the light ask goes: once the provider
 * answers it, the lists wait for the phone's next network.
 */
export function askCatalogAfterReturn(store: CatalogAskedAgain): void {
    const network = inject(NetworkStatusService);
    let waits = [...CATALOG_ASKED_AGAIN_AFTER_MS];
    let next: ReturnType<typeof setTimeout> | undefined;
    /** The newest ask while it is under way; an older one says nothing. */
    let asking: symbol | null = null;
    let closed = false;
    /** The lists' own return: the network where they wait no more. */
    let freedAt = -Infinity;
    const sinceReturn = () =>
        Math.min(network.sinceReturn(), performance.now() - freedAt);

    const listsMissing = () =>
        asksCatalogAgain(store) ||
        // Saved lists show, the provider out of reach (`recheckPortal`).
        (!!store.isContentInitialized?.() &&
            store.portalStatus?.() === 'unavailable');

    const askLater = () => {
        if (asking || next !== undefined || !listsMissing()) return;
        if (sinceReturn() > RETURN_COUNTS_FOR_MS) return;
        if (wholeListsWait() && store.portalStatus?.() === 'active') return;
        // A provider that answers, a list that fails: each ask downloads
        // whole lists again, and the few above are enough.
        const wait =
            waits.shift() ??
            (store.portalStatus?.() === 'unavailable'
                ? PROVIDER_OUT_ASKED_EVERY_MS
                : undefined);
        if (wait !== undefined) next = setTimeout(() => void ask(), wait);
    };
    const ask = async (): Promise<void> => {
        if (closed) return;
        const mine = Symbol('ask');
        asking = mine;
        next = undefined;
        try {
            await (asksCatalogAgain(store)
                ? store.retryContentInitialization(true)
                : store.recheckPortal());
        } catch {
            // Said by the store itself; the next ask is what matters here.
        }
        if (asking !== mine) return;
        asking = null;
        askLater();
    };
    const returned = () => {
        clearTimeout(next);
        waits = [...CATALOG_ASKED_AGAIN_AFTER_MS];
        void ask();
    };

    // From the 4G to the Wi-Fi, the browser was « online » all along.
    let waited = wholeListsWait();
    const heard = (event: Event) => {
        if ((event as CustomEvent).detail?.order !== 'network') return;
        if (wholeListsWait()) waited = true;
        else if (waited && internetWorks()) {
            waited = false;
            freedAt = performance.now();
            returned();
        }
    };

    window.addEventListener('online', returned);
    window.addEventListener('aurora:app', heard);
    // The load the return cut: nothing was to ask again yet at « online ».
    effect(() => {
        if (listsMissing()) untracked(askLater);
    });
    inject(DestroyRef).onDestroy(() => {
        // What waits, or ends after this, asks nothing more.
        closed = true;
        window.removeEventListener('online', returned);
        window.removeEventListener('aurora:app', heard);
    });
}
