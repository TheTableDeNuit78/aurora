import { computed, effect, signal, type Signal } from '@angular/core';
import type { SearchFilters } from '@iptvnator/portal/xtream/data-access';

/** Past this, a search still running shows the page's spinner. */
export const SEARCH_HOLD_MS = 400;

/**
 * 5-RECHERCHE-TELE-ET-PERSONNE-TARD-F3: the typing pauses this long, from
 * its last letter, before TMDB is asked for a person and the guide on the PC
 * for a programme (300 before). Never at each letter: a face would change
 * under the typing, and the next letter's titles wait for the guide — the
 * database answers one request at a time, 8 to 14 ms for most names, 104 for
 * « the ».
 */
export const SEARCH_PAUSE_MS = 150;

/**
 * A type unticked leaves the held answer at the click; the database is asked
 * again for the places it frees. Every row when none would stay: never
 * « Aucun résultat » before the answer says so.
 */
export function withoutUntickedTypes<T extends { readonly type: string }>(
    rows: T[],
    filters: SearchFilters
): T[] {
    const kept = rows.filter(
        (row) => filters[row.type as keyof SearchFilters] !== false
    );
    return kept.length && kept.length < rows.length ? kept : rows;
}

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
 * term it was found for, or the page's start while the term was too short or
 * its two letters found nothing (idea 117) — until the next one lands. A
 * search that lasts says so: past `SEARCH_HOLD_MS`, the spinner.
 *
 * Nothing answered yet, a failed search, or an empty catalog still loading
 * (`waitsForCatalog`): nothing to hold, the spinner at once.
 *
 * 5-RECHERCHE-TITRES-PARTIS-SUITE-LENTE-F1: the titles of this very question
 * are there and it only runs again (`completes`: the lists are read, or Back
 * from a sheet): they stay however long it takes, never a spinner for them.
 *
 * `lettersRestart` (5-TEL-TAPER-RECHERCHE-ATTENTE-F5): the lists in memory,
 * where each letter stops the search before it. What lasts is then counted
 * from the last letter; a spinner once shown stays until the answer.
 */
export function injectHeldAnswer(
    store: SearchAnswerStore,
    waitsForCatalog: () => boolean,
    completes: () => boolean,
    lettersRestart: boolean
): HeldAnswer {
    const late = signal(false);
    effect((onCleanup) => {
        if (!store.isSearching() || completes()) {
            late.set(false);
            return;
        }
        if (lettersRestart) store.searchTerm();
        const timer = setTimeout(() => late.set(true), SEARCH_HOLD_MS);
        onCleanup(() => clearTimeout(timer));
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
