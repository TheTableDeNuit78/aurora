import { computed, inject, type Signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import {
    AccountTitleCountriesService,
    sheetHeading,
    titleCountriesListing,
    type SheetHeading,
} from '@iptvnator/portal/shared/util';
import { contentLanguageRevision, injectDateLocale } from '@iptvnator/services';
import type { TitleCountries } from '@iptvnator/shared/interfaces';
import type { OfflineDetailItem } from './download-offline-detail.presentation';

/**
 * A downloaded title named as its own sheet names it (`sheetHeading`): « FR -
 * L'Homme à la Hotte (2026) » reads « L'Homme à la Hotte », its language and
 * its year in their chips, the closing country only where it tells two titles
 * of the account apart.
 */
export function injectOfflineHeading(
    metadata: Signal<
        { readonly title?: string; readonly year?: number } | undefined
    >,
    item: Signal<OfflineDetailItem | undefined>,
    kind: Signal<'movie' | 'series' | undefined>
): Signal<SheetHeading> {
    const index = inject(AccountTitleCountriesService);
    const accounts = inject(Store).selectSignal(selectAllPlaylistsMeta);
    const language = injectDateLocale();
    const countries = computed<TitleCountries | null>(() => {
        const id = item()?.playlistId;
        const type = kind();
        const account = accounts().find(({ _id }) => _id === id);
        if (!id || !type || !account) return null;
        const apart = index.apart(
            id,
            titleCountriesListing(account, contentLanguageRevision()),
            type
        );
        return apart && { apart, language: language() };
    });
    return computed(() => {
        const year = metadata()?.year;
        return sheetHeading(
            metadata()?.title?.trim() || item()?.title || '',
            year ? String(year) : null,
            countries()
        );
    });
}
