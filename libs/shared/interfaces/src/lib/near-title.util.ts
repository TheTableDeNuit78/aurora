import { titleLanguageLabel } from './content-language.util';
import { searchTextForms } from './search-text-fold.util';

/**
 * Idea 115 (« Une faute de frappe ne cache plus le film »): what a term finds
 * once nothing holds it as typed — « intersteler », « star warz »,
 * « oppenhaimer ». A typo is a letter too many, forgotten, changed, or two
 * swapped.
 *
 * Counting them on every title is too long (153 344 on a large account): the
 * few that may be the one typed are found first by their `pieces`, which the
 * PC asks of its title index, or by `mayBe`, for a list held in memory.
 * Measured on that account, 200 typos drawn in its titles (23 Dec 2026): the
 * title is first 188 times, in the first six 199 times; 18 ms for half of
 * them, 48 ms for nine in ten.
 */

/** In a piece: any letter. No folded word holds it. */
const ANY_LETTER = '.';
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const DIGITS = '0123456789';
const SIGNS_REGEXP = /[^\p{L}\p{N}\p{M}]+/gu;
const NUMBER_REGEXP = /^\d+$/;
const YEAR_REGEXP = /^(19|20)\d\d$/;

/** A word shorter than this is not corrected, unless beside a longer one. */
const MIN_WORD = 4;
/** Up to this length, the index is asked for the corrections themselves. */
const SHORT_WORD = 6;
/** The last word may still be being typed from this length on. */
const MIN_STARTED_WORD = 5;
/** Little words a title may lack: « astérix et obélix » for « Astérix & Obélix ». */
const LITTLE_WORDS =
    ' a au aux d de del der des die du el en et i ii iii il in is l la las le les los n o of on ou s the to un una und une y ';

/** The start of a longer word, less sure than the word whole. */
const STARTED_WORD_COST = 0.5;
/** The first letter is rarely the wrong one: « ramboo », Rambo before Bamboo. */
const FIRST_LETTER_COST = 0.25;
const LACKING_WORD_COST = 1;
/** Beyond the best title found, one more typo is another title. */
const TYPOS_BEYOND_BEST = 1;

export interface NearTitleScore {
    readonly typos: number;
    /** The words of the title that were not typed, its year apart. */
    readonly extraWords: number;
}

export interface NearTitleRound {
    /** For each group, one piece at least is in every title looked for. */
    readonly pieces: readonly (readonly string[])[];
    /** The same question, asked of a title in memory, already folded. */
    readonly mayBe: (folded: string) => boolean;
    /** Null for a title that is not the one typed. */
    readonly scoreOf: (title: string) => NearTitleScore | null;
}

const wordsOf = (folded: string): string[] =>
    folded.replace(SIGNS_REGEXP, ' ').trim().split(' ').filter(Boolean);

function typosAllowed(word: string): number {
    if (word.length < MIN_WORD || NUMBER_REGEXP.test(word)) return 0;
    if (word.length < 8) return 1;
    return word.length < 11 ? 2 : 3;
}

/**
 * One typo in a short word: a long end of it is intact, or the typo is in
 * between, where each correction is a piece.
 */
function piecesOfShortWord(word: string): string[] {
    const cut = word.length >= SHORT_WORD ? 2 : 1;
    const ends = [word.slice(0, -cut), word.slice(cut)];
    const pieces = new Set(ends);
    const add = (piece: string) => {
        if (piece.length >= 3 && !ends.some((end) => piece.includes(end)))
            pieces.add(piece);
    };
    for (let at = 1; at < word.length; at += 1) {
        const head = word.slice(0, at);
        const tail = word.slice(at + 1);
        add(head + tail);
        add(word.slice(0, at - 1) + word[at] + word[at - 1] + tail);
        add(head + ANY_LETTER + tail);
        add(head + ANY_LETTER + word.slice(at));
    }
    return [...pieces];
}

function piecesOf(word: string, typos: number): string[] {
    if (typos > 1) {
        // Three letters side by side, again and again: one of them is nearly
        // always intact (not « abcdefgh » with its « b » and its « f » wrong).
        const pieces = new Set<string>();
        for (let at = 0; at + 3 <= word.length; at += 3)
            pieces.add(word.slice(at, at + 3));
        return [...pieces.add(word.slice(-3))];
    }
    if (word.length <= SHORT_WORD) return piecesOfShortWord(word);
    // Its halves, a letter apart: one is intact, even around two swapped.
    const half = Math.floor(word.length / 2);
    return [word.slice(0, half), word.slice(half + 1)];
}

/** Each piece as the index is asked for it: it knows no « any letter ». */
function withEachLetter(pieces: readonly string[], word: string): string[] {
    const letters = /\d/.test(word) ? LETTERS + DIGITS : LETTERS;
    const asked: string[] = [];
    for (const piece of pieces) {
        if (!piece.includes(ANY_LETTER)) asked.push(piece);
        else
            for (const letter of letters)
                asked.push(piece.replace(ANY_LETTER, letter));
    }
    return asked;
}

/** The typos between a word typed and a title's, `Infinity` beyond `max`. */
function typosBetween(
    typed: string,
    word: string,
    max: number
): { readonly whole: number; readonly started: number } {
    const beyond = { whole: Infinity, started: Infinity };
    // Most words end here: each typed letter the word lacks is a typo.
    let lacking = 0;
    for (const letter of typed) {
        if (!word.includes(letter)) lacking += 1;
        if (lacking > max) return beyond;
    }
    let beforeLast: number[] = [];
    let last = Array.from({ length: word.length + 1 }, (_, at) => at);
    for (let i = 1; i <= typed.length; i += 1) {
        const row = [i];
        let best = i;
        for (let j = 1; j <= word.length; j += 1) {
            const same = typed[i - 1] === word[j - 1];
            let typos = Math.min(
                last[j] + 1,
                row[j - 1] + 1,
                last[j - 1] + (same ? 0 : 1)
            );
            if (
                i > 1 &&
                j > 1 &&
                typed[i - 1] === word[j - 2] &&
                typed[i - 2] === word[j - 1]
            )
                typos = Math.min(typos, beforeLast[j - 2] + 1);
            row[j] = typos;
            if (typos < best) best = typos;
        }
        if (best > max) return beyond;
        beforeLast = last;
        last = row;
    }
    const upTo = (typos: number) => (typos > max ? Infinity : typos);
    return {
        whole: upTo(last[word.length]),
        started: upTo(Math.min(...last)),
    };
}

interface TypedWord {
    readonly word: string;
    readonly typos: number;
    readonly mayLack: boolean;
    readonly mayBeStarted: boolean;
}

/**
 * What a typed word costs a title of these words, alone or two as one
 * (« starwars », « spidermann », « lhommme »).
 */
function costOf(
    { word, typos, mayLack, mayBeStarted }: TypedWord,
    own: readonly string[]
): number {
    let cost = mayLack ? LACKING_WORD_COST : Infinity;
    const compare = (other: string, started: boolean) => {
        if (other === word) cost = 0;
        if (typos === 0 || cost === 0) return;
        const between = typosBetween(word, other, typos);
        cost = Math.min(
            cost,
            Math.min(
                between.whole,
                started ? between.started + STARTED_WORD_COST : Infinity
            ) + (other[0] === word[0] ? 0 : FIRST_LETTER_COST)
        );
    };
    const isNear = (length: number) => Math.abs(length - word.length) <= typos;
    own.forEach((other, at) => {
        if (
            isNear(other.length) ||
            (mayBeStarted && other.length > word.length)
        )
            compare(other, mayBeStarted);
        const next = own[at + 1];
        if (next && isNear(other.length + next.length))
            compare(other + next, false);
    });
    return cost;
}

function createScore(
    words: readonly TypedWord[]
): (title: string) => NearTitleScore | null {
    // The longest one first: it leaves most titles out.
    const typed = [...words].sort((a, b) => b.word.length - a.word.length);
    return (title) => {
        const own = wordsOf(
            searchTextForms(titleLanguageLabel(title).name).spaced
        );
        let typos = 0;
        for (const word of typed) {
            typos += costOf(word, own);
            if (typos === Infinity) return null;
        }
        const named = own.filter((word) => !YEAR_REGEXP.test(word));
        return {
            typos,
            extraWords: Math.max(0, named.length - typed.length),
        };
    };
}

function createRound(words: readonly string[], most: number): NearTitleRound {
    const typosOf = (word: string) => Math.min(most, typosAllowed(word));
    const corrected = words.filter((word) => typosAllowed(word) > 0);
    // The longest words find the fewest titles; the others are judged on
    // these. Without any, the longest one alone.
    const long = corrected.filter((word) => word.length > SHORT_WORD);
    const asked = long.length
        ? long
        : [corrected.reduce((a, b) => (b.length > a.length ? b : a))];
    const patterns = asked.map((word) => piecesOf(word, typosOf(word)));
    const regexps = patterns.map((pieces) => new RegExp(pieces.join('|')));
    return {
        pieces: patterns.map((pieces, at) => withEachLetter(pieces, asked[at])),
        mayBe: (folded) => regexps.every((regexp) => regexp.test(folded)),
        scoreOf: createScore(
            words.map((word, at) => ({
                word,
                typos:
                    word.length === MIN_WORD - 1 && !NUMBER_REGEXP.test(word)
                        ? 1
                        : typosOf(word),
                mayLack:
                    LITTLE_WORDS.includes(` ${word} `) ||
                    NUMBER_REGEXP.test(word),
                mayBeStarted:
                    at === words.length - 1 && word.length >= MIN_STARTED_WORD,
            }))
        ),
    };
}

/**
 * The rounds of a search nothing answered as typed, the next one only when
 * the one before finds nothing: a typo a word, then up to three in a long
 * one. None for a term without a word of four letters.
 */
export function nearTitleRounds(term: string): readonly NearTitleRound[] {
    const words = wordsOf(searchTextForms(term).spaced);
    const most = Math.max(0, ...words.map(typosAllowed));
    if (most === 0) return [];
    return (most > 1 ? [1, most] : [1]).map((typos) =>
        createRound(words, typos)
    );
}

/** `scores` with this one, unless `key` has a nearer one already. */
export function keepNearest<K>(
    scores: Map<K, NearTitleScore>,
    key: K,
    score: NearTitleScore | null | undefined
): void {
    const known = scores.get(key);
    if (score && (!known || score.typos < known.typos)) scores.set(key, score);
}

/**
 * The rows nearest to what was typed: the fewest typos, then the fewest words
 * not typed, then their own order. A row without a score is left out.
 */
export function nearestTitles<T>(
    rows: readonly T[],
    scoreOf: (row: T) => NearTitleScore | null | undefined
): T[] {
    const scored: (NearTitleScore & { row: T; at: number })[] = [];
    rows.forEach((row, at) => {
        const score = scoreOf(row);
        if (score) scored.push({ row, at, ...score });
    });
    const best = scored.reduce(
        (least, { typos }) => Math.min(least, typos),
        Infinity
    );
    return scored
        .filter(({ typos }) => typos < best + TYPOS_BEYOND_BEST)
        .sort(
            (a, b) =>
                a.typos - b.typos || a.extraWords - b.extraWords || a.at - b.at
        )
        .map(({ row }) => row);
}
