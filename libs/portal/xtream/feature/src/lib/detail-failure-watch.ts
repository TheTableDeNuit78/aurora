import {
    computed,
    DestroyRef,
    effect,
    inject,
    linkedSignal,
    signal,
    type Signal,
} from '@angular/core';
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
 * `ask`, at once when the device says the network is back and every
 * {@link DETAIL_RETRY_EVERY_MS}; what it returns ends it.
 */
export function askUntilBack(ask: () => void): () => void {
    window.addEventListener('online', ask);
    const timer = setInterval(ask, DETAIL_RETRY_EVERY_MS);
    return () => {
        window.removeEventListener('online', ask);
        clearInterval(timer);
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
 * device says the network is back (`online`, not always sent — Chromium), and
 * every {@link DETAIL_RETRY_EVERY_MS} while the sheet is open and failing.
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

    effect((onCleanup) => {
        const now = cause();
        if (now === null || now === 'failed') return;
        onCleanup(
            askUntilBack(() => {
                // Quiet: no toast every 15 s — the sheet's line says why.
                if (!retry.pending())
                    void retry.retry({ quiet: true }).catch(() => undefined);
            })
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
