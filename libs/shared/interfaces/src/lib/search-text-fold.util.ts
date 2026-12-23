/**
 * Locale-invariant case fold, accents kept — IPTVnator's fold of the
 * in-memory search filters, now `foldSearchText`'s (below). Kept for the
 * keys that must tell « TÉLÉ 1 » from « TELE 1 » (the Direct's twins,
 * `live-twin-channels.util`). Pure function, no Angular/Node dependencies.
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
 * filters were in IPTVnator. A lower-cased string of printable ASCII is already NFC
 * and carries no marks, which is the fast path taken by most titles.
 *
 * `toLocaleLowerCase()` is deliberately not used: under a Turkish or Azeri
 * OS locale it maps ASCII "I" to the dotless "ı", so the same list would
 * filter differently per machine.
 */
const COMBINING_MARKS_REGEXP = /[̀-ͯ]/g;
const NON_PRINTABLE_ASCII_REGEXP = /[^ -~]/;

export function foldSearchCase(value: string): string {
    const lowered = value.toLowerCase();

    return NON_PRINTABLE_ASCII_REGEXP.test(lowered)
        ? lowered.normalize('NFC').replace(COMBINING_MARKS_REGEXP, '')
        : lowered;
}

/**
 * 3R-RECHERCHE-SANS-ACCENTS-F5 (Hugo, 9 Dec 2026: « si je mets pas d'accent
 * ou de ' par exemple a l'homme … il ne trouve pas le film »): the search of
 * a title by what is typed — the phone's catalogue in memory, the search
 * page's other groups. As in `foldSearchText` (the lists' filters), the
 * accents go (« amelie » meets « Amélie », « a l'homme » « À l'homme »), and
 * an apostrophe or a hyphen counts both as a space (« l homme », « spider
 * man ») and as nothing (« lhomme », « spiderman »), a straight one meeting a
 * curly one. The PC's SQLite search does the same (`content-search.util`).
 */
const SEARCH_JOINERS_REGEXP = /['’‘ʼ`´\-‐‑]/g;
/**
 * 3R-FILTRES-DEUX-POINTS-F6 (Hugo, 23 Dec 2026 at 03:38: « quand je écrivais
 * et que j'oubliais 2 petits points ou quoi, bah, je trouvais que la version
 * d'une autre langue, ou pas du tout »): the signs a title is written with and
 * typed without, read as spaces and closed up with them in one pass —
 * « mission impossible » finds « Mission : Impossible », « fr tf1 » « FR| TF1 ».
 * Not those a name is told by: « CANAL+ », « A&E », « #1 ». NFKD has made
 * « … » and « ： » plain ones.
 */
const SIGNS_AND_SPACES_REGEXP = /[\s.,:;!?()[\]{}"«»“”„|/\\_]+/g;
/** More than `toLowerCase()`: marks, joiners, signs, double spaces. */
export const NEEDS_FULL_FOLD_REGEXP = /[^ -~]|['`.,:;!?()[\]{}"|/\\_-]| {2}/;
/**
 * « œ » and « æ », letters of their own to Unicode, two to whoever types
 * them; the Greek final « ς », which `toLowerCase()` writes for a « Σ » that
 * ends a word — of the term too: « ΟΔΥΣ » meets « ΟΔΥΣΣΕΑΣ »; the Turkish
 * dotless « ı », whose capital is the plain « I » that `toLowerCase()` makes
 * an « i »: « ışık » meets « IŞIK », as « isik » does. And the Latin letters
 * no accent can be taken off, typed as their keyboard writes them
 * (3R-RECHERCHE-PC-OE-I-SANS-POINT-F5): « bialystok » meets « Białystok »,
 * « lillestrom » « Lillestrøm », « weisse » « weiße », « thor » « Þór ».
 */
const LETTER_FOLDS: Readonly<Record<string, string>> = {
    œ: 'oe',
    æ: 'ae',
    ς: 'σ',
    ı: 'i',
    ł: 'l',
    ø: 'o',
    đ: 'd',
    ð: 'd',
    ß: 'ss',
    þ: 'th',
};
const LETTER_FOLDS_REGEXP = /[œæςıłøđðßþ]/g;

/**
 * 3R-RECHERCHE-PC-OE-I-SANS-POINT-F5 (Hugo, 9 Dec 2026: « si je mets pas
 * d'accent … il ne trouve pas »): the letters the PC's title index cannot
 * fold, with what is typed for them. SQLite's trigram tokenizer folds the
 * case, the Latin accents (`remove_diacritics`: « Amélie », « İstanbul ») and
 * the Greek final « ς »; not these, held by 3 989 of a real catalogue's
 * 154 200 titles (window 5, 12 Dec 2026): the Latin letters of their own
 * (« Cœur », « Białystok », « weiße », « Lillestrøm », « ışık »), the Greek
 * tonos (« ΕΛΛΆΔΑ »), « й », « ё » and their kin, the small capitals and
 * superscripts tags are written with (« TF1 ᴴᴰ », « ᴿᴬᵂ »). The index reads
 * its titles through this table (`content_title_folded`,
 * libs/shared/database) and the search folds its words by it
 * (`foldSearchIndexLetters`), so both meet: « coeur » and « cœur » find
 * « Cœur ». Each capital is listed, as SQL's replace() tells the case; no
 * letter typed for one is itself in the table, so the order of the
 * replacements does not matter.
 */
export const SEARCH_INDEX_LETTER_FOLDS: ReadonlyArray<
    readonly [letter: string, typed: string]
> = [
    ['Œ', 'oe'],
    ['œ', 'oe'],
    ['Æ', 'ae'],
    ['æ', 'ae'],
    ['ẞ', 'ss'],
    ['ß', 'ss'],
    ['Ł', 'l'],
    ['ł', 'l'],
    ['Ø', 'o'],
    ['ø', 'o'],
    ['Đ', 'd'],
    ['đ', 'd'],
    ['Ð', 'd'],
    ['ð', 'd'],
    ['Þ', 'th'],
    ['þ', 'th'],
    ['ı', 'i'],
    ['ά', 'α'],
    ['έ', 'ε'],
    ['ή', 'η'],
    ['ί', 'ι'],
    ['ό', 'ο'],
    ['ύ', 'υ'],
    ['ώ', 'ω'],
    ['ΐ', 'ι'],
    ['ΰ', 'υ'],
    ['ϊ', 'ι'],
    ['ϋ', 'υ'],
    ['Ά', 'α'],
    ['Έ', 'ε'],
    ['Ή', 'η'],
    ['Ί', 'ι'],
    ['Ό', 'ο'],
    ['Ύ', 'υ'],
    ['Ώ', 'ω'],
    ['Ϊ', 'ι'],
    ['Ϋ', 'υ'],
    ['й', 'и'],
    ['Й', 'и'],
    ['ё', 'е'],
    ['Ё', 'е'],
    ['ї', 'і'],
    ['Ї', 'і'],
    ['ў', 'у'],
    ['Ў', 'у'],
    ['ќ', 'к'],
    ['Ќ', 'к'],
    ['ѓ', 'г'],
    ['Ѓ', 'г'],
    // The small capitals, the modifier letters and the superscript digits,
    // as their compatibility form (NFKD) in lower case: « ᴴ » is typed « h ».
    ['ᴬ', 'a'],
    ['ᴮ', 'b'],
    ['ᴰ', 'd'],
    ['ᴱ', 'e'],
    ['ᴳ', 'g'],
    ['ᴴ', 'h'],
    ['ᴵ', 'i'],
    ['ᴶ', 'j'],
    ['ᴷ', 'k'],
    ['ᴸ', 'l'],
    ['ᴹ', 'm'],
    ['ᴺ', 'n'],
    ['ᴼ', 'o'],
    ['ᴾ', 'p'],
    ['ᴿ', 'r'],
    ['ᵀ', 't'],
    ['ᵁ', 'u'],
    ['ᵂ', 'w'],
    ['ⱽ', 'v'],
    ['ᵃ', 'a'],
    ['ᵇ', 'b'],
    ['ᶜ', 'c'],
    ['ᵈ', 'd'],
    ['ᵉ', 'e'],
    ['ᶠ', 'f'],
    ['ᵍ', 'g'],
    ['ʰ', 'h'],
    ['ⁱ', 'i'],
    ['ʲ', 'j'],
    ['ᵏ', 'k'],
    ['ˡ', 'l'],
    ['ᵐ', 'm'],
    ['ⁿ', 'n'],
    ['ᵒ', 'o'],
    ['ᵖ', 'p'],
    ['ʳ', 'r'],
    ['ˢ', 's'],
    ['ᵗ', 't'],
    ['ᵘ', 'u'],
    ['ᵛ', 'v'],
    ['ʷ', 'w'],
    ['ˣ', 'x'],
    ['ʸ', 'y'],
    ['ᶻ', 'z'],
    ['⁰', '0'],
    ['¹', '1'],
    ['²', '2'],
    ['³', '3'],
    ['⁴', '4'],
    ['⁵', '5'],
    ['⁶', '6'],
    ['⁷', '7'],
    ['⁸', '8'],
    ['⁹', '9'],
];

/**
 * Built at the first search, not at load: the table is a plain literal, so
 * the web app, which imports this file for its filters and never searches
 * the PC's index, does not carry it.
 */
let searchIndexFolds:
    | { readonly letters: Map<string, string>; readonly regexp: RegExp }
    | undefined;

function getSearchIndexFolds(): NonNullable<typeof searchIndexFolds> {
    searchIndexFolds ??= {
        letters: new Map(SEARCH_INDEX_LETTER_FOLDS),
        regexp: new RegExp(
            `[${SEARCH_INDEX_LETTER_FOLDS.map(([letter]) => letter).join('')}]`,
            'g'
        ),
    };
    return searchIndexFolds;
}

/**
 * A word as the PC's title index holds it: its letters of
 * `SEARCH_INDEX_LETTER_FOLDS` replaced (« cœur » → « coeur »); the case and
 * the Latin accents are left to the index. A word of printable ASCII — what
 * is typed, mostly — is returned as it is.
 */
export function foldSearchIndexLetters(value: string): string {
    if (!NON_PRINTABLE_ASCII_REGEXP.test(value)) {
        return value;
    }
    const { letters, regexp } = getSearchIndexFolds();
    return value.replace(regexp, (letter) => letters.get(letter) ?? letter);
}

export interface SearchTextForms {
    /** Its joiners read as spaces: « l’homme » → "l homme". */
    readonly spaced: string;
    /** Its joiners taken out: « l’homme » → "lhomme". */
    readonly glued: string;
}

/**
 * Lower case without accents nor signs, its spaces closed up to one
 * (`SIGNS_AND_SPACES_REGEXP`), for a value already lower-cased. NFKD comes
 * before the lower case, as it can make capitals: « TF1 ᴴᴰ » reads « tf1 hd »,
 * a circled or bold « Ⓢ𝐩𝐨𝐫𝐭 » « sport ». Only the accents of the Latin,
 * Greek and Cyrillic letters go (U+0300 to U+036F, as the PC's search,
 * `content-search.util`): the vowel signs of Hindi or Thai and the Japanese
 * voicing marks are letters, not accents. Then `LETTER_FOLDS` (« coeur »
 * meets « Cœur »).
 */
function foldMarksAndSigns(value: string): string {
    const plain = NON_PRINTABLE_ASCII_REGEXP.test(value)
        ? replaceLetterFolds(
              value
                  .normalize('NFKD')
                  .toLowerCase()
                  .replace(COMBINING_MARKS_REGEXP, '')
          )
        : value;
    return plain.replace(SIGNS_AND_SPACES_REGEXP, ' ').trim();
}

function replaceLetterFolds(value: string): string {
    return value.replace(
        LETTER_FOLDS_REGEXP,
        (letter) => LETTER_FOLDS[letter] ?? letter
    );
}

/**
 * `LETTER_FOLDS` in a value already lower-cased without its accents: the
 * letters no accent comes off, as they are typed. The PC's search reads its
 * words and ranks its titles through it (`normalizeSearchMatchText`,
 * `content-search.util`), as its index reads them: without it, « coeur »
 * found « Le Cœur des hommes » in the index and the ranking threw it away
 * (3R-RECHERCHE-PC-OE-I-SANS-POINT-F5, window 5, 12 Dec 2026). A value of
 * printable ASCII is returned as it is.
 */
export function foldSearchLetters(value: string): string {
    return NON_PRINTABLE_ASCII_REGEXP.test(value)
        ? replaceLetterFolds(value)
        : value;
}

export function searchTextForms(value: string): SearchTextForms {
    const lowered = value.toLowerCase();
    // The joiners first: NFKD would turn « ´ » into a space and a mark.
    return {
        spaced: foldMarksAndSigns(lowered.replace(SEARCH_JOINERS_REGEXP, ' ')),
        glued: foldMarksAndSigns(lowered.replace(SEARCH_JOINERS_REGEXP, '')),
    };
}

/**
 * Whether a title holds what was typed, in either form (see
 * `searchTextForms`); the term is folded once. A plain ASCII title without
 * joiners, signs nor double spaces is only lower-cased.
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

/**
 * 3R-FILTRES-SANS-ACCENTS-F5 (the same words of Hugo, « film ou serie ou
 * autre »): the fold of every in-memory filter, on both sides of its
 * `includes` — the Direct's channels, the categories, the favourites, the
 * history, the grids, the guide, the downloads, the palette. The search's
 * glued form: its joiners taken out, its accents gone, its signs read as
 * spaces, those closed up to one (the callers trim the term). « amelie » finds
 * « Amélie », « lhomme » and « l'homme » find « L’Homme », « fr tf1 » finds
 * « FR - TF1 ». A filter keeps one string a row, so one form only: whoever
 * leaves an apostrophe out glues the words (« jaccepte »). It finds all that
 * the accent-keeping fold (`foldSearchCase`) found: the same characters
 * taken out of both sides keep each match. A value of printable ASCII
 * without joiners, signs nor double spaces is only lower-cased.
 */
export function foldSearchText(value: string): string {
    if (!NEEDS_FULL_FOLD_REGEXP.test(value)) {
        return value.toLowerCase();
    }
    return foldMarksAndSigns(
        value.toLowerCase().replace(SEARCH_JOINERS_REGEXP, '')
    );
}
