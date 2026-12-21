import { computed, type Signal } from '@angular/core';
import {
    accountTitlesToldApart,
    type TitleCountries,
} from '@iptvnator/shared/interfaces';

/**
 * D798 on the old Films and Series cards (`notes/ecrans-ancien/films.md`,
 * the old `titreSansPays`): a title's closing country stays only where it
 * tells two of the account's titles apart, in full in the app's language.
 *
 * `scope` is the account as the store holds it (`countryScope`): its set
 * (`accountTitlesToldApart`, once per list, shared with the sheets) is read
 * only when an old card asks for a name, and never on Direct, whose tiles
 * read their channels themselves. An empty list — the account not read yet
 * — tells nothing apart: every country leaves, as the old app did until the
 * list came. Null: no account to compare with, the names stay as written.
 * The language apart: a switch rewrites the names without the set again.
 */
export function createGridCardCountries(
    scope: Signal<readonly object[] | null>,
    language: Signal<string>,
    cards: Signal<boolean>
): Signal<TitleCountries | null> {
    const apart = computed(() => {
        const account = cards() ? scope() : null;
        return account ? accountTitlesToldApart(account) : null;
    });
    return computed(() => {
        const set = apart();
        return set ? { apart: set, language: language() } : null;
    });
}
