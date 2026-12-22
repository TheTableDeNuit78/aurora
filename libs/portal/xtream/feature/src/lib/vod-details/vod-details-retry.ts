import { signal, type Signal } from '@angular/core';

/** What a retry asks: `quiet`, the sheet's own retry — no toast at its failure. */
export interface DetailRetryAsk {
    readonly quiet?: boolean;
}

/** What « Réessayer » asks of the store: the film's detail, once more. */
export interface VodDetailRetryStore {
    fetchVodDetailsWithMetadata(params: {
        vodId: string;
        categoryId: number;
        refresh?: boolean;
        quiet?: boolean;
    }): Promise<void>;
}

/** What « Réessayer » asks of the store: the series' detail, once more. */
export interface SerialDetailRetryStore {
    fetchSerialDetailsWithMetadata(params: {
        serialId: string;
        categoryId: number;
        refresh?: boolean;
        quiet?: boolean;
    }): Promise<void>;
}

export interface VodDetailRetry {
    /** True while the provider is asked: the button is greyed. */
    readonly pending: Signal<boolean>;
    /**
     * Asks again. Pressed, the failure tells as any request's; the sheet's
     * own retry (`quiet`, 3R-FICHE-HORS-LIGNE-F5) leaves it to its line.
     */
    retry(ask?: DetailRetryAsk): Promise<void>;
}

/**
 * « Réessayer » of a sheet: `ask` once more, one request at a time — a
 * second press while it asks does nothing, and `pending` greys the button.
 */
export function createDetailRetry(
    ask: (options: DetailRetryAsk) => Promise<void>
): VodDetailRetry {
    const pending = signal(false);
    return {
        pending: pending.asReadonly(),
        async retry(options: DetailRetryAsk = {}): Promise<void> {
            if (pending()) return;
            pending.set(true);
            try {
                await ask(options);
            } finally {
                pending.set(false);
            }
        },
    };
}

/** `quiet` passed on only when asked: a press asks as it always did. */
const quietly = ({ quiet }: DetailRetryAsk) => (quiet ? { quiet } : {});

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
    return createDetailRetry((options) =>
        deps.store.fetchVodDetailsWithMetadata({
            vodId: String(deps.vodId()),
            categoryId: deps.categoryId(),
            refresh: true,
            ...quietly(options),
        })
    );
}

/**
 * 3R-FICHE-HORS-LIGNE-F5 (C487 C): « Réessayer » of a series sheet that did
 * not come — offline, the PC or the provider silent —, the same as a film's.
 */
export function createSerialDetailRetry(deps: {
    readonly store: SerialDetailRetryStore;
    readonly serialId: () => string;
    readonly categoryId: () => number;
}): VodDetailRetry {
    return createDetailRetry((options) =>
        deps.store.fetchSerialDetailsWithMetadata({
            serialId: deps.serialId(),
            categoryId: deps.categoryId(),
            refresh: true,
            ...quietly(options),
        })
    );
}
