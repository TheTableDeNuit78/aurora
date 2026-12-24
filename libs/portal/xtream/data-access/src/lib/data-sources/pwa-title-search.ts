import {
    createFoldedTextFilter,
    createSearchTitleMatcher,
    NEEDS_FULL_FOLD_REGEXP,
    searchTextForms,
} from '@iptvnator/shared/interfaces';
import type { XtreamCachedContentItem } from './pwa-cached-content';
import { XTREAM_CONTENT_TYPES } from './xtream-data-source.interface';

/**
 * 5-TEL-RECHERCHE-REPLIE-TOUT-F8 — the phone's search of the titles it holds,
 * each title folded once for as long as its list is kept, not at each search
 * (`createFoldedTextFilter`). It finds what `createSearchTitleMatcher` finds:
 * a title without its accents, its apostrophe or its hyphen, as on the PC
 * (3R-RECHERCHE-SANS-ACCENTS-F5). Loaded with the first list, never at startup.
 */
type Titles = readonly XtreamCachedContentItem[];

/** Between the two forms of one title: no typed term carries it. */
const FORMS_SEPARATOR = String.fromCharCode(1);

const titleOf = (item: XtreamCachedContentItem): string =>
    item.name || item.title || item.stream_display_name || '';

/** A title's two forms (`searchTextForms`) in one text, one if they are equal. */
function foldTitle(title: string): string {
    const lowered = title.toLowerCase();
    if (!NEEDS_FULL_FOLD_REGEXP.test(lowered)) {
        return lowered;
    }
    const { spaced, glued } = searchTextForms(title);
    return spaced === glued ? spaced : spaced + FORMS_SEPARATOR + glued;
}

const titleSearch = createFoldedTextFilter<XtreamCachedContentItem>(titleOf, {
    fold: foldTitle,
    // `searchTitles` gives it the forms of the term, folded already.
    foldTerm: (form) => form,
    waiting: XTREAM_CONTENT_TYPES.length,
});

/** The rows whose title holds the term, in order; none for a blank term. */
export function searchTitles(list: Titles, term: string): Titles {
    const { spaced, glued } = searchTextForms(term);
    if (!spaced) {
        return [];
    }
    if (spaced === glued) {
        return titleSearch(list, spaced);
    }
    // Each form is looked for in both of the title's: « l'ami e », glued to
    // « lami e », would meet « Lami-E » by its spaced form. The few titles
    // held are read again by the rule itself.
    const matches = createSearchTitleMatcher(term);
    const held = new Set([
        ...titleSearch(list, spaced),
        ...titleSearch(list, glued),
    ]);
    return list.filter((item) => held.has(item) && matches(titleOf(item)));
}

/** Folds a list ahead, while the page is idle. */
export function prepareTitles(list: Titles | undefined): void {
    if (list) {
        titleSearch.prepare(list);
    }
}

/** `to` replaces `from` with the same titles, row for row. */
export function followTitles(from: Titles, to: Titles): void {
    titleSearch.follow(from, to);
}
