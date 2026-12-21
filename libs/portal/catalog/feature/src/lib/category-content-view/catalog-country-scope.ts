import { computed, type Signal, signal } from '@angular/core';
import { injectDateLocale } from '@iptvnator/services';
import type { PortalCatalogFacade } from '@iptvnator/portal/shared/util';

/** What the grid's cards compare their closing country with (D798). */
export interface CatalogCountryScope {
    /** The facade's account: every title of the screen, as the store holds them. */
    readonly scope: Signal<readonly object[] | null>;
    /** The app's language, the country is written in full in (« (États-Unis) »). */
    readonly language: Signal<string>;
}

/**
 * D798 on the Films and Series cards (Hugo, 21 Nov 2026 at 18:08: « vous
 * terminez à 100% l'accueil, film, série et direct »): the facade's account
 * and the app's language, handed to the grid. The language is read only
 * where there is an account to compare with (Xtream's Films and Series);
 * elsewhere the names stay as the provider wrote them. Call it in the
 * page's injection context.
 */
export function createCatalogCountryScope(
    catalog: Pick<PortalCatalogFacade, 'countryScope'>
): CatalogCountryScope {
    return {
        scope: computed(() => catalog.countryScope?.() ?? null),
        language: catalog.countryScope
            ? injectDateLocale()
            : signal('en').asReadonly(),
    };
}
