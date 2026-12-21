import { InjectionToken, Type } from '@angular/core';

/** Loads the component the account's search page shows before anything is typed. */
export type AccountSearchInitialLoader = () => Promise<Type<unknown>>;

/**
 * C218 a (Hugo, 29 Nov 2026 at 23:20: « choix 218. A »): « Avant même de
 * taper » (Idée 3, validated on 17 Nov 2026 at 13:22) shows on the account's
 * search page — the one the bar's loupe opens — while nothing is typed, as it
 * did on the global Search, which R3 takes away (C215 a). The page lives in a
 * portal library and the component in the app, which reads the Accueil (Nx
 * boundaries), hence a token. The app gives a loader, so the component stays
 * out of the first bundle. With none (null), the page keeps its generic message.
 */
export const ACCOUNT_SEARCH_INITIAL =
    new InjectionToken<AccountSearchInitialLoader | null>(
        'ACCOUNT_SEARCH_INITIAL',
        { factory: () => null }
    );
