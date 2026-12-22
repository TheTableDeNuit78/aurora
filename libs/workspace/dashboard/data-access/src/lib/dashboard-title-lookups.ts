import { computed, inject, type Signal } from '@angular/core';
import {
    AccountCategoryNamesService,
    AccountTitleCountriesService,
    categoryNamesListing,
    titleCountriesListing,
} from '@iptvnator/portal/shared/util';
import { contentLanguageRevision, injectDateLocale } from '@iptvnator/services';
import {
    titleDisplay,
    type TitleCountries,
} from '@iptvnator/shared/interfaces';

/**
 * What the home page — and the Search's « À reprendre », which writes the
 * same titles (R3-noms-reprendre, 30 Nov 2026) — reads of a film's or a
 * series' account to write its name. Here, beside the data service, because
 * the Search may not import the home page's lazily loaded feature library;
 * `dashboard-rail-countries.ts` of the feature re-exports them, its tests stay
 * there.
 */

/** What the home page knows of an account: enough to tell an Xtream one. */
interface DashboardAccount {
    readonly _id: string;
    readonly serverUrl?: string;
    readonly updateDate?: number | string;
    readonly importDate?: number | string;
}

/**
 * D798 on the home page's cards (Hugo, 21 Nov 2026 at 18:08: « vous terminez
 * à 100% l'accueil, film, série et direct ») — « YAGA (2026) (CA) » in
 * Continue watching: an Xtream film or series is written as its card on
 * Films or Series writes it, its closing country kept only where it tells two
 * titles of its account apart, then in full in the app's language (the old
 * Aurora's `titreSansPays` with its account's `paysQuiDistinguent`, on every
 * poster of its home page). The account's lists are read again after a
 * refresh (`updateDate`), and once the database worker applied a change of
 * the French-only option (`contentLanguageRevision`, never when the setting
 * flips: read earlier, the keys would come under the old value and stay).
 * A channel, a Stalker or a playlist title: null, as written.
 *
 * `askWhen` (3R-DEMARRAGE-PAYS-APRES-ACCUEIL-F1): the worker is asked only
 * once it says yes — the home page's own rows first (`dashboardReady`), since
 * the database runs one query at a time and the account's first slice of
 * countries (25-52 ms) went ahead of the favorites and the newest titles the
 * showcase waits for. Until then, what is already read stays, and an unread
 * account's countries leave, as before its answer. Read as a signal: the
 * caller's `computed` asks as soon as it turns true. Without it (the Search's
 * « À reprendre », Films' showcase), asked at once, as before.
 */
export function injectDashboardTitleCountries(
    source: {
        readonly playlists: Signal<readonly DashboardAccount[]>;
    },
    askWhen?: () => boolean
): (
    account: string | undefined,
    type: string | undefined
) => TitleCountries | null {
    const countries = inject(AccountTitleCountriesService);
    const language = injectDateLocale();
    const listings = computed(() => {
        const revision = contentLanguageRevision();
        const listings = new Map<string, string>();
        for (const account of source.playlists()) {
            if (account.serverUrl) {
                listings.set(
                    account._id,
                    titleCountriesListing(account, revision)
                );
            }
        }
        return listings;
    });
    return (account, type) => {
        if (!account || (type !== 'movie' && type !== 'series')) return null;
        const listing = listings().get(account);
        if (listing === undefined) return null;
        const apart = countries.apart(
            account,
            listing,
            type,
            askWhen?.() ?? true
        );
        return apart ? { apart, language: language() } : null;
    };
}

/** A home page title, as its card knows it. */
interface DashboardCategoryTitle {
    readonly title: string;
    readonly playlist_id?: string;
    readonly type?: string;
    readonly category_id?: string | number | null;
}

/**
 * D1202 on the home page's cards (Hugo, 21 Nov 2026 at 21:21:
 * « meme les defauts rencontre sont aussi corriger ? ») — « Le Samouraï » in
 * « FR - Policier »: an Xtream film or series whose name tells no language
 * gives the name of its category, which then frames its language, as the old
 * Aurora's cards did (`MediaCard.tsx:72-80`). Read only for such a title — the
 * old card asked its account's categories « alors seulement » —, and again
 * after a refresh of its account (`updateDate`). Null otherwise: a title that
 * tells its own language, a channel, a Stalker or a playlist title, or a
 * category not read yet. The showcase frames only the language its name
 * tells, as the old one did (`BandeauVitrine.tsx:768-771`).
 */
export function injectDashboardCategoryNames(source: {
    readonly playlists: Signal<readonly DashboardAccount[]>;
}): (title: DashboardCategoryTitle) => string | null {
    const categories = inject(AccountCategoryNamesService);
    const listings = computed(() => {
        const listings = new Map<string, string>();
        for (const account of source.playlists()) {
            if (account.serverUrl) {
                listings.set(account._id, categoryNamesListing(account));
            }
        }
        return listings;
    });
    return ({ title, playlist_id, type, category_id }) => {
        if (!playlist_id || (type !== 'movie' && type !== 'series')) {
            return null;
        }
        if (category_id === null || category_id === undefined) return null;
        const category = String(category_id);
        if (!category) return null;
        const listing = listings().get(playlist_id);
        if (listing === undefined) return null;
        if (titleDisplay(title).language) return null;
        return (
            categories.names(playlist_id, listing, type)?.get(category) ?? null
        );
    };
}
