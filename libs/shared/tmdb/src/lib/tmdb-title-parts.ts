import { withoutDirectionMarks } from '@iptvnator/shared/interfaces';

/**
 * 3B-P1P2-RECHERCHE (the 5th window, measured on Hugo's base on 3 Dec 2026 at
 * 11:36): a film the provider splits in two carries a part mark after its
 * release year — « FR - L'Odyssée du loup (2019) p1 », « … p2 », « FR - Nos
 * meilleures années (2003) P2 ». 8 cards sent it to TMDB and found nothing; 6
 * of them are found once it is left out.
 *
 * The mark is a « P » or « p » and one or two digits, at the very end of the
 * name, right after a bracketed release year — nothing else: a title that is
 * « P2 » (« FR - P2 (2007) »), ends with one without a year before it
 * (« FR - Area P1 », « Mission P12 ») or has three digits (« (2019) P123 »)
 * keeps its letters. The year's form is `releaseTagYear`'s bracketed one.
 *
 * One definition for both sides, so they never disagree: the search leaves the
 * mark out (`searchableProviderTitle`), and the name a card wears keeps it
 * (`resolveCardTitle`, `resolveCardTitleById`) — the two parts of a film never
 * wear the same name.
 */
const PART_MARK = /([([{]\s*(?:19|20)\d{2}\s*[)\]}])\s*[Pp](\d{1,2})\s*$/;

/** The provider's name without its part mark, and the mark in capitals. */
export interface ProviderTitlePart {
    /** The name without the mark (and its invisible marks), or the name as given. */
    readonly bare: string;
    /** « P1 » for « … (2019) p1 »; null when the name has none. */
    readonly part: string | null;
}

/** Reads the part mark the way the search drops it (`withoutPartMark`). */
export function providerTitlePart(providerTitle: string): ProviderTitlePart {
    const name = withoutDirectionMarks(providerTitle);
    const found = PART_MARK.exec(name);
    return found
        ? { bare: name.slice(0, found.index) + found[1], part: `P${found[2]}` }
        : { bare: providerTitle, part: null };
}

/**
 * The text without its part mark, for the search only. Given the name without
 * its invisible direction marks, as `providerTitlePart` reads it.
 */
export function withoutPartMark(text: string): string {
    return text.replace(PART_MARK, '$1');
}
