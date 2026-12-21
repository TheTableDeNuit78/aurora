import type { Provider } from '@angular/core';
import { provideMockStore } from '@ngrx/store/testing';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { AccountTitleCountriesService } from '@iptvnator/portal/shared/util';

/**
 * For a spec that mounts a fiche (a film, a series) but is not about D798's
 * closing country: no account listed, no index read — the sheet compares its
 * title with the store's lists alone, as it did before it could read the home
 * page's keys (`injectXtreamSheetCountries`).
 */
export function provideSheetCountriesNotRead(): Provider[] {
    return [
        provideMockStore({
            selectors: [{ selector: selectAllPlaylistsMeta, value: [] }],
        }),
        {
            provide: AccountTitleCountriesService,
            useValue: { apart: () => null } satisfies Pick<
                AccountTitleCountriesService,
                'apart'
            >,
        },
    ];
}
