import {
    cardTitleTranslation,
    categoryLanguageShown,
    providerTitleDisplay,
    sameTitleWords,
    titleReadableBeside,
    type TitleCountries,
} from '@iptvnator/shared/interfaces';

/**
 * A bracketed release tag at the end, or followed only by bracketed tags: the
 * provider's short ones (« Melania Rea (2026) (IT) ») and a country D798
 * writes in full (« (Bosnie-Herzégovine) »). « Dune (2021) », « Dune [2021] ».
 * Greedy name, so the last year tag is the one weighed.
 */
const TRAILING_YEAR_TAG =
    /^(.*)[([{]\s*((?:19|20)\d{2})\s*[)\]}]((?:\s*[([{][^()[\]{}]{1,40}[)\]}])*)\s*$/;

/**
 * The release year a provider's name ends with, its short tags aside
 * (« FR - Watson (2025) (US) » → « 2025 »): the year `titleBesideYear`
 * weighs, so a head drawn from a list row reads its year as the detail's
 * does (C145 d, Hugo, 25 Nov 2026 at 21:00).
 */
export function trailingReleaseYear(
    title: string | null | undefined
): string | undefined {
    return title ? TRAILING_YEAR_TAG.exec(title)?.[2] : undefined;
}

/** The four-digit year of a release date (« 2015-02-20 » → « 2015 »). */
const RELEASE_YEAR = /\b(?:19|20)\d{2}\b/;

/**
 * The title shown on the sheet beside its « (2015) ». The old Aurora's sheet
 * showed the name without its year, then the year (notes/ecrans-ancien/
 * fiche-film.md:400): a provider's trailing release tag goes when it states
 * that same year, so the year is not shown twice; short tags after it (« (IT) »,
 * « [MULTI] ») stay. A year that is part of the name stays (« Blade Runner
 * 2049 », « 2001: A Space Odyssey »), as does a tag that states another year, a
 * tag followed by words, and a title that is nothing but its tags. Shared by
 * the movie and the series sheets.
 */
export function titleBesideYear(
    title: string | null | undefined,
    releaseDate: string | null | undefined
): string | undefined {
    if (!title) return title ?? undefined;
    const year = releaseDate?.match(RELEASE_YEAR)?.[0];
    const tag = title.match(TRAILING_YEAR_TAG);
    if (!year || !tag || tag[2] !== year) return title;
    const name = tag[1].trim();
    return name ? `${name}${tag[3]}`.trim() : title;
}

/** A provider's group at the head of a list name (« FR - », « A+ - »). */
const LIST_GROUP_TAG = /^\s*[\p{Lu}\p{N}]{1,3}\+?\s*[-–|]\s+/u;
/** A bracketed tag anywhere: « (2026) », « [MULTI] », « (IT) ». */
const BRACKETED_TAG = /[([{][^()[\]{}]*[)\]}]/g;

/** A name's words, the list's group and the bracketed tags aside, case and accents folded. */
function titleWords(name: string): Set<string> {
    return new Set(
        name
            .replace(LIST_GROUP_TAG, '')
            .replace(BRACKETED_TAG, ' ')
            .normalize('NFD')
            .replace(/\p{M}/gu, '')
            .toLocaleLowerCase()
            .split(/[^\p{L}\p{N}]+/u)
            .filter(Boolean)
    );
}

/** One name holds every word of the other: the same title, written otherwise. */
function namesTheSameTitle(a: string, b: string): boolean {
    const wordsA = titleWords(a);
    const wordsB = titleWords(b);
    if (wordsA.size === 0 || wordsB.size === 0) return true;
    const [few, many] =
        wordsA.size <= wordsB.size ? [wordsA, wordsB] : [wordsB, wordsA];
    return [...few].every((word) => many.has(word));
}

/**
 * The name a movie sheet is headed with. IPTVnator reads the detail's
 * `info.name` first, as the old Aurora did (`main/ipc/contenu.ts:97-100`: the
 * list's only when the detail has none); the card shows the list's. The
 * list's name wins, so the sheet says what its card said:
 * - when both end on a year tag and the years differ — the detail's carries
 *   the provider's empty date (« Avengers Endgame Encore 2026 (1970) » beside
 *   the list's « FR - Avengers Endgame Encore (2026) », seen in the exe on
 *   23 Nov 2026);
 * - when the detail names another title (S1-11: « Other Mommy (2026) » beside
 *   « FR - Malfaisante (2026) », seen in the exe on 25 Nov 2026 — the sheet
 *   read « Malfaisante », then « Other Mommy » once the detail came, then
 *   « Malfaisante » again with TMDB): neither name holds all the other's
 *   words, the list's group and bracketed tags aside (C141 a, the head drawn
 *   from the list does not change; C144 a, the French name).
 * Otherwise the detail's, as before (« Amélie (2001) » beside « FR - AMELIE
 * (2001) », « Alien: Romulus » beside « FR - Alien »).
 */
export function sheetName(
    detailName: string | null | undefined,
    listName: string | null | undefined
): string | undefined {
    if (!detailName) return listName || (detailName ?? undefined);
    if (!listName) return detailName;
    const detailYear = detailName.match(TRAILING_YEAR_TAG)?.[2];
    const listYear = listName.match(TRAILING_YEAR_TAG)?.[2];
    if (detailYear && listYear && detailYear !== listYear) return listName;
    return namesTheSameTitle(detailName, listName) ? detailName : listName;
}

/** A sheet's `h1` and the language chip in front of its chips. */
export interface SheetHeading {
    readonly title: string | undefined;
    /** The provider's language label (« FR », « Québec »), or null. */
    readonly language: string | null;
    /**
     * The provider's name as the sheet would have written it, when TMDB's
     * title took its place and says something else: the `h1`'s hint.
     */
    readonly providerTitle?: string;
}

/**
 * The bracketed group the account's rules wrote at the end of the provider's
 * name — a country in full where it tells two titles apart (D798, « (États-
 * Unis) »), the Quebec version (D820, « (Québec) ») — and that its raw name
 * does not hold as such. TMDB's « The Office » must stay « The Office (États-
 * Unis) » beside the British one. The provider's own groups (« (CA) »,
 * « (Extended) ») go with its name.
 */
function accountSuffix(shown: string, raw: string): string {
    const group = /\s*(\([^()]+\))$/.exec(shown)?.[1];
    return group && !raw.includes(group) ? ` ${group}` : '';
}

/**
 * The old Aurora's sheet wrote the name without the provider's language tag
 * and framed that language in the first chip (MovieDetailPage.tsx:448-458,
 * notes/ecrans-ancien/fiche-serie.md:17-21): « Wild Cards (CA) (2024) »
 * under a « FR » chip, not « FR - Wild Cards (CA) (2024) ». The tag is read
 * by the cards' own rule (`titleDisplay`), so the sheet and its card agree;
 * a head that is no language (« DUNE - Part Two ») stays in the name. Then
 * the year beside the title, as `titleBesideYear`. Shared by the movie and
 * the series sheets; display only — search and matching keep the name.
 *
 * D798: given the account (`countries`, `injectXtreamSheetCountries`), the
 * closing country stays only where it tells two titles apart, and then in
 * full, as on the card; without it, the name as before.
 *
 * D1202: a title without a language tag wears its category's (« VOD | QC |
 * Films » → « Québec »), as the old sheet's `langueDuTitre(nom, catégorie)`
 * (MovieDetailPage.tsx:277, SeriesDetailPage.tsx:378). The title's own tag
 * comes first.
 *
 * TMDB's title (`tmdbTitle`, merged only after a match IPTVnator is sure of)
 * takes the name's place, as the old sheet's `tmdb?.title ?? m.name`
 * (MovieDetailPage.tsx:275, SeriesDetailPage.tsx:729); better than the old
 * one, it keeps the account's country group, skips a title in a script the
 * name does not use, and leaves the provider's name as `providerTitle`. The
 * language chip still reads the provider's name, then its category.
 *
 * C144 a: until the sheet's TMDB title arrives, the card's (the background
 * pass's French name, `cardTitleTranslation`) holds its place, so the sheet
 * opens under the name its card showed; the hint stays the provider's name.
 *
 * H26 4-1: `listName`, the list's name (the card's), when the shown name is
 * the detail's. Hugo's provider names a film's detail without the list's tag
 * (« Un bon avocat » beside « FR - Un bon avocat (2026) », read in his profile
 * on 27 Nov 2026): its tag comes before the category, as on the card
 * (`cardLanguage`) — the answer already holds it, where the category waits
 * for a list the home page has not read (the chip came 357 ms late).
 */
export function sheetHeading(
    name: string | null | undefined,
    releaseDate: string | null | undefined,
    countries: TitleCountries | null = null,
    categoryName: string | null | undefined = null,
    tmdbTitle: string | null | undefined = null,
    listName: string | null | undefined = null
): SheetHeading {
    if (!name) return { title: name ?? undefined, language: null };
    const display = providerTitleDisplay(name, countries);
    const language =
        display.language ??
        (listName && listName !== name
            ? providerTitleDisplay(listName).language
            : null) ??
        categoryLanguageShown(categoryName);
    const providerTitle = titleBesideYear(display.cardName, releaseDate) ?? '';
    const tmdb = tmdbTitle?.trim() || cardTitleTranslation(name);
    if (!tmdb || !titleReadableBeside(tmdb, name)) {
        return { title: providerTitle, language };
    }
    const tmdbShown = titleBesideYear(tmdb, releaseDate) ?? tmdb;
    const title = /\)$/.test(tmdbShown)
        ? tmdbShown
        : `${tmdbShown}${accountSuffix(providerTitle, name)}`;
    return sameTitleWords(title, providerTitle)
        ? { title, language }
        : { title, language, providerTitle };
}
