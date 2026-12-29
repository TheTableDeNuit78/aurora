import { computed, inject, InjectionToken, Signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { queryParamSignal } from './navigation/portal-route.utils';

/**
 * The old Aurora's « Rechercher dans cette liste… » (`films.md` § 2.2): a
 * field in Films' and Series' toolbar that filters the page's list, while the
 * bar's search looks through the whole account (C61 1 B, Hugo, 18 Nov 2026 at
 * 12:55 and 14:12).
 *
 * The workspace shell provides it: the list search it used to run from the
 * bar — the same pause, the same `q` in the address, kept across categories
 * and back from a title. The catalogue page cannot import the shell (Nx
 * boundaries), hence a token; outside the shell there is none (null), and the
 * page shows no field.
 */
export interface CatalogListSearch {
    /** What the list is filtered by, as typed. */
    readonly query: Signal<string>;
    /** A keystroke in the field: `query` has it at once, `q` after a pause. */
    input(value: string): void;
    /**
     * A title is about to open over the list, in the same address, so no
     * navigation tells the shell: what was typed goes into the list's entry
     * now, for the way back.
     */
    keep?(): void;
    /**
     * The pages without an account of their own — Downloads, Favourites,
     * History, Accounts (C200 b, Hugo, 29 Nov 2026 at 18:05: « Q2, oui »):
     * true while the bar looks through the active account, so the page shows
     * its own field; false while the bar filters the page itself (no Xtream
     * account active), so the page never shows a second field for the same
     * `q` (defect #20). Films, Series and Direct do not read it.
     */
    readonly pageField?: Signal<boolean>;
}

export const CATALOG_LIST_SEARCH = new InjectionToken<CatalogListSearch | null>(
    'CATALOG_LIST_SEARCH',
    {
        factory: () => null,
    }
);

/**
 * The term a page filters its own rows by: each letter as it is typed, or
 * `q` where no shell runs the search. A page that read `q` followed 0.3 s
 * after the last letter (5-FAVORIS-HISTORIQUE-CHAQUE-LETTRE-F6).
 *
 * Must run in an injection context.
 */
export function injectListSearchTerm(route: ActivatedRoute): Signal<string> {
    const search = inject(CATALOG_LIST_SEARCH);
    return search
        ? computed(() => search.query().trim())
        : queryParamSignal(route, 'q', (value) => (value ?? '').trim());
}
