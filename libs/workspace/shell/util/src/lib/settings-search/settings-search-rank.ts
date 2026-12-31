import { searchTextForms } from '@iptvnator/shared/interfaces';

/**
 * Texts of one searchable item, by how strongly a hit counts: the visible
 * label first, then curated keywords, then supporting context (description,
 * section name).
 */
export interface SearchRankFields {
    readonly label: string;
    readonly keywords?: readonly string[];
    readonly context?: readonly string[];
}

const LABEL_WEIGHT = 12;
const KEYWORD_WEIGHT = 6;
const CONTEXT_WEIGHT = 2;
const LABEL_PHRASE_PREFIX_BONUS = 20;
const LABEL_PHRASE_BONUS = 8;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/**
 * Words that say nothing of a setting, folded: « couper le son » is « couper »
 * and « son » (which is the sound, never « his »: not here).
 */
const FILLERS = new Set(
    (
        'a au aux avec c ce ces cette d dans de des du en est et il j je l la ' +
        'le les leur m ma mes mon n ne on ou par pas pour qu quand que qui s ' +
        'sa ses sur t ta te tes ton tu un une y and for in my of or the to'
    ).split(' ')
);
/** Up to here a word is found inside many others: « son » in « personne ». */
const SHORT_TOKEN = 3;
/** A plural typed is cut to its singular from this length on. */
const PLURAL_LENGTH = 4;
/** One letter wrong is forgiven from the first length on, two from the second. */
const ONE_TYPO_LENGTH = 5;
const TWO_TYPOS_LENGTH = 8;

/**
 * 3R-FILTRES-SANS-ACCENTS-F5: lower case without accents, an apostrophe or
 * a hyphen read as a space (`searchTextForms`) — « episode » finds
 * « l’épisode », and the word still starts after the apostrophe, which the
 * score below reads. Not the filters' glued `foldSearchText`: « lépisode »
 * would start no word.
 */
function foldForRank(text: string): string {
    return searchTextForms(text).spaced;
}

/** The words of a folded text, fillers out while another word is left. */
function tellingWords(folded: string): string[] {
    const words = folded.split(/\s+/).filter(Boolean);
    const telling = words.filter((word) => !FILLERS.has(word));
    return telling.length > 0 ? telling : words;
}

/** Folded, whitespace-separated query tokens; empty for a blank query. */
export function tokenizeSearchQuery(query: string): string[] {
    return tellingWords(foldForRank(query));
}

/**
 * Relevance of `fields` for the query tokens; `0` means no match. Every
 * token must match somewhere (AND semantics), so adding a word narrows the
 * results. A hit at the start of a text beats a hit at a word start, which
 * beats a hit inside a word; the whole query as a label prefix wins
 * outright. `typos` also takes a word one or two letters away, for a query
 * that finds nothing as it is typed. Pure and locale-invariant (see
 * `foldForRank`).
 */
export function rankSearchMatch(
    tokens: readonly string[],
    fields: SearchRankFields,
    typos = false
): number {
    if (tokens.length === 0) {
        return 0;
    }

    const label = foldForRank(fields.label);
    const keywords = (fields.keywords ?? []).map(foldForRank);
    const context = (fields.context ?? []).map(foldForRank);
    const scoreToken = (token: string) =>
        Math.max(
            scoreText(label, token, LABEL_WEIGHT),
            ...keywords.map((text) => scoreText(text, token, KEYWORD_WEIGHT)),
            ...context.map((text) =>
                scoreText(
                    text,
                    token,
                    CONTEXT_WEIGHT,
                    token.length <= SHORT_TOKEN
                )
            )
        );

    let score = 0;
    const read: string[] = [];
    for (const token of tokens) {
        const form = scoreToken(token) > 0 ? token : singular(token);
        const tokenScore =
            scoreToken(form) ||
            (typos && nearAnyWord([label, ...keywords, ...context], token)
                ? 1
                : 0);
        if (tokenScore === 0) {
            return 0;
        }
        score += tokenScore;
        read.push(form);
    }

    const phrase = read.join(' ');
    const labelPhrase = tellingWords(label).join(' ');
    if (labelPhrase.startsWith(phrase)) {
        score += LABEL_PHRASE_PREFIX_BONUS;
    } else if (labelPhrase.includes(phrase)) {
        score += LABEL_PHRASE_BONUS;
    }

    return score;
}

/** « téléchargements » → « telechargement », « jeux » → « jeu ». */
function singular(token: string): string {
    return token.length >= PLURAL_LENGTH ? token.replace(/[sx]$/, '') : token;
}

function scoreText(
    text: string,
    token: string,
    weight: number,
    wordStartOnly = false
): number {
    const index = text.indexOf(token);
    if (index < 0) {
        return 0;
    }
    if (index === 0) {
        return weight * 3;
    }
    if (isWordStart(text, index)) {
        return weight * 2;
    }
    // A later occurrence may still start a word ("art" in "smart artplayer").
    let next = text.indexOf(token, index + 1);
    while (next >= 0) {
        if (isWordStart(text, next)) {
            return weight * 2;
        }
        next = text.indexOf(token, next + 1);
    }
    return wordStartOnly ? 0 : weight;
}

function isWordStart(text: string, index: number): boolean {
    return !LETTER_OR_DIGIT.test(text.charAt(index - 1));
}

/**
 * Whether a word of `texts`, or its beginning (the person still types), is
 * the token save one letter or two. Its first letter must be right.
 */
function nearAnyWord(texts: readonly string[], token: string): boolean {
    if (token.length < ONE_TYPO_LENGTH) {
        return false;
    }
    const allowed = token.length >= TWO_TYPOS_LENGTH ? 2 : 1;
    return texts.some((text) =>
        text
            .split(/[^\p{L}\p{N}]+/u)
            .some(
                (word) =>
                    word.charAt(0) === token.charAt(0) &&
                    word.length >= token.length - allowed &&
                    (typosBetween(word, token) <= allowed ||
                        typosBetween(word.slice(0, token.length), token) <=
                            allowed)
            )
    );
}

/** Letters added, missing, wrong or swapped with the next one. */
function typosBetween(a: string, b: string): number {
    let beforeLast: number[] = [];
    let last = Array.from({ length: b.length + 1 }, (_, column) => column);
    for (let row = 1; row <= a.length; row++) {
        const current = [row];
        for (let column = 1; column <= b.length; column++) {
            const same = a[row - 1] === b[column - 1];
            let cost = Math.min(
                last[column] + 1,
                current[column - 1] + 1,
                last[column - 1] + (same ? 0 : 1)
            );
            if (
                row > 1 &&
                column > 1 &&
                a[row - 1] === b[column - 2] &&
                a[row - 2] === b[column - 1]
            ) {
                cost = Math.min(cost, beforeLast[column - 2] + 1);
            }
            current.push(cost);
        }
        beforeLast = last;
        last = current;
    }
    return last[b.length];
}
