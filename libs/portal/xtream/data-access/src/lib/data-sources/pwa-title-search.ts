import {
    createSearchTitleMatcher,
    createShortTermRank,
    titleLanguageLabel,
    type Steps,
} from '@iptvnator/shared/interfaces';
import {
    foldTitleLetters,
    normalizeGluedSearchText,
    normalizeSearchMatchText,
    scoreFoldedTitle,
} from '@iptvnator/shared/interfaces/title-search';
import type { XtreamCachedContentItem } from './pwa-cached-content';

/**
 * 3.47 (Hugo, 23 Dec 2026 at 03:13, on his phone: « Je copie-colle les titres
 * que tu m'as donnés directement, il prend longtemps avant de trouver le film
 * associé » ; « je ne trouve pas les 3 français »): the search of the lists
 * this device holds. It read the term as one block, its signs included —
 * « mission impossible » never met « Mission : Impossible » — and folded the
 * whole catalog again at each search. Now the PC's rule, word by word
 * (`title-search.util`), on titles folded once a list; the best ones first.
 *
 * Loaded with the first list, never at startup. Its lists are folded ahead
 * and follow a sheet that tells more of a title (5-TEL-RECHERCHE-REPLIE-TOUT-F8).
 */
export type TitledRow = Pick<
    XtreamCachedContentItem,
    'name' | 'title' | 'stream_display_name'
>;

/**
 * Each title of a list folded and, when gluing its words changes it, its glued
 * form on a second line (« l homme », « lhomme »): the folds make no newline.
 * The lists are replaced, never changed in place: a new one folds anew,
 * unless it holds the same titles (`followTitles`).
 */
interface FoldedList {
    /** Row for row; undefined, a title nothing has folded yet. */
    readonly lines: (string | undefined)[];
    /** The rows folded for good, from the first on. */
    done: number;
    /** Every row, in order, whose folded title holds this word. */
    holding?: { readonly word: string; readonly rows: readonly number[] };
}
const foldedLists = new WeakMap<readonly TitledRow[], FoldedList>();

/** A joiner inside a word; « FR - Up » has none, as most titles. */
const INNER_JOINER_REGEXP = /[^\s]['’‘ʼ`´\-‐‑][^\s]/;
const EACH_JOINER_REGEXP = /['’‘ʼ`´\-‐‑]/g;
const BEYOND_ASCII_REGEXP = /[^ -~]/;
const TITLES_AT_ONCE = 200;
/**
 * What a search works at once: a touch, the next letter go in between. Half an
 * image: a finger lifted in a slice of 40 ms waited for all of it.
 */
const SEARCH_SLICE_MS = 8;
/** A list folded at the latest this long after it was asked, busy or not. */
const IDLE_TIMEOUT_MS = 1000;
/** The scores of words found apart, not as the one phrase typed. */
const WORDS_APART_SCORES: ReadonlySet<number> = new Set([30, 50]);
/** The term as one block, anywhere: found last (the rule of before 3.47). */
const ANYWHERE_SCORE = 60;
/** « Up », « M6 »: anywhere, two letters are in every other title. */
const ANYWHERE_MIN_LENGTH = 3;

export const titleOf = (row: TitledRow): string =>
    row.name || row.title || row.stream_display_name || '';

/**
 * The next task, the image in its turn. The browser's own where it has them:
 * from the fifth in a row on, a timer waits 4 ms. Not `scheduler.yield`: what
 * follows it goes before the image.
 */
const nextTask = (): Promise<void> =>
    new Promise((resolve) => {
        const { scheduler } = globalThis as {
            scheduler?: { postTask?: (run: () => void) => unknown };
        };
        if (scheduler?.postTask) scheduler.postTask(() => resolve());
        else setTimeout(resolve, 0);
    });

/** A hidden page draws no image: the search waits no longer than this. */
const IMAGE_AT_MOST_MS = 50;

/** Once the image on its way is shown. */
const afterImage = (): Promise<void> =>
    new Promise((resolve) => {
        const late = setTimeout(resolve, IMAGE_AT_MOST_MS);
        requestAnimationFrame(() => {
            clearTimeout(late);
            setTimeout(resolve, 0);
        });
    });

/**
 * 5-TEL-TAPER-RECHERCHE-ATTENTE-F5: one search of the page, its lists one
 * after the other, never longer than `SEARCH_SLICE_MS` at once. `signal`: the
 * next letter is typed, this search stops at its next turn.
 */
export class SearchTurn {
    private end = performance.now() + SEARCH_SLICE_MS;

    constructor(readonly signal?: AbortSignal) {}

    /**
     * Before any title is read, when a letter may stop it: the image of the one
     * just typed comes first, or it waits for the first slice.
     */
    async start(): Promise<void> {
        if (!this.signal) return;
        await afterImage();
        this.signal.throwIfAborted();
        this.end = performance.now() + SEARCH_SLICE_MS;
    }

    isOver(): boolean {
        return performance.now() >= this.end;
    }

    async next(): Promise<void> {
        await nextTask();
        this.signal?.throwIfAborted();
        this.end = performance.now() + SEARCH_SLICE_MS;
    }

    /** A rule on what was found, its steps in this search's turns. */
    async run<T>(steps: Steps<T>): Promise<T> {
        for (;;) {
            const step = steps.next();
            if (step.done) return step.value;
            if (this.isOver()) await this.next();
        }
    }
}

function foldTitle(title: string): string {
    const text = normalizeSearchMatchText(title);
    if (!INNER_JOINER_REGEXP.test(title)) return text;
    const glued = normalizeGluedSearchText(title);
    return glued === text ? text : `${text}\n${glued}`;
}

function foldedListOf(rows: readonly TitledRow[]): FoldedList {
    let list = foldedLists.get(rows);
    if (!list) {
        list = { lines: new Array<string | undefined>(rows.length), done: 0 };
        foldedLists.set(rows, list);
    }
    return list;
}

/** Folds what is left of a list while `mayGoOn`; true once all of it is. */
function foldSome(rows: readonly TitledRow[], mayGoOn: () => boolean): boolean {
    const list = foldedListOf(rows);
    while (list.done < rows.length) {
        const end = Math.min(list.done + TITLES_AT_ONCE, rows.length);
        for (; list.done < end; list.done += 1) {
            list.lines[list.done] ??= foldTitle(titleOf(rows[list.done]));
        }
        if (!mayGoOn()) break;
    }
    return list.done >= rows.length;
}

/** The folded titles of a list, `sliceMs` of folding at a time. */
export async function foldList(
    rows: readonly TitledRow[],
    sliceMs = SEARCH_SLICE_MS
): Promise<readonly string[]> {
    for (;;) {
        const sliceEnd = performance.now() + sliceMs;
        if (foldSome(rows, () => performance.now() < sliceEnd)) {
            return foldedListOf(rows).lines as string[];
        }
        await nextTask();
    }
}

type RequestIdle = (
    run: (deadline: { timeRemaining(): number }) => void,
    options: { timeout: number }
) => unknown;

const requestIdle = (): RequestIdle | undefined =>
    (globalThis as { requestIdleCallback?: RequestIdle }).requestIdleCallback;

/** Lists to fold ahead, the page idle. */
const waiting: (readonly TitledRow[])[] = [];
let scheduled = false;

function foldWhileIdle(deadline: { timeRemaining(): number }): void {
    scheduled = false;
    const hasTime = () => deadline.timeRemaining() > 1;
    do {
        if (waiting.length === 0) return;
        if (foldSome(waiting[0], hasTime)) waiting.shift();
    } while (hasTime());
    scheduleFolding();
}

function scheduleFolding(): void {
    const idle = requestIdle();
    if (scheduled || !idle || waiting.length === 0) return;
    scheduled = true;
    idle(foldWhileIdle, { timeout: IDLE_TIMEOUT_MS });
}

/**
 * Folds a list before the first term: a pasted title no longer waits. In a
 * browser that never says it is idle, the first search folds it.
 */
export function prepareTitles(rows: readonly TitledRow[] | undefined): void {
    if (!rows?.length || !requestIdle() || waiting.includes(rows)) return;
    if (foldedLists.get(rows)?.done === rows.length) return;
    waiting.push(rows);
    scheduleFolding();
}

/** `to` replaces `from` with the same titles, row for row. */
export function followTitles(
    from: readonly TitledRow[],
    to: readonly TitledRow[]
): void {
    const folded = foldedLists.get(from);
    if (folded) foldedLists.set(to, folded);
    const place = waiting.indexOf(from);
    if (place >= 0) waiting[place] = to;
}

/**
 * Whether a title, folded, may hold this folded word in either of its forms;
 * never false for one that does. Most titles are only lower-cased. `bare`:
 * the word without « ʼ », the one joiner that is a letter too.
 */
function mayHold(title: string, word: string, bare: string): boolean {
    if (title.toLowerCase().includes(word)) return true;
    return (
        (BEYOND_ASCII_REGEXP.test(title) || INNER_JOINER_REGEXP.test(title)) &&
        foldTitleLetters(title.replace(EACH_JOINER_REGEXP, '')).includes(bare)
    );
}

/**
 * The folded titles of a list, for a search of these words. Of a list the
 * idle page has yet to fold, only those that may hold one: the app just
 * opened, the first search no longer waits for the whole catalog to fold
 * (5-TEL-1RE-RECHERCHE-PLIE-TOUS-LES-NOMS-F7). What it folds stays folded.
 */
async function linesHolding(
    words: readonly string[],
    rows: readonly TitledRow[],
    turn: SearchTurn
): Promise<readonly (string | undefined)[]> {
    const { lines, done } = foldedListOf(rows);
    if (!requestIdle() || done === rows.length) return foldList(rows);
    const sought = words.map((word) => ({
        word,
        bare: word.replace(EACH_JOINER_REGEXP, ''),
    }));
    for (let at = 0; at < rows.length; at += 1) {
        if (at % TITLES_AT_ONCE === 0 && turn.isOver()) await turn.next();
        if (lines[at] !== undefined) continue;
        const title = titleOf(rows[at]);
        if (sought.some(({ word, bare }) => mayHold(title, word, bare))) {
            lines[at] = foldTitle(title);
        }
    }
    return lines;
}

/** The term in one of its two forms, and what a title must hold to be judged. */
interface TypedForm {
    readonly text: string;
    readonly words: readonly string[];
    readonly longestWord: string;
    /**
     * One letter starts a word of almost every title (« A&E » found 22,182 of
     * Hugo's 154,898; the PC's index and its first 50 hide it there): typed
     * alone, it must be a word of the title. The last one, after a real word,
     * may only start it: « reckoning m », still being typed.
     */
    readonly loneLetters: readonly RegExp[];
}

function typedForm(text: string): TypedForm {
    const words = text.split(' ');
    const longestWord = words.reduce((longest, word) =>
        word.length > longest.length ? word : longest
    );
    const loneLetters: RegExp[] = [];
    words.forEach((word, at) => {
        if (word.length !== 1) return;
        const stillTyped =
            at === words.length - 1 &&
            longestWord.length >= 3 &&
            /\p{L}/u.test(word);
        loneLetters.push(
            new RegExp(`(?:^|\\s)${word}${stillTyped ? '' : '(?:\\s|$)'}`)
        );
    });
    return { text, words, longestWord, loneLetters };
}

const holdsLoneLetters = (line: string, form: TypedForm): boolean =>
    form.loneLetters.every((letter) => letter.test(line));

/** Whether a folded title can be found by this form: a few hundred are. */
const isCandidate = (line: string, form: TypedForm): boolean =>
    line.includes(form.longestWord) &&
    (line.includes(form.text) || holdsLoneLetters(line, form));

function scoreForm(
    text: string,
    form: TypedForm,
    foldedName: () => string | null
): number | null {
    const score = scoreFoldedTitle(text, form.text, foldedName);
    return score !== null &&
        WORDS_APART_SCORES.has(score) &&
        !holdsLoneLetters(text, form)
        ? null
        : score;
}

/** The folded length of each language label met: a few hundred in a catalog. */
const foldedLabelLengths = new Map<string, number>();

/** A folded title from its name on, its language label aside; null without. */
function foldedNameOf(title: string, text: string): string | null {
    const { name, language } = titleLanguageLabel(title);
    if (language === null) return null;
    const label = title.slice(0, title.lastIndexOf(name));
    let length = foldedLabelLengths.get(label);
    if (length === undefined) {
        length = normalizeSearchMatchText(label).length;
        if (foldedLabelLengths.size >= 10_000) foldedLabelLengths.clear();
        foldedLabelLengths.set(label, length);
    }
    return length === 0 ? text : text.slice(length + 1);
}

function gluedNameOf(title: string): string | null {
    const { name, language } = titleLanguageLabel(title);
    return language === null ? null : normalizeGluedSearchText(name);
}

/**
 * Idea 117 (« M6 »), over what every list found: two letters are the start of
 * a name, the whole word first. The rows as they are for a longer term.
 * In slices, as the search: two letters find thousands of titles.
 */
export async function rankTwoLetters<T extends TitledRow>(
    rows: T[],
    term: string,
    turn = new SearchTurn()
): Promise<T[]> {
    const rankOf = createShortTermRank(term);
    if (!rankOf) return rows;
    const ranked: [T[], T[]] = [[], []];
    for (let at = 0; at < rows.length; at += 1) {
        if (at % TITLES_AT_ONCE === 0 && turn.isOver()) await turn.next();
        const rank = rankOf(titleOf(rows[at]));
        if (rank !== null) ranked[rank].push(rows[at]);
    }
    return ranked[0].concat(ranked[1]);
}

/**
 * The rows that may hold what is typed, when the last word searched in this
 * list says it: a title without « ince » has no « incep ». Every title found
 * holds each word of one of the two forms.
 */
function rowsHolding(
    { holding }: FoldedList,
    forms: readonly TypedForm[]
): readonly number[] | undefined {
    return holding &&
        forms.every(({ words }) =>
            words.some((word) => word.includes(holding.word))
        )
        ? holding.rows
        : undefined;
}

/** The rows the term finds, the best first, the list's order among equals. */
export async function searchTitles<T extends TitledRow>(
    rows: readonly T[],
    term: string,
    turn = new SearchTurn()
): Promise<T[]> {
    const typed = typedForm(normalizeSearchMatchText(term));
    if (!typed.text) return [];
    const typedGlued = typedForm(normalizeGluedSearchText(term));
    const holdsAsTyped = createSearchTitleMatcher(term);
    const list = foldedListOf(rows);
    const word = typed.longestWord;
    const isOneWord = word === typedGlued.longestWord;
    // Those rows are folded: what they hold was read there.
    const held = rowsHolding(list, [typed, typedGlued]);
    const folded = held
        ? list.lines
        : await linesHolding(
              isOneWord ? [word] : [word, typedGlued.longestWord],
              rows,
              turn
          );
    // Kept for the next letter: all the rows that hold this word.
    const holders =
        isOneWord && (!held || word.includes(list.holding?.word ?? ''))
            ? ([] as number[])
            : null;

    const scoreOf = (line: string, row: T): number | null => {
        const [text, glued = text] = line.split('\n');
        const score =
            scoreForm(text, typed, () => foldedNameOf(titleOf(row), text)) ??
            (glued === text && typedGlued.text === typed.text
                ? null
                : scoreForm(glued, typedGlued, () =>
                      gluedNameOf(titleOf(row))
                  ));
        if (score !== null) return score;
        return typed.text.length >= ANYWHERE_MIN_LENGTH &&
            (line.includes(typed.text) || line.includes(typedGlued.text)) &&
            (typed.loneLetters.length === 0 || holdsAsTyped(titleOf(row)))
            ? ANYWHERE_SCORE
            : null;
    };

    const found = new Map<number, T[]>();
    const count = held?.length ?? rows.length;
    for (let next = 0; next < count; next += 1) {
        if (next % TITLES_AT_ONCE === 0 && turn.isOver()) await turn.next();
        const at = held ? held[next] : next;
        const line = folded[at];
        if (line === undefined) continue;
        if (holders && line.includes(word)) holders.push(at);
        if (!isCandidate(line, typed) && !isCandidate(line, typedGlued)) {
            continue;
        }
        const score = scoreOf(line, rows[at]);
        if (score === null) continue;
        const equals = found.get(score);
        if (equals) equals.push(rows[at]);
        else found.set(score, [rows[at]]);
    }
    if (holders) list.holding = { word, rows: holders };
    return [...found.keys()]
        .sort((a, b) => a - b)
        .reduce<T[]>((all, score) => all.concat(found.get(score) ?? []), []);
}
