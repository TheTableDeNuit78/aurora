import { Injectable, signal } from '@angular/core';
import { keptTitles } from './kept-titles';

/** The titles whose categories are read: films, or series. */
export type CategoryNamesKind = 'movie' | 'series';

/** The database's name for each kind's categories. */
const CATEGORY_TYPE: Readonly<Record<CategoryNamesKind, 'movies' | 'series'>> =
    {
        movie: 'movies',
        series: 'series',
    };

/** Nothing read yet: no category names a language. */
const NOT_READ: ReadonlyMap<string, string> = new Map();

interface ReadNames {
    /** What the account's categories were read from (`names`'s `listing`). */
    readonly listing: string;
    readonly names: ReadonlyMap<string, string>;
}

/**
 * What an account's categories were read from: its last refresh, else its
 * import. The French-only option hides none of them from this read
 * (`dbGetAllCategories`), so it is not part of it.
 */
export function categoryNamesListing(account: {
    readonly updateDate?: number | string;
    readonly importDate?: number | string;
}): string {
    return String(account.updateDate ?? account.importDate ?? '');
}

/**
 * D1202 on the screens that show an account's films or series without holding
 * its categories — the home page's cards and showcase (Hugo, 21 Nov 2026 at
 * 21:21: « meme les defauts rencontre sont aussi corriger ? »): the name of
 * each category, by its row id (what a title's `category_id` holds), so a
 * title whose name tells no language wears the one its category names.
 *
 * Adapted from the old Aurora's `categories-connues.ts`: an account's
 * categories read once per kind, read again when its lists change, an older
 * answer never replacing a newer one; nothing named until then, and while an
 * account is read again its last names stay on screen. Every category is read,
 * a hidden one too (`dbGetAllCategories`): a film saved from a category hidden
 * since still tells its language.
 */
@Injectable({ providedIn: 'root' })
export class AccountCategoryNamesService {
    private readonly read = signal<ReadonlyMap<string, ReadNames>>(new Map());
    /** The last listing asked per account and kind. */
    private readonly asked = new Map<string, string>();

    /**
     * The names of `account`'s film or series categories, by row id.
     * `listing` names what its lists were read from (a refresh's date): a new
     * value reads them again. Null where there is nothing to read (neither
     * the PC's database nor lists a phone keeps, 4.35).
     */
    names(
        account: string,
        listing: string,
        kind: CategoryNamesKind
    ): ReadonlyMap<string, string> | null {
        const bridge = window.electron?.dbGetAllCategories;
        const phone = !bridge ? keptTitles(listing) : null;
        const readCategories = bridge
            ? () => bridge(account, CATEGORY_TYPE[kind])
            : phone && (() => phone.titles.categories(account, kind));
        if (!readCategories) return null;
        const from = phone?.listing ?? listing;
        const key = `${account}\u0000${kind}`;
        const known = this.read().get(key);
        if (known?.listing !== from && this.asked.get(key) !== from) {
            this.ask(key, from, readCategories);
        }
        return known?.names ?? NOT_READ;
    }

    private ask(
        key: string,
        listing: string,
        readCategories: () => Promise<
            | readonly { readonly id: number | string; readonly name: string }[]
            | null
        >
    ): void {
        this.asked.set(key, listing);
        readCategories().then(
            (rows) => {
                if (this.asked.get(key) !== listing) return;
                // Nothing kept yet: the next screen asks again.
                if (rows === null) {
                    this.asked.delete(key);
                    return;
                }
                const names = new Map<string, string>();
                for (const row of rows ?? []) {
                    if (row?.name) names.set(String(row.id), row.name);
                }
                const next = new Map(this.read());
                next.set(key, { listing, names });
                this.read.set(next);
            },
            // Unread, no category names a language; asked again only when
            // the account's lists change.
            () => undefined
        );
    }
}
