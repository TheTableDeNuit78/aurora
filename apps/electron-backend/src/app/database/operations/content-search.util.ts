/**
 * Pure text helpers for the account's content search (`searchContent`) and
 * its ranking. Everything here is side-effect free and independent of
 * drizzle so it can be unit tested without database mocks; the SQL condition
 * builders that consume these helpers live in `content.operations.ts`. (The
 * search across every account — its title-index, FTS and M3U payload
 * helpers — left the app: R3, C215 a.)
 */
import {
    foldSearchIndexLetters,
    foldSearchLetters,
    titleLanguageLabel,
} from '@iptvnator/shared/interfaces';

/** Minimum length the trigram FTS index can match (trigram = 3 chars). */
const MIN_COMPOUND_WORD_LENGTH = 3;

const WORD_EDGE_PUNCTUATION_REGEXP = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const INNER_PUNCTUATION_REGEXP = /[^\p{L}\p{N}]/u;

export function escapeLikePattern(term: string): string {
    return term.replace(/[%_\\]/g, '\\$&');
}

/**
 * Case spellings a stored title may use for `value`, for LIKE/GLOB patterns:
 * SQLite LIKE folds only ASCII and GLOB folds nothing, so every form has to
 * be spelled out. Besides lower/upper/title case, a value containing "i"
 * also gets the Turkish forms with the dotted capital İ (U+0130) — "inş"
 * becomes "İNŞ" / "İnş" — because the locale-invariant `toUpperCase()`
 * yields "INŞ", which never matches a title such as "İnşaat" (issue #609),
 * and conversely the mark-free lower-case form, which `toLowerCase()` alone
 * does not produce for a value already spelled with "İ".
 * The explicit `'tr'` locale is the point: it is fixed, not the OS locale.
 */
function getCaseVariants(value: string): string[] {
    const lower = value.toLowerCase();
    // Lower-casing "İ" leaves "i" + U+0307, so `lower` is not the spelling a
    // stored lower-case title uses; `folded` is. Without it a query typed as
    // "İş-TV" carries no pattern that matches a stored "US: iş-tv" — the
    // token arm is prefix-anchored on the short first token, and the
    // compound arm would only offer the diacritic-stripped "is-tv".
    const folded = lower.replace(/[\u0300-\u036f]/g, '');
    const variants = new Set<string>([
        value,
        lower,
        folded,
        value.toUpperCase(),
        value.charAt(0).toUpperCase() + value.slice(1).toLowerCase(),
    ]);

    if (folded.includes('i')) {
        variants.add(folded.toLocaleUpperCase('tr'));
        variants.add(
            folded.charAt(0).toLocaleUpperCase('tr') + folded.slice(1)
        );
    }

    return [...variants];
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
export function normalizeSearchMatchText(value: unknown): string {
    return typeof value === 'string'
        ? foldSearchLetters(
              value
                  .normalize('NFKD')
                  .replace(/[\u0300-\u036f]/g, '')
                  .toLowerCase()
          )
              .replace(/[^\p{L}\p{N}]+/gu, ' ')
              .trim()
              .replace(/\s+/g, ' ')
        : '';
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

function normalizeSqlSearchText(value: unknown): string {
    return typeof value === 'string'
        ? value
              .toLowerCase()
              // Re-compose first so canonically equivalent spellings of the
              // query produce one token: a decomposed "e" + U+0301 would
              // otherwise lose its accent below and stop matching a stored
              // precomposed "é". Same rule as `foldSearchCase`.
              .normalize('NFC')
              // Drop the combining marks case folding leaves behind, before the
              // split below can read them as word separators: "İ" (U+0130)
              // lower-cases to "i" plus a combining dot above (U+0307), which
              // otherwise split "İnş" into "i" and "nş" while "inş" stayed one
              // token, routing the two differently (issue #609). Same
              // U+0300-U+036F range normalizeSearchMatchText strips; precomposed
              // letters (ç, ş, ü, é) are outside it and left untouched.
              .replace(/[\u0300-\u036f]/g, '')
              .replace(/[^\p{L}\p{N}]+/gu, ' ')
              .trim()
              .replace(/\s+/g, ' ')
        : '';
}

function getSearchTokens(value: unknown): string[] {
    const normalized = normalizeSearchMatchText(value);
    return normalized ? normalized.split(' ') : [];
}

export function getSqlSearchTokenGroups(value: unknown): string[][] {
    const rawTokens = normalizeSqlSearchText(value).split(' ').filter(Boolean);
    const normalizedTokens = getSearchTokens(value);
    const tokenCount = Math.max(rawTokens.length, normalizedTokens.length);

    return Array.from({ length: tokenCount }, (_, index) =>
        [...new Set([rawTokens[index], normalizedTokens[index]])].filter(
            Boolean
        )
    ).filter((group) => group.length > 0);
}

export function isShortSearchTokenGroup(tokens: readonly string[]): boolean {
    return tokens.some((token) => token.length <= 2);
}

function getSqlSearchTokenVariants(value: unknown): string[] {
    return [...new Set(getSqlSearchTokenGroups(value).flat())];
}

export function buildLikePatterns(
    term: string,
    mode: 'contains' | 'prefix' = 'contains'
): string[] {
    const variants = new Set<string>();

    for (const value of [term, ...getSqlSearchTokenVariants(term)]) {
        const trimmedValue = value.trim();
        if (!trimmedValue) {
            continue;
        }

        for (const variant of getCaseVariants(trimmedValue)) {
            variants.add(variant);
        }
    }

    return [...variants].map((value) => {
        const escapedValue = escapeLikePattern(value);
        return mode === 'prefix' ? `${escapedValue}%` : `%${escapedValue}%`;
    });
}

/**
 * Trigram FTS match query for one word of the term (its token group): its
 * spellings of 3 letters or more, quoted so a reserved word such as `and` is
 * search text (`"amelie"`, `("café" OR "cafe")`); '' when it has none — a
 * shorter word stays on its LIKE patterns. The index folds accents
 * (`remove_diacritics`) and the letters of `SEARCH_INDEX_LETTER_FOLDS`
 * (« coeur » finds « Cœur »), which LIKE cannot.
 */
export function buildContentTitleFtsTokenMatchQuery(
    tokens: readonly string[]
): string {
    return buildFtsMatchQueryFromTokenGroups([[...tokens]]);
}

/** What a word typed glued may have lost between two of its letters. */
const GLUED_WORD_JOINERS = ["'", '’', '-'];
/** A longer word keeps its own spelling only (at most 3 × 19 phrases). */
const MAX_GLUED_WORD_LENGTH = 20;
const PLAIN_WORD_REGEXP = /^[\p{L}\p{N}]{3,}$/u;

/**
 * The spellings the index is asked for a word typed without its apostrophe
 * or hyphen (3R-RECHERCHE-SANS-ACCENTS-F5): its glued, folded form, then
 * that form with ', ’ or - put back between any two of its letters —
 * « lhomme » reaches « L'Homme » and « l’homme », « greys » « Grey's »,
 * « spiderman » « Spider-Man ». The index folds the title's accents
 * (« letranger » → « L'Étranger »). [] for a word that is not one plain word
 * of 3 letters or more once glued (« a&e »).
 */
export function getGluedWordSpellings(word: string): string[] {
    const glued = normalizeGluedSearchText(word);
    if (!PLAIN_WORD_REGEXP.test(glued)) {
        return [];
    }
    const letters = [...glued];
    if (letters.length > MAX_GLUED_WORD_LENGTH) {
        return [glued];
    }
    const spellings = [glued];
    for (let at = 1; at < letters.length; at += 1) {
        const head = letters.slice(0, at).join('');
        const tail = letters.slice(at).join('');
        for (const joiner of GLUED_WORD_JOINERS) {
            spellings.push(`${head}${joiner}${tail}`);
        }
    }
    return spellings;
}

/**
 * The folded pass's match query for a plain word (its token group): its
 * spellings, as `buildContentTitleFtsTokenMatchQuery`, and its glued ones.
 */
export function buildFoldedWordFtsMatchQuery(
    tokens: readonly string[]
): string {
    return buildFtsMatchQueryFromTokenGroups([
        [...new Set([...tokens, ...tokens.flatMap(getGluedWordSpellings)])],
    ]);
}

/**
 * The folded pass's match query for a word joined by an apostrophe or a
 * hyphen (« l'homme »): its glued spellings, so the straight apostrophe
 * typed also reaches « l’homme » anywhere in the title. '' when none.
 */
export function buildGluedCompoundFtsMatchQuery(word: string): string {
    return buildFtsMatchQueryFromTokenGroups([getGluedWordSpellings(word)]);
}

/** The match query for a joined word intact (« a&e »), or glued. */
export function buildIntactCompoundFtsMatchQuery(word: string): string {
    return buildFtsMatchQueryFromTokenGroups([
        [...getCompoundWordVariants(word), ...getGluedWordSpellings(word)],
    ]);
}

/**
 * The match query that gives every title either pass of the search finds by
 * one word of the term (5-RECHERCHE-FILTRES-F3), and some more: a plain word
 * as the folded pass asks for it; a joined one by its own words of 3 letters
 * or more (« l'homme » → "homme"), intact or glued. '' when it has no such
 * word: the index alone does not give them all (« l'ho » also finds « LAT -
 * Shoes », which starts with its « l »). A word with a spelling under 3
 * letters is left out too: the index is never asked for that one.
 */
export function buildHeldWordFtsMatchQuery({
    compound,
    tokenGroups,
}: SearchWordPlan): string {
    const indexed = tokenGroups.filter((tokens) =>
        tokens.every((token) => [...token].length >= MIN_COMPOUND_WORD_LENGTH)
    );
    if (compound === null || indexed.length === 0) {
        return indexed.map(buildFoldedWordFtsMatchQuery).join(' AND ');
    }
    const ownWords = buildFtsMatchQueryFromTokenGroups(indexed);
    return `((${ownWords}) OR ${buildIntactCompoundFtsMatchQuery(compound)})`;
}

/**
 * A spelling as the index holds it (`foldSearchIndexLetters`: « cœur » →
 * « coeur »), quoted. After the 3-letter filter: a shorter word stays on its
 * LIKE patterns, as before, even if folding would lengthen it (« æ »).
 */
function quoteFtsPhrases(phrases: readonly string[]): string[] {
    return [...new Set(phrases.map(foldSearchIndexLetters))].map(
        (phrase) => `"${phrase.replace(/"/g, '""')}"`
    );
}

function buildFtsMatchQueryFromTokenGroups(groups: string[][]): string {
    return groups
        .map((tokens) => {
            const quotedTokens = quoteFtsPhrases(
                tokens.filter((token) => token.length >= 3)
            );

            if (quotedTokens.length <= 1) {
                return quotedTokens[0] ?? '';
            }

            return `(${quotedTokens.join(' OR ')})`;
        })
        .filter(Boolean)
        .join(' AND ');
}

/**
 * What providers write between a language label and the name, in all 23
 * label forms of a real 153 344-title catalogue (window 5, 22 Nov 2026):
 * "FR - Up", "FR: Up", "FR| Up", "FR  Up" and "FR -Up". A short first word
 * stays anchored to the start of the name, but 132 322 of those titles start
 * with a label, so the word is also looked up right after one of these.
 */
const LANGUAGE_LABEL_SEPARATORS = ['- ', ': ', '| ', '  ', '-'];

/**
 * The token group of a short, plain first word — the one the title-start
 * arm anchors. Null for a long first word (the trigram FTS finds it
 * anywhere) and for a compound one ("A&E": its intact-substring arm already
 * reaches "US: A&E").
 */
function getLabelledFirstTokenGroup(searchTerm: string): string[] | null {
    const [firstPlan] = getSearchWordPlans(searchTerm);
    const firstGroup = firstPlan?.tokenGroups[0];

    return firstPlan?.compound === null &&
        firstGroup &&
        isShortSearchTokenGroup(firstGroup)
        ? firstGroup
        : null;
}

/**
 * Trigram FTS match query for the label arm: the short first word right
 * after a label separator (`"- up" OR ": up" …`, a phrase under 3 chars
 * dropped), AND-ed with the term's other words of 3 chars or more. Returns
 * '' when the first word is not short and plain.
 *
 * The folded pass (3R-RECHERCHE-SANS-ACCENTS-F5) also finds that word at the
 * start of a name without a label, typed without its accent: the anchored
 * LIKE folds only ASCII, so « a l'homme » never reached « À l'homme… ». The
 * index folds it: the word, a space and the next word's initial (`"a l"`),
 * with the other words as that pass finds them — glued ones included. Only
 * with such words: `"a l"` alone would be a large part of the catalogue. The
 * ranking keeps the word anchored to the start of the name.
 */
export function buildLabelledTitleFtsMatchQuery(
    searchTerm: string,
    pass: 'typed' | 'folded' = 'typed'
): string {
    const firstGroup = getLabelledFirstTokenGroup(searchTerm);
    if (!firstGroup) {
        return '';
    }

    const rest =
        pass === 'folded'
            ? buildFoldedRestFtsMatchQuery(searchTerm)
            : buildFtsMatchQueryFromTokenGroups(
                  getSqlSearchTokenGroups(searchTerm).slice(1)
              );
    const nextInitial = normalizeSearchMatchText(
        getSqlSearchTokenGroups(searchTerm)[1]?.[0]
    ).charAt(0);
    const startPhrases =
        pass === 'folded' && rest && nextInitial
            ? firstGroup.map(
                  (token) => `${normalizeSearchMatchText(token)} ${nextInitial}`
              )
            : [];
    const phrases = quoteFtsPhrases(
        [
            ...firstGroup.flatMap((token) =>
                LANGUAGE_LABEL_SEPARATORS.map(
                    (separator) => `${separator}${token}`
                )
            ),
            ...startPhrases,
        ].filter((phrase) => phrase.length >= MIN_COMPOUND_WORD_LENGTH)
    );
    if (phrases.length === 0) {
        return '';
    }

    const head =
        phrases.length === 1 ? phrases[0] : `(${phrases.join(' OR ')})`;
    return rest ? `${head} AND ${rest}` : head;
}

/**
 * The words after a short first one, each as the folded pass finds it: a
 * plain word with its glued spellings, a joined one by its own words of 3
 * letters or more (« l'homme » → "homme", which holds every « l’homme »).
 */
function buildFoldedRestFtsMatchQuery(searchTerm: string): string {
    return getSearchWordPlans(searchTerm)
        .slice(1)
        .map((plan) =>
            plan.compound === null
                ? buildFoldedWordFtsMatchQuery(plan.tokenGroups.flat())
                : buildFtsMatchQueryFromTokenGroups(plan.tokenGroups)
        )
        .filter(Boolean)
        .join(' AND ');
}

/**
 * Contains LIKE patterns for a short first token right after a label
 * separator (`%- up%`, `%: up%` …), for the scans that cannot use the FTS
 * index. SQLite LIKE folds ASCII case itself, so an ASCII spelling is kept
 * once; the other spellings stay as `buildLikePatterns` writes them.
 */
export function buildLabelledTitleLikePatterns(token: string): string[] {
    const prefixes = new Set(
        buildLikePatterns(token, 'prefix').map((pattern) =>
            /^[ -~]*$/.test(pattern) ? pattern.toLowerCase() : pattern
        )
    );

    return [...prefixes].flatMap((prefix) =>
        LANGUAGE_LABEL_SEPARATORS.map((separator) => `%${separator}${prefix}`)
    );
}

/** What `titleLanguageLabel` reads between a two-letter label and the name. */
const LABEL_HEAD_ENDS = [' -*', '- *', ': *', ' : *', '|*', ' |*', '  *'];

/**
 * GLOB patterns (they keep the case) of the titles a term of two letters
 * meets by their language label alone: « fr » and « FR - DAZN 1 », tens of
 * thousands, would hide « France 2 » (idea 117). « It - Chapter 2 » is a
 * name. [] for letters that are no label (« up », « M6 »).
 */
export function buildLabelHeadGlobPatterns(searchTerm: string): string[] {
    const label = normalizeSearchMatchText(searchTerm).toUpperCase();
    return /^[A-Z]{2}$/.test(label) &&
        titleLanguageLabel(`${label} - a`).language !== null
        ? LABEL_HEAD_ENDS.map((end) => `${label}${end}`)
        : [];
}

/**
 * One whitespace-delimited search word with its token groups. `compound` is
 * the intact word when it contains internal punctuation (see
 * `getCompoundSearchWords`), else null. SQL condition builders compose
 * per-word conditions from this so a compound word's substring arm stays
 * AND-constrained by the other words of the query — `A&E HD` must not let
 * plain `A&E` titles flood the SQL candidate window before scoring runs.
 */
export interface SearchWordPlan {
    compound: string | null;
    tokenGroups: string[][];
}

export function getSearchWordPlans(value: unknown): SearchWordPlan[] {
    if (typeof value !== 'string') {
        return [];
    }

    const plans: SearchWordPlan[] = [];
    for (const rawWord of value.split(/\s+/)) {
        const word = rawWord.replace(WORD_EDGE_PUNCTUATION_REGEXP, '');
        if (!word) {
            continue;
        }

        const tokenGroups = getSqlSearchTokenGroups(word);
        if (tokenGroups.length === 0) {
            continue;
        }

        const isCompound =
            word.length >= MIN_COMPOUND_WORD_LENGTH &&
            INNER_PUNCTUATION_REGEXP.test(word);
        plans.push({ compound: isCompound ? word : null, tokenGroups });
    }

    return plans;
}

/** As-typed plus diacritic-stripped forms, both long enough for trigram FTS. */
function getCompoundWordVariants(word: string): string[] {
    const stripped = word.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');

    return [...new Set([word, stripped])].filter(
        (variant) => variant.length >= MIN_COMPOUND_WORD_LENGTH
    );
}

/**
 * Case/diacritic LIKE variants of a compound word as contains patterns
 * (`%a&e%`). SQLite LIKE is only case-insensitive for ASCII, so the same
 * lower/upper/title-case expansion as `buildLikePatterns` is applied.
 */
export function buildCompoundLikePatterns(word: string): string[] {
    const variants = new Set<string>();

    for (const value of getCompoundWordVariants(word)) {
        for (const variant of getCaseVariants(value)) {
            variants.add(variant);
        }
    }

    return [...variants].map((value) => `%${escapeLikePattern(value)}%`);
}

export function scoreSearchTextMatch(
    value: string,
    searchTerm: string
): number | null {
    const score = scoreSearchTextForm(
        value,
        searchTerm,
        normalizeSearchMatchText
    );
    // 3R-RECHERCHE-SANS-ACCENTS-F5: missed as written, a title is also
    // compared glued — « lhomme » and « a lhomme » to « À l'homme », « spider
    // man » typed « spiderman » — when an apostrophe or a hyphen is there.
    if (
        score !== null ||
        !(hasWordJoiner(value) || hasWordJoiner(searchTerm))
    ) {
        return score;
    }
    return scoreSearchTextForm(value, searchTerm, normalizeGluedSearchText);
}

function scoreSearchTextForm(
    value: string,
    searchTerm: string,
    normalize: (text: unknown) => string
): number | null {
    const searchText = normalize(searchTerm);
    const score = scoreNormalizedSearchText(normalize(value), searchText);
    if (
        score === 0 ||
        typeof value !== 'string' ||
        !searchText ||
        // The name is a piece of the title: missed by the whole title, it
        // can only be reached by a short first word, anchored to its start.
        (score === null && searchText.split(' ')[0].length > 2)
    ) {
        return score;
    }

    // A provider's language label is not part of the name the cards show
    // (window 5, 22 Nov 2026): "FR - Up (2009)" is found by "up", a short
    // first word staying anchored to the start of the name; and "FR - Le
    // Parrain (1972)" ranks as a name starting with "le parrain", above
    // "FR - Get Gotti : Le parrain doit tomber", which only contains it.
    const { name, language } = titleLanguageLabel(value);
    if (language === null) {
        return score;
    }
    const nameScore = scoreNormalizedSearchText(normalize(name), searchText);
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
