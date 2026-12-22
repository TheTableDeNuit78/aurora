import { computed, effect, signal, type Signal } from '@angular/core';

/** Past this, a search still running shows the page's spinner. */
export const SEARCH_HOLD_MS = 400;

/** What the held answer reads of the store (`withSearch`). */
interface SearchAnswerStore {
    readonly searchTerm: Signal<string>;
    readonly searchResultsTerm: Signal<string | null>;
    readonly isSearching: Signal<boolean>;
}

export interface HeldAnswer {
    /** The last answer stays on screen while the next one is read. */
    readonly holds: Signal<boolean>;
    /** The term the screen answers: while it holds, the last one answered. */
    readonly term: Signal<string>;
}

/**
 * 5-RECHERCHE-FILTRES-F3: each search used to empty the page to a spinner,
 * then draw the new list. At one search a letter, that blinks under the
 * typing. The last answer stays instead — a list, « Aucun résultat » for the
 * term it was found for, or the page's start while the term was too short —
 * until the next one lands. A search that lasts says so: past
 * `SEARCH_HOLD_MS`, the spinner.
 *
 * Nothing answered yet, a failed search, or an empty catalog still loading
 * (`waitsForCatalog`): nothing to hold, the spinner at once.
 */
export function injectHeldAnswer(
    store: SearchAnswerStore,
    waitsForCatalog: () => boolean
): HeldAnswer {
    const late = signal(false);
    effect((onCleanup) => {
        if (!store.isSearching()) return;
        const timer = setTimeout(() => late.set(true), SEARCH_HOLD_MS);
        onCleanup(() => {
            clearTimeout(timer);
            late.set(false);
        });
    });

    const holds = computed(
        () =>
            store.isSearching() &&
            store.searchResultsTerm() !== null &&
            !late() &&
            !waitsForCatalog()
    );
    return {
        holds,
        term: computed(() =>
            holds() ? (store.searchResultsTerm() ?? '') : store.searchTerm()
        ),
    };
}
