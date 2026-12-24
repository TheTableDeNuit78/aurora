import { InjectionToken } from '@angular/core';

/** The bar's pages whose list can be read before they open. */
export type BarPageAhead = 'favorites' | 'recent' | 'catalog';

/**
 * Asked by the bar when the pointer or the keyboard reaches a page's tab,
 * before the click: the page then opens on its list
 * (5-FAVORIS-HISTORIQUE-DES-LE-SURVOL-F3). The app answers it
 * (`app.routes.ts`): the bar cannot reach the pages' code. Nothing by default.
 */
export const BAR_PAGE_AHEAD = new InjectionToken<(page: BarPageAhead) => void>(
    'BAR_PAGE_AHEAD',
    { providedIn: 'root', factory: () => () => undefined }
);
