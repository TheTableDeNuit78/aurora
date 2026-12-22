/**
 * Pure text helpers for the account's content search (`searchContent`) and
 * its ranking. Everything here is side-effect free and independent of
 * drizzle so it can be unit tested without database mocks; the SQL condition
 * builders that consume these helpers live in `content.operations.ts`. (The
 * search across every account — its title-index, FTS and M3U payload
 * helpers — left the app: R3, C215 a.)
 */
import { titleLanguageLabel } from '@iptvnator/shared/interfaces';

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
export function normalizeSearchMatchText(value: unknown): string {
    return typeof value === 'string'
        ? value
              .normalize('NFKD')
              .replace(/[\u0300-\u036f]/g, '')
              .toLowerCase()
              .replace(/[^\p{L}\p{N}]+/gu, ' ')
              .trim()
              .replace(/\s+/g, ' ')
        : '';
}

function normalizeSqlSearchText(value: unknown): string {
    return typeof value === 'string'
        ? value
              .toLowerCase()
              // Re-compose first so canonically equivalent spellings of the
              // query produce one token: a decomposed "e" + U+0301 would
              // otherwise lose its accent below and stop matching a stored
              // precomposed "é". Same rule as `foldSearchText`.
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
 * (`remove_diacritics`), which LIKE cannot.
 */
export function buildContentTitleFtsTokenMatchQuery(
    tokens: readonly string[]
): string {
    return buildFtsMatchQueryFromTokenGroups([[...tokens]]);
}

function buildFtsMatchQueryFromTokenGroups(groups: string[][]): string {
    return groups
        .map((tokens) => {
            const quotedTokens = tokens
                .filter((token) => token.length >= 3)
                .map((token) => `"${token.replace(/"/g, '""')}"`);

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
 */
export function buildLabelledTitleFtsMatchQuery(searchTerm: string): string {
    const firstGroup = getLabelledFirstTokenGroup(searchTerm);
    if (!firstGroup) {
        return '';
    }

    const phrases = [
        ...new Set(
            firstGroup.flatMap((token) =>
                LANGUAGE_LABEL_SEPARATORS.map(
                    (separator) => `${separator}${token}`
                )
            )
        ),
    ]
        .filter((phrase) => phrase.length >= MIN_COMPOUND_WORD_LENGTH)
        .map((phrase) => `"${phrase.replace(/"/g, '""')}"`);
    if (phrases.length === 0) {
        return '';
    }

    const head =
        phrases.length === 1 ? phrases[0] : `(${phrases.join(' OR ')})`;
    const rest = buildFtsMatchQueryFromTokenGroups(
        getSqlSearchTokenGroups(searchTerm).slice(1)
    );
    return rest ? `${head} AND ${rest}` : head;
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

/**
 * Whitespace-delimited words from the raw search term that still contain
 * internal punctuation after trimming their edges — e.g. `a&e`, `x-men`,
 * `l'équipe`. Tokenization splits these into (often 1-letter) fragments
 * whose short-token handling anchors the search to the title start, so the
 * intact word is preserved as an additional exact-substring search unit
 * (issue #1161: "A&E" not finding "US: A&E").
 */
export function getCompoundSearchWords(value: unknown): string[] {
    if (typeof value !== 'string') {
        return [];
    }

    const words = new Set<string>();
    for (const rawWord of value.split(/\s+/)) {
        const word = rawWord.replace(WORD_EDGE_PUNCTUATION_REGEXP, '');
        if (
            word.length < MIN_COMPOUND_WORD_LENGTH ||
            !INNER_PUNCTUATION_REGEXP.test(word)
        ) {
            continue;
        }
        words.add(word);
    }

    return [...words];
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
    const searchText = normalizeSearchMatchText(searchTerm);
    const score = scoreNormalizedSearchText(
        normalizeSearchMatchText(value),
        searchText
    );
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
    const nameScore = scoreNormalizedSearchText(
        normalizeSearchMatchText(name),
        searchText
    );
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
