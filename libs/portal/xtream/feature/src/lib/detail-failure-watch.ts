import {
    computed,
    DestroyRef,
    effect,
    inject,
    linkedSignal,
    signal,
    type Signal,
} from '@angular/core';
import { NetworkStatusService } from '@iptvnator/services';
import { internetWorks, lacksInternet } from '@iptvnator/shared/interfaces';
import {
    DETAIL_FAILURE_KEY,
    detailFailureCause,
    type DetailFailureCause,
} from './detail-failure-cause';
import type { VodDetailRetry } from './vod-details/vod-details-retry';

/** A sheet that did not come, offline or unanswered, is asked again this often. */
export const DETAIL_RETRY_EVERY_MS = 15_000;

/**
 * And this long after the network's return, while it still does not come: a
 * device says « back » before anything answers (the router's own Internet, its
 * name server), and the one ask made then left the sheet waiting for the next
 * {@link DETAIL_RETRY_EVERY_MS} (DEFAUT-FICHE-RETOUR-RESEAU-15-S-F1).
 */
export const DETAIL_RETRY_AFTER_RETURN_MS = [1_000, 3_000, 7_000];

/**
 * `ask`, at once when the device says the network is back, again
 * {@link DETAIL_RETRY_AFTER_RETURN_MS} later, and every
 * {@link DETAIL_RETRY_EVERY_MS}; what it returns ends it.
 *
 * Opened just after that return, it asks what is left of those: the ask the
 * return cut fails a moment later, and « online » was already said then.
 */
export function askUntilBack(
    ask: () => void,
    network: Pick<NetworkStatusService, 'sinceReturn'>
): () => void {
    let soon: ReturnType<typeof setTimeout>[] = [];
    const dropSoon = () => {
        for (const timer of soon) clearTimeout(timer);
    };
    const askAfterReturn = () => {
        // Two failures in a row, and the PC refuses the provider on the spot
        // for 30 s: those of a network still settling say nothing of it.
        void window.electron
            ?.resetAllHostConnectivityGuards?.()
            .catch(() => undefined);
        ask();
    };
    const askSoon = (sinceReturn: number) => {
        dropSoon();
        soon = DETAIL_RETRY_AFTER_RETURN_MS.filter(
            (after) => after > sinceReturn
        ).map((after) => setTimeout(askAfterReturn, after - sinceReturn));
    };
    const returned = () => {
        askSoon(0);
        ask();
    };
    askSoon(network.sinceReturn());
    window.addEventListener('online', returned);
    const timer = setInterval(ask, DETAIL_RETRY_EVERY_MS);
    return () => {
        window.removeEventListener('online', returned);
        clearInterval(timer);
        dropSoon();
    };
}

/** What the store keeps of a sheet's failure. */
export interface DetailFailureStore {
    readonly detailsError: Signal<string | null>;
    readonly detailsErrorStatus: Signal<number | null>;
    readonly detailsErrorCode: Signal<string | null>;
}

export interface DetailFailureWatch {
    /** Why the sheet's detail did not come; null while none failed. */
    readonly cause: Signal<DetailFailureCause | null>;
    /** The line's words (a translation key); null while none failed. */
    readonly key: Signal<string | null>;
}

/**
 * 3R-FICHE-HORS-LIGNE-F5 (C487 C; Hugo, 10 Dec 2026 at 16:48: « C »; 20:54:
 * « impossible de charger cette fiche. C'est quand je n'ai pas de
 * connexion »): a sheet whose detail did not come says why — no connection,
 * the PC silent, the provider silent, or it failed — and, but for the last
 * (a 404 does not come back alone), asks again by itself: at once when the
 * device says the network is back (`online`, not always sent — Chromium), soon
 * after ({@link DETAIL_RETRY_AFTER_RETURN_MS}), and every
 * {@link DETAIL_RETRY_EVERY_MS} while the sheet is open and failing.
 *
 * The cause is read when the failure comes, and held while « Réessayer » asks:
 * the line never flickers, it changes with the answer only. Called in an
 * injection context (the sheet's component): its listeners and timer end with
 * the sheet.
 */
export function watchDetailFailure(
    store: DetailFailureStore,
    retry: VodDetailRetry
): DetailFailureWatch {
    const networkStatus = inject(NetworkStatusService);
    // `online`/`offline` (not always sent): the cause is read again.
    const network = signal(0);
    const networkChanged = () => network.update((count) => count + 1);
    window.addEventListener('online', networkChanged);
    window.addEventListener('offline', networkChanged);
    inject(DestroyRef).onDestroy(() => {
        window.removeEventListener('online', networkChanged);
        window.removeEventListener('offline', networkChanged);
    });

    const cause = linkedSignal<
        {
            readonly message: string | null;
            readonly status: number | null;
            readonly code: string | null;
            readonly asking: boolean;
        },
        DetailFailureCause | null
    >({
        source: () => {
            network();
            return {
                message: store.detailsError(),
                status: store.detailsErrorStatus(),
                code: store.detailsErrorCode(),
                asking: retry.pending(),
            };
        },
        computation: (failure, previous) => {
            if (failure.message === null) return null;
            if (failure.asking && previous?.value) return previous.value;
            return detailFailureCause(failure, !lacksInternet());
        },
    });

    // Not the cause itself: « offline » turns to « the PC » or « the provider »
    // at the network's return, and the asks that follow it must go on.
    const mayComeBack = computed(() => {
        const now = cause();
        return now !== null && now !== 'failed';
    });
    effect((onCleanup) => {
        if (!mayComeBack()) return;
        onCleanup(
            askUntilBack(() => {
                // Quiet: no toast every 15 s — the sheet's line says why.
                if (!retry.pending())
                    void retry.retry({ quiet: true }).catch(() => undefined);
            }, networkStatus)
        );
    });

    return {
        cause,
        key: computed(() => {
            const now = cause();
            if (now === null) return null;
            return now === 'provider' && internetWorks()
                ? 'PORTALS.DETAIL.FAILED_PROVIDER_ONLY'
                : DETAIL_FAILURE_KEY[now];
        }),
    };
}
