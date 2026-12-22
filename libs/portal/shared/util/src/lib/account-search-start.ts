import {
    computed,
    DestroyRef,
    effect,
    inject,
    signal,
    type Signal,
    type Type,
    untracked,
} from '@angular/core';
import { ACCOUNT_SEARCH_INITIAL } from './account-search-initial.token';
import type { Logger } from './logger';
import { RecentSearchesService } from './recent-searches.service';

/** What an account's search page shows while nothing is typed. */
export interface AccountSearchStart {
    /** The app's component, once loaded. */
    readonly component: Signal<Type<unknown> | null>;
    /**
     * The layout gives its « nothing searched » place to the page's own,
     * from the first frame: no generic message flashes while it loads. False
     * when the app lends none, or when it could not load: the generic message
     * comes back.
     */
    readonly owned: Signal<boolean>;
    /** Its click on a last search types it in the bar's loupe. */
    readonly inputs: { typesInBar: boolean };
}

/**
 * C218 a (Hugo, 29 Nov 2026 at 23:20: « choix 218. A »): the account's
 * search — the loupe's page — shows « Avant même de taper » (Idée 3) while
 * nothing is typed: the app lends it (`ACCOUNT_SEARCH_INITIAL`), loaded with
 * the page. Its last searches are kept here too — the applied term (`q`,
 * after the shell's pause) once it stays two seconds, or at once when the
 * page closes. Written once for an Xtream account's search and a Stalker
 * portal's.
 */
export function injectAccountSearchStart(
    appliedTerm: () => string,
    logger: Logger
): AccountSearchStart {
    const load = inject(ACCOUNT_SEARCH_INITIAL);
    const component = signal<Type<unknown> | null>(null);
    const failed = signal(false);

    if (load) {
        const destroyRef = inject(DestroyRef);
        let destroyed = false;
        destroyRef.onDestroy(() => (destroyed = true));
        load().then(
            (loaded) => {
                if (!destroyed) component.set(loaded);
            },
            (error: unknown) => {
                logger.error('Failed to load the account search start', error);
                if (!destroyed) failed.set(true);
            }
        );
        const recent = inject(RecentSearchesService);
        effect(() => {
            const term = appliedTerm();
            untracked(() => recent.settle(term));
        });
        destroyRef.onDestroy(() => recent.flush());
    }

    return {
        component: component.asReadonly(),
        owned: computed(() => load !== null && !failed()),
        inputs: { typesInBar: true },
    };
}
