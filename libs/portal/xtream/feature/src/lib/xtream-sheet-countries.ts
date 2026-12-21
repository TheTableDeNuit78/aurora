import { computed, inject, signal, type Signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    AccountTitleCountriesService,
    titleCountriesListing,
} from '@iptvnator/portal/shared/util';
import { contentLanguageRevision, injectDateLocale } from '@iptvnator/services';
import {
    accountTitlesToldApart,
    type TitleCountries,
} from '@iptvnator/shared/interfaces';
import {
    createXtreamCatalogCountryScope,
    type XtreamCountryScopeSource,
} from './xtream-catalog-country-scope';

/**
 * D798 on a movie's or a series' sheet: the account its title is compared
 * with, and the app's language the country is written in. Opened from Films
 * or Series, the store holds the account's films or series: the same set as
 * its card there (`accountTitlesToldApart`). Opened from the home page before
 * them, it holds none: the keys the home page's cards read for the account
 * (`AccountTitleCountriesService`, under the same listing), so the sheet
 * writes its title as the card it came from. Until something is read, every
 * closing country goes, as in the old app, never compared with another
 * account's titles.
 */
export function injectXtreamSheetCountries(
    type: 'vod' | 'series',
    store: XtreamCountryScopeSource
): Signal<TitleCountries | null> {
    const inMemory = createXtreamCatalogCountryScope(signal(type), store);
    const index = inject(AccountTitleCountriesService);
    const accounts = inject(Store).selectSignal(selectAllPlaylistsMeta);
    const language = injectDateLocale();
    const kind = type === 'vod' ? 'movie' : 'series';
    // Only asked while the store holds none of the account's titles.
    const readKeys = computed(() => {
        const id = store.currentPlaylist()?.id;
        const account = id && accounts().find(({ _id }) => _id === id);
        if (!id || !account) return null;
        const listing = titleCountriesListing(
            account,
            contentLanguageRevision()
        );
        return index.apart(id, listing, kind);
    });
    return computed(() => {
        const titles = inMemory();
        if (!titles) return null;
        const apart =
            (titles.length === 0 ? readKeys() : null) ??
            accountTitlesToldApart(titles);
        return { apart, language: language() };
    });
}
