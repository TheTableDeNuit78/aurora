/**
 * Locale-invariant case fold for in-memory search filters (channel lists,
 * catalog and category filters, source and download lists). Pure function,
 * no Angular/Node dependencies.
 *
 * `toLowerCase()` alone is not enough for one visible input: the Turkish
 * dotted capital "İ" (U+0130) lower-cases to "i" plus a combining dot above
 * (U+0307), so `"İnşaat".toLowerCase().includes("inş")` is `false` even
 * though the two spellings are the same word (issue #609).
 *
 * The fold therefore runs `toLowerCase()`, re-composes the result to NFC and
 * drops whatever combining marks are left. Composing first is what makes the
 * fold agree on canonically equivalent text: a provider title stored
 * decomposed ("e" + U+0301) and a query typed precomposed ("é") reach the
 * same string, and a Greek "Ά" lower-cases to a form NFC maps onto the same
 * "ά" the user types. Only marks that cannot compose survive to be stripped —
 * the dotted I's leftover dot among them — so precomposed letters (ç, ş, ü,
 * é, ё, й) are preserved and the fold stays accent-sensitive, exactly as the
 * filters were before. A lower-cased string of printable ASCII is already NFC
 * and carries no marks, which is the fast path taken by most titles.
 *
 * `toLocaleLowerCase()` is deliberately not used: under a Turkish or Azeri
 * OS locale it maps ASCII "I" to the dotless "ı", so the same list would
 * filter differently per machine.
 */
const COMBINING_MARKS_REGEXP = /[̀-ͯ]/g;
const NON_PRINTABLE_ASCII_REGEXP = /[^ -~]/;

export function foldSearchText(value: string): string {
    const lowered = value.toLowerCase();

    return NON_PRINTABLE_ASCII_REGEXP.test(lowered)
        ? lowered.normalize('NFC').replace(COMBINING_MARKS_REGEXP, '')
        : lowered;
}

/**
 * 3R-RECHERCHE-SANS-ACCENTS-F5 (Hugo, 9 Dec 2026: « si je mets pas d'accent
 * ou de ' par exemple a l'homme … il ne trouve pas le film »): the search of
 * a title by what is typed — the phone's catalogue in memory, the search
 * page's other groups. Unlike `foldSearchText`, which the lists' filters keep,
 * the accents go (« amelie » meets « Amélie », « a l'homme » « À l'homme »),
 * and an apostrophe or a hyphen counts both as a space (« l homme », « spider
 * man ») and as nothing (« lhomme », « spiderman »), a straight one meeting a
 * curly one. The PC's SQLite search does the same (`content-search.util`).
 */
const SEARCH_JOINERS_REGEXP = /['’‘ʼ`´\-‐‑]/g;
/** A title that needs more than `toLowerCase()`: marks, joiners, spaces. */
const NEEDS_FULL_FOLD_REGEXP = /[^ -~]|['`-]| {2}/;
const ALL_MARKS_REGEXP = /\p{M}/gu;

export interface SearchTextForms {
    /** Its joiners read as spaces: « l’homme » → "l homme". */
    readonly spaced: string;
    /** Its joiners taken out: « l’homme » → "lhomme". */
    readonly glued: string;
}

function foldWithoutMarks(value: string): string {
    return NON_PRINTABLE_ASCII_REGEXP.test(value)
        ? value.normalize('NFKD').replace(ALL_MARKS_REGEXP, '')
        : value;
}

function collapseSpaces(value: string): string {
    return value.replace(/\s+/g, ' ').trim();
}

export function searchTextForms(value: string): SearchTextForms {
    const lowered = value.toLowerCase();
    // The joiners first: NFKD would turn « ´ » into a space and a mark.
    return {
        spaced: collapseSpaces(
            foldWithoutMarks(lowered.replace(SEARCH_JOINERS_REGEXP, ' '))
        ),
        glued: collapseSpaces(
            foldWithoutMarks(lowered.replace(SEARCH_JOINERS_REGEXP, ''))
        ),
    };
}

/**
 * Whether a title holds what was typed, in either form (see
 * `searchTextForms`); the term is folded once. A plain ASCII title without
 * joiners nor double spaces — most of them — is only lower-cased.
 */
export function createSearchTitleMatcher(
    term: string
): (title: string) => boolean {
    const { spaced, glued } = searchTextForms(term);
    if (!spaced) {
        return () => false;
    }
    return (title) => {
        const lowered = title.toLowerCase();
        if (!NEEDS_FULL_FOLD_REGEXP.test(lowered)) {
            return lowered.includes(spaced) || lowered.includes(glued);
        }
        const forms = searchTextForms(title);
        return forms.spaced.includes(spaced) || forms.glued.includes(glued);
    };
}
