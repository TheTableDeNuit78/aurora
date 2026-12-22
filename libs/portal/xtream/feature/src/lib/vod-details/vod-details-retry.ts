import { signal, type Signal } from '@angular/core';

/** What « Réessayer » asks of the store: the film's detail, once more. */
export interface VodDetailRetryStore {
    fetchVodDetailsWithMetadata(params: {
        vodId: string;
        categoryId: number;
        refresh?: boolean;
    }): Promise<void>;
}

export interface VodDetailRetry {
    /** True while the provider is asked: the button is greyed. */
    readonly pending: Signal<boolean>;
    retry(): Promise<void>;
}

/**
 * C139 a (Hugo, 25 Nov 2026 at 15:52: « c139 a »): « Réessayer » at the end
 * of the line of a film whose provider sent no detail — the old
 * `DetailNonRecu` (common.tsx:40-63, MovieDetailPage.tsx:490-497), whose
 * button reloaded the detail. Here it asks the provider again past the
 * answer kept for the session, the sheet left as it is; a detail that comes
 * fills the sheet in place, the same nothing keeps the line. One request at
 * a time: a second press while it asks does nothing.
 */
export function createVodDetailRetry(deps: {
    readonly store: VodDetailRetryStore;
    readonly vodId: () => number;
    readonly categoryId: () => number;
}): VodDetailRetry {
    const pending = signal(false);
    return {
        pending: pending.asReadonly(),
        async retry(): Promise<void> {
            if (pending()) return;
            pending.set(true);
            try {
                await deps.store.fetchVodDetailsWithMetadata({
                    vodId: String(deps.vodId()),
                    categoryId: deps.categoryId(),
                    refresh: true,
                });
            } finally {
                pending.set(false);
            }
        },
    };
}
