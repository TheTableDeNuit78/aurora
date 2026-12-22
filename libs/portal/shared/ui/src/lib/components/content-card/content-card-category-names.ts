import { computed, inject, Injectable } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    AccountCategoryNamesService,
    categoryNamesListing,
} from '@iptvnator/portal/shared/util';
import {
    categoryLanguageShown,
    channelNameWithoutFrames,
    titleDisplay,
} from '@iptvnator/shared/interfaces';

/**
 * A film's or series' name as Films writes it (`gridCardLabels`), as the
 * old search and favourite cards did (`MediaCard.tsx:318`, `TitreMedia
 * avecLangue={false}`): « FR - Dune (2021) » is « Dune (2021) » under a
 * poster framed « FR » (seen by the 5 in global search on 22 Nov 2026 at
 * 00:09). A channel keeps its name, its prefix written Direct's way, but
 * not the provider's frames (idea 7, C104 A: « FR - TF1 FHD ◉ » reads
 * « FR - TF1 FHD », as its tile in Direct). One rule for the cards and for
 * the History's rows.
 */
export function shownCardName(title: string, type: string | undefined): string {
    if (type === 'live') return channelNameWithoutFrames(title);
    if (type !== 'movie' && type !== 'series') return title;
    return titleDisplay(title).cardName || title;
}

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

    /**
     * The language a film's or series' name tells, else the one its category
     * names — the category read only then, as the old card asked « alors
     * seulement » (`MediaCard.tsx:72-80`; Films' `gridCardLabels`, D1202).
     */
    language(
        title: string,
        type: string | undefined,
        account: string | null | undefined,
        category: string | number | null | undefined
    ): string | null {
        if (type !== 'movie' && type !== 'series') return null;
        return (
            titleDisplay(title).language ||
            categoryLanguageShown(this.name(account, type, category))
        );
    }
}
