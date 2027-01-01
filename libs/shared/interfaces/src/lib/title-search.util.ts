/**
 * How a typed term finds a title: word by word, its signs and accents aside.
 * The PC's search (`content-search.util`) and the one a phone or a browser
 * runs on the lists it holds (`pwa-title-search`) read this one rule.
 *
 * An entry of its own (`@iptvnator/shared/interfaces/title-search`), out of
 * the index: the page loads it with its first search, never at startup.
 */
import { foldSearchLetters } from './search-text-fold.util';

const BEYOND_ASCII_REGEXP = /[^ -~]/;
const EACH_BEYOND_ASCII_REGEXP = /[^ -~]/gu;

/** The letters beyond ASCII met so far: a few hundred in a catalog. */
const foldedLetters = new Map<string, string>();

function foldLetter(letter: string): string {
    let folded = foldedLetters.get(letter);
    if (folded === undefined) {
        folded = foldSearchLetters(
            letter
                .normalize('NFKD')
                .replace(/[\u0300-\u036f]/g, '')
                .toLowerCase()
        );
        foldedLetters.set(letter, folded);
    }
    return folded;
}

/** Lower case, each letter beyond ASCII as it is typed; the signs stay. */
export function foldTitleLetters(value: string): string {
    return (
        BEYOND_ASCII_REGEXP.test(value)
            ? value.replace(EACH_BEYOND_ASCII_REGEXP, foldLetter)
            : value
    ).toLowerCase();
}

// Search case folding is deliberately locale-invariant (toLowerCase, not
// toLocaleLowerCase). Under a Turkish or Azeri locale toLocaleLowerCase maps
// ASCII "I" to the dotless "ı" and folds the dotted "İ" its own way, so the
// same title would be found or missed depending on the user's OS locale, and
// the query would not line up with the SQLite FTS index, which folds
// locale-invariantly. Issue #609: "İnş" and "inş" returned different results.
//
// 3R-RECHERCHE-PC-OE-I-SANS-POINT-F5 (window 5, 12 Dec 2026): the letters no
// accent comes off are folded too (`foldSearchLetters`: « Cœur » → "coeur",
// « Białystok » → "bialystok", the Greek final « ς » → "σ"), as the index
// reads its titles — the ranking (`scoreSearchTextMatch`) dropped every title
// the index found through them. The same fold on both sides keeps each match.
//
// 5-TEL-1RE-RECHERCHE-PLIE-TOUS-LES-NOMS-F7 (window 7, 1 Jan 2027): the phone
// folds its whole catalog for its first search. A letter beyond ASCII is
// worked out once, then looked up; each title reads as the text folded whole
// did, letter by letter (`search-text-fold.util.spec.ts`).
export function normalizeSearchMatchText(value: unknown): string {
    if (typeof value !== 'string') return '';
    const folded = foldTitleLetters(value);
    return (
        BEYOND_ASCII_REGEXP.test(folded)
            ? folded.replace(/[^\p{L}\p{N}]+/gu, ' ')
            : folded.replace(/[^a-z0-9]+/g, ' ')
    ).trim();
}

/**
 * The signs that join two parts of one word — apostrophes (« l'homme »,
 * « l’homme », « Grey's ») and hyphens (« Spider-Man ») — between two
 * letters or digits. Typed without them (« lhomme », « spiderman »), the word
 * is their glued form (3R-RECHERCHE-SANS-ACCENTS-F5, Hugo, 9 Dec 2026).
 */
const WORD_JOINER_REGEXP =
    /(?<=[\p{L}\p{N}\p{M}])['’‘ʼ`´\-‐‑](?=[\p{L}\p{N}])/gu;
const WORD_JOINER_CHARACTER_REGEXP = /['’‘ʼ`´\-‐‑]/u;

/**
 * `normalizeSearchMatchText` with the word joiners taken out first: « À
 * l’homme » → "a lhomme", « Spider-Man » → "spiderman".
 */
export function normalizeGluedSearchText(value: unknown): string {
    return typeof value === 'string'
        ? // The joiners before NFKD, which turns « ´ » into a space and a
          // mark; a decomposed « é » keeps its mark before the joiner.
          normalizeSearchMatchText(value.replace(WORD_JOINER_REGEXP, ''))
        : '';
}

/** Whether the glued form of `value` can differ from its normal one. */
export function hasWordJoiner(value: unknown): boolean {
    return (
        typeof value === 'string' && WORD_JOINER_CHARACTER_REGEXP.test(value)
    );
}

/**
 * The score of a folded title, `foldedName` giving its name folded without
 * the provider's language label, or null when it has none. That label is not
 * part of the name the cards show (window 5, 22 Nov 2026): "FR - Up (2009)"
 * is found by "up", a short first word staying anchored to the start of the
 * name; and "FR - Le Parrain (1972)" ranks as a name starting with "le
 * parrain", above "FR - Get Gotti : Le parrain doit tomber", which only
 * contains it.
 */
export function scoreFoldedTitle(
    foldedTitle: string,
    searchText: string,
    foldedName: () => string | null
): number | null {
    const score = scoreNormalizedSearchText(foldedTitle, searchText);
    if (
        score === 0 ||
        !searchText ||
        // The name is a piece of the title: missed by the whole title, it
        // can only be reached by a short first word, anchored to its start.
        (score === null && searchText.split(' ')[0].length > 2)
    ) {
        return score;
    }
    const name = foldedName();
    const nameScore =
        name === null ? null : scoreNormalizedSearchText(name, searchText);
    if (nameScore === null) {
        return score;
    }
    return score === null ? nameScore : Math.min(score, nameScore);
}

/** Exported for the French names of S1-7, folded once (`tmdb-card-titles`). */
export function scoreNormalizedSearchText(
    candidateText: string,
    searchText: string
): number | null {
    if (!candidateText || !searchText) {
        return null;
    }

    const searchTokens = searchText.split(' ');
    const candidateTokens = candidateText.split(' ');
    const firstSearchToken = searchTokens[0];

    if (
        firstSearchToken.length <= 2 &&
        !candidateText.startsWith(firstSearchToken)
    ) {
        // Short first tokens stay prefix-anchored to keep one-letter noise
        // out, but a multi-token phrase ("a e" from "A&E") may still match as
        // a whole word sequence anywhere in the title ("US: A&E").
        if (
            searchTokens.length > 1 &&
            ` ${candidateText} `.includes(` ${searchText} `)
        ) {
            return 40;
        }
        return null;
    }

    if (candidateText === searchText) {
        return 0;
    }

    if (
        candidateText.startsWith(searchText) &&
        (searchTokens.length > 1 || firstSearchToken.length <= 2)
    ) {
        return 10;
    }

    if (candidateTokens.some((token) => token.startsWith(searchText))) {
        return 20;
    }

    if (
        searchTokens.every((searchToken) =>
            candidateTokens.some((candidateToken) =>
                candidateToken.startsWith(searchToken)
            )
        )
    ) {
        return 30;
    }

    if (candidateText.includes(searchText)) {
        return 40;
    }

    if (
        searchTokens.every((searchToken) => candidateText.includes(searchToken))
    ) {
        return 50;
    }

    return null;
}
