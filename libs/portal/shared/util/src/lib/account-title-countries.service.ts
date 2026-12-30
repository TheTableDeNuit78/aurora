import { Injectable, signal } from '@angular/core';
import { keptTitles, type KeptTitles } from './kept-titles';

type TitleKind = 'movie' | 'series';
type AccountKeys = Readonly<Record<TitleKind, ReadonlySet<string>>>;

/** Nothing read yet: every closing country goes, as in the old app. */
const NOT_READ: AccountKeys = Object.freeze({
    movie: new Set<string>(),
    series: new Set<string>(),
});

interface ReadKeys {
    /** What the account's lists were read from (`apart`'s `listing`). */
    readonly listing: string;
    readonly keys: AccountKeys;
}

/**
 * What an account's lists were read from, as `apart`'s `listing`: its last
 * refresh (else its import) and the revision of the French-only option the
 * database worker applied (`contentLanguageRevision`). One listing for every
 * screen, so a sheet opened from the home page reuses what its card read.
 */
export function titleCountriesListing(
    account: {
        readonly updateDate?: number | string;
        readonly importDate?: number | string;
    },
    languageRevision: number
): string {
    return `${account.updateDate ?? account.importDate ?? ''}|${languageRevision}`;
}

/**
 * D798 on the screens that show an account's films or series without holding
 * its lists — the home page's cards (Hugo, 21 Nov 2026 at 18:08: « vous
 * terminez à 100% l'accueil, film, série et direct »): the keys of the titles
 * whose closing country tells two of them apart (`titlesToldApartByCountry`),
 * read by the database worker from the lists the Films and Series grids show
 * (`dbTitlesToldApartByCountry`).
 *
 * Adapted from the old Aurora's `pays-qui-distinguent.ts`: read once per
 * account, read again when its lists change, an older answer never replacing
 * a newer one, and — « Tant que la liste n'est pas lue, le pays part » — an
 * empty set until then, so a closing country leaves rather than shows where
 * it tells nothing apart (on Hugo's catalog, 72 series of 4 854 took theirs
 * back, instead of 4 782 losing it before his eyes). While an account is read
 * again, its last keys stay on screen.
 */
@Injectable({ providedIn: 'root' })
export class AccountTitleCountriesService {
    private readonly read = signal<ReadonlyMap<string, ReadKeys>>(new Map());
    /** The last listing asked per account. */
    private readonly asked = new Map<string, string>();

    /**
     * The keys of `account`'s films or series a closing country tells apart.
     * `listing` names what its lists were read from (a refresh's date, the
     * language filter): a new value reads them again. Null where there is no
     * index to read (neither the PC's database nor lists a phone keeps): the
     * name then stays as written.
     */
    apart(
        account: string,
        listing: string,
        type: TitleKind
    ): ReadonlySet<string> | null {
        const bridge = window.electron?.dbTitlesToldApartByCountry;
        const phone = bridge ? null : keptTitles(listing);
        const reader = bridge ?? phone?.titles.countries;
        if (!reader) return null;
        const from = phone?.listing ?? listing;
        const known = this.read().get(account);
        if (known?.listing !== from && this.asked.get(account) !== from) {
            this.ask(account, from, reader);
        }
        return (known?.keys ?? NOT_READ)[type];
    }

    private ask(
        account: string,
        listing: string,
        reader: KeptTitles['countries']
    ): void {
        this.asked.set(account, listing);
        reader(account).then(
            (keys) => {
                if (this.asked.get(account) !== listing) return;
                // Nothing kept yet: the next screen asks again.
                if (keys === null) {
                    this.asked.delete(account);
                    return;
                }
                const next = new Map(this.read());
                next.set(account, {
                    listing,
                    keys: {
                        movie: new Set(keys?.movie ?? []),
                        series: new Set(keys?.series ?? []),
                    },
                });
                this.read.set(next);
            },
            // Unread, the closing countries keep leaving; asked again only
            // when the account's lists change.
            () => undefined
        );
    }
}
