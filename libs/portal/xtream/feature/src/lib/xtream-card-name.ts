import { inject, type Signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { normalizeDateLocale } from '@iptvnator/pipes/date-format';
import {
    accountTitlesToldApart,
    titleDisplay,
} from '@iptvnator/shared/interfaces';
import {
    createXtreamCatalogCountryScope,
    type XtreamCountryScopeSource,
} from './xtream-catalog-country-scope';

/**
 * The name a Films or Series card wears (`gridCardLabels`), for what a click
 * on it says: « FR - Cat Cam (2026) » is « Cat Cam (2026) » under its poster,
 * so in its toast and in « Dans quelles listes ? » too. The account's set is
 * the one its cards read already. Called in an injection context; each name
 * is worked out when asked for.
 */
export function injectXtreamCardName(
    contentType: Signal<string | null | undefined>,
    store: XtreamCountryScopeSource
): (title: string) => string {
    const translate = inject(TranslateService);
    const countryScope = createXtreamCatalogCountryScope(contentType, store);
    return (title) => {
        const account = countryScope();
        const countries = account && {
            apart: accountTitlesToldApart(account),
            language: normalizeDateLocale(
                translate.currentLang || translate.defaultLang
            ),
        };
        return titleDisplay(title, countries).cardName || title;
    };
}
