import { computed, inject, Injectable } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    AccountCategoryNamesService,
    categoryNamesListing,
} from '@iptvnator/portal/shared/util';

/**
 * D1202 on the cards of the global search and the favourites (seen by the 5
 * on 22 Nov 2026 at 01:40, « Dune »: « Dans l'ombre des dunes (2022) », of
 * « VOD - RÉCEMMENT AJOUTER [FR] », framed « FR » on Films and nothing in the
 * search). The name of a title's category, by its account and row id, as the
 * home page reads it (`injectDashboardCategoryNames`): only an Xtream account
 * has categories to read, and they are read again after its refresh
 * (`updateDate`). Without a store (a card shown alone), nothing.
 */
@Injectable({ providedIn: 'root' })
export class ContentCardCategoryNames {
    private readonly categories = inject(AccountCategoryNamesService);
    private readonly accounts = inject(Store, { optional: true })?.selectSignal(
        selectAllPlaylistsMeta
    );
    private readonly listings = computed(() => {
        const listings = new Map<string, string>();
        for (const account of this.accounts?.() ?? []) {
            if (account.serverUrl) {
                listings.set(account._id, categoryNamesListing(account));
            }
        }
        return listings;
    });

    /** Null: no account, no category, not an Xtream one, or not read yet. */
    name(
        account: string | null | undefined,
        kind: 'movie' | 'series',
        category: string | number | null | undefined
    ): string | null {
        if (!account || category === null || category === undefined) {
            return null;
        }
        const id = String(category);
        if (!id) return null;
        const listing = this.listings().get(account);
        if (listing === undefined) return null;
        return this.categories.names(account, listing, kind)?.get(id) ?? null;
    }
}
