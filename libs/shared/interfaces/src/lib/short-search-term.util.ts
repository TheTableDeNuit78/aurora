import { titleLanguageLabel } from './content-language.util';
import { searchTextForms } from './search-text-fold.util';

/** « M6 », « W9 », « Up »: a term this short is a whole name, or its start. */
const SHORT_TERM_LENGTH = 2;
const SIGNS_REGEXP = /[^\p{L}\p{N}\p{M}]+/gu;
const WORD_REGEXP = /[\p{L}\p{N}\p{M}]+/u;
const PRINTABLE_ASCII_REGEXP = /^[\x20-\x7e]*$/;

/** The folded words alone: « |4K| L'Été » → "4k l ete". */
function wordsOf(text: string): string {
    return searchTextForms(text).spaced.replace(SIGNS_REGEXP, ' ').trim();
}

/** Its first word; a plain ASCII name, most of them, is only lower-cased. */
function firstWordOf(name: string): string {
    const folded = PRINTABLE_ASCII_REGEXP.test(name)
        ? name.toLowerCase()
        : searchTextForms(name).spaced;
    return WORD_REGEXP.exec(folded)?.[0] ?? '';
}

/** One letter once its signs are gone, « l' » on the way to « l'homme ». */
export function isUnderTwoLetters(term: string): boolean {
    return wordsOf(term).length < SHORT_TERM_LENGTH;
}

/** 0: the name is this word, or starts with it; 1: a longer word starts it. */
export type ShortTermRank = 0 | 1;

/**
 * Idea 117 (« tu tapes « M6 » en haut, et la chaîne sort »): how a term of
 * two letters finds a title — by the start of its name, never inside a word
 * nor by the language label the cards do not show (« FR - DAZN 1 » is not an
 * answer to « fr »). `null` for a longer term: its own rule holds. One letter
 * finds nothing. The PC's search, the web's and the page's other groups all
 * read this rule.
 */
export function createShortTermRank(
    term: string
): ((title: string) => ShortTermRank | null) | null {
    const typed = wordsOf(term);
    if (typed.length > SHORT_TERM_LENGTH) {
        return null;
    }
    if (typed.length < SHORT_TERM_LENGTH) {
        return () => null;
    }
    return (title) => {
        const word = firstWordOf(titleLanguageLabel(title).name);
        if (!word.startsWith(typed)) {
            return null;
        }
        return word.length === typed.length ? 0 : 1;
    };
}

/**
 * What a term of two letters finds among `rows`: the names that are or start
 * with this very word (« M6 », « M6 Music »), then those a longer word starts
 * (« TF1 » for « tf »), each group in the order of the rows. The rows as they
 * are for a longer term.
 */
export function rankedByShortTerm<T>(
    rows: T[],
    term: string,
    titleOf: (row: T) => string
): T[] {
    const rankOf = createShortTermRank(term);
    if (!rankOf) {
        return rows;
    }
    const ranked: [T[], T[]] = [[], []];
    for (const row of rows) {
        const rank = rankOf(titleOf(row));
        if (rank !== null) {
            ranked[rank].push(row);
        }
    }
    return ranked[0].concat(ranked[1]);
}
