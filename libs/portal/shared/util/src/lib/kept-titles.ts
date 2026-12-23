import { signal } from '@angular/core';

/** What a phone lends where the PC has its database (4.35). */
export interface KeptTitles {
    /** False on a page that keeps neither its PC's lists nor a provider's. */
    readonly available: () => boolean;
    /** What the lists are shown under (the French-only box). */
    readonly shownUnder: () => string;
    /** The titles a closing country tells apart; `null`: no list kept yet. */
    readonly countries: (
        account: string
    ) => Promise<{ movie: string[]; series: string[] } | null>;
    /** The categories, under the id the phone's titles carry; `null`: none yet. */
    readonly categories: (
        account: string,
        kind: 'movie' | 'series'
    ) => Promise<readonly { id: string; name: string }[] | null>;
}

const lent = signal<KeptTitles | null>(null);
/** How many times the films or series this phone keeps changed. */
const revision = signal(0);

/** Lent by the phone's page (`hosted-tmdb.ts`), null once it leaves. */
export function setKeptTitles(titles: KeptTitles | null): void {
    lent.set(titles);
}

/** Films or series were kept or removed: what was read of them is old. */
export function noteKeptTitlesChanged(): void {
    revision.update((value) => value + 1);
}

/**
 * The lists this phone keeps, and `listing` with what they are shown under: a
 * new value reads them again. Null on a page that keeps none.
 */
export function keptTitles(
    listing: string
): { readonly titles: KeptTitles; readonly listing: string } | null {
    const titles = lent();
    if (!titles?.available()) return null;
    return {
        titles,
        listing: `${listing}|${titles.shownUnder()}|${revision()}`,
    };
}
