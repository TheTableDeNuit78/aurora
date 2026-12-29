import { foldSearchText } from './search-text-fold.util';

/**
 * 3R-FILTRES-PLI-LENTEUR-F5 — a list's texts folded once, not at each letter.
 * `foldSearchText` takes the accents, the apostrophes and the hyphens out
 * (3R-FILTRES-SANS-ACCENTS-F5): run on every row at every letter, it made the
 * filter of Hugo's 106 743 films 5.7 times slower than IPTVnator's
 * accent-keeping fold (83.9 ms a letter against 14.7; banc-liste-1334 on his
 * titles). Folded once per list instead, the rows are put end to end in one
 * string, each after a U+0000 that no typed term carries — so a term never
 * spans two rows — with where each row starts; a letter then only runs
 * `indexOf` along that string, jumping to the next row at each find: 2.8 ms
 * a letter on his films, 4.0 on his 154 200 titles against 19.4 for
 * IPTVnator, in 8.6 MB (a parallel array of folded titles: 8.3 ms, 36.4 MB;
 * banc-chaine-1424).
 */
export interface FoldedTextIndex {
    /** The rows' folded texts, end to end, each after the first behind a U+0000. */
    readonly text: string;
    /** Where each row's folded text starts in `text`. */
    readonly starts: Int32Array;
}

const ROW_SEPARATOR = '\u0000';
/** Rows folded between two looks at the clock while folding ahead. */
const ROWS_PER_SLICE = 512;

/** A list being folded, row after row, until `next` reaches its end. */
interface FoldedTextBuild {
    readonly folded: string[];
    readonly starts: Int32Array;
    next: number;
    at: number;
}

const startBuild = (count: number): FoldedTextBuild => ({
    folded: new Array<string>(count),
    starts: new Int32Array(count),
    next: 0,
    at: 0,
});

/** The text a row or a term is searched by; a U+0000 in it is dropped. */
const foldedWithoutSeparator = (
    value: string,
    fold: (text: string) => string = foldSearchText
): string => {
    const folded = fold(value);
    return folded.indexOf(ROW_SEPARATOR) < 0
        ? folded
        : folded.split(ROW_SEPARATOR).join('');
};

/**
 * Lays the build's rows, given folded, by slices of `ROWS_PER_SLICE` while
 * `goOn()` says so (asked after each slice); true once every row is laid.
 */
function foldRows(
    build: FoldedTextBuild,
    texts: { readonly length: number; text(row: number): string },
    goOn: () => boolean
): boolean {
    while (build.next < texts.length) {
        const end = Math.min(texts.length, build.next + ROWS_PER_SLICE);
        for (let row = build.next; row < end; row += 1) {
            const text = texts.text(row);
            build.folded[row] = text;
            build.starts[row] = build.at;
            build.at += text.length + 1;
        }
        build.next = end;
        if (!goOn()) {
            break;
        }
    }
    return build.next >= texts.length;
}

const finishBuild = (build: FoldedTextBuild): FoldedTextIndex => ({
    text: build.folded.join(ROW_SEPARATOR),
    starts: build.starts,
});

/** Folds each text once and lays them end to end (`FoldedTextIndex`). */
export function buildFoldedTextIndex(
    texts: readonly string[]
): FoldedTextIndex {
    const build = startBuild(texts.length);
    foldRows(
        build,
        {
            length: texts.length,
            text: (row) => foldedWithoutSeparator(texts[row]),
        },
        () => true
    );
    return finishBuild(build);
}

/**
 * The rows whose folded text holds `foldedTerm` (already folded, not blank),
 * in order, each once.
 */
export function rowsHoldingFoldedTerm(
    index: FoldedTextIndex,
    foldedTerm: string
): number[] {
    const { text, starts } = index;
    const rows: number[] = [];
    const count = starts.length;
    let from = 0;
    let row = 0;
    while (row < count) {
        const found = text.indexOf(foldedTerm, from);
        if (found < 0) {
            break;
        }
        while (row + 1 < count && starts[row + 1] <= found) {
            row += 1;
        }
        rows.push(row);
        row += 1;
        from = row < count ? starts[row] : text.length;
    }
    return rows;
}

interface IdleDeadlineLike {
    timeRemaining(): number;
}
type RequestIdle = (
    callback: (deadline: IdleDeadlineLike) => void,
    options?: { timeout: number }
) => unknown;

/**
 * The browser's `requestIdleCallback` (Chromium: the app on the PC, the
 * phone on Android), read at each use; none on Safari nor in jest: the list
 * is then folded at its first letter.
 */
const requestIdle = (): RequestIdle | undefined =>
    (globalThis as { requestIdleCallback?: RequestIdle }).requestIdleCallback;

/** A list folded at the latest this long after it was asked, busy or not. */
const IDLE_TIMEOUT_MS = 1000;

/**
 * A list to fold ahead: the list itself, or how to read it once the page is
 * idle — a `computed` not needed yet is then not worked out for it now.
 */
export type FoldedTextSource<T> = readonly T[] | (() => readonly T[]);

/** Lists waiting to be folded ahead, at most; an older one is dropped. */
const MAX_WAITING_LISTS = 2;

/** What a filter may do its own way (`createFoldedTextFilter`). */
export interface FoldedTextFilterOptions {
    /** How a row's text is folded: `foldSearchText` by default. */
    readonly fold?: (text: string) => string;
    /** How a term is folded: as the rows by default. */
    readonly foldTerm?: (term: string) => string;
    /** Lists kept waiting: `MAX_WAITING_LISTS` by default. */
    readonly waiting?: number;
}

/** A filter of lists by a typed term (`createFoldedTextFilter`). */
export interface FoldedTextFilter<T> {
    (items: readonly T[], term: string): readonly T[];
    /**
     * Folds a list ahead, by slices, while the page has nothing else to do
     * — so that the first letter typed on a long list does not pay for its
     * folding (97 ms on Hugo's films, banc-chaine-1424). Lists are folded in
     * the order asked, the last two kept; a list folded already, or asked
     * already, is left as it is.
     */
    prepare(source: FoldedTextSource<T>): void;
    /**
     * `to` takes the place of `from` with the same texts, row for row: what
     * was folded of the one, all of it or a part, serves the other.
     */
    follow(from: readonly T[], to: readonly T[]): void;
}

/**
 * A filter of lists by a typed term, through `foldSearchText` on both sides,
 * each list folded once: the index is kept for as long as the list itself
 * (a `WeakMap` on the array), so the list must be the same array from one
 * letter to the next — a signal's or a `computed`'s value. One filter per
 * reading of a row (`textOf`), made once, outside the components: its index
 * is the text that reading gives. A blank term keeps the whole list (the
 * same array).
 */
export function createFoldedTextFilter<T>(
    textOf: (item: T) => string,
    {
        fold = foldSearchText,
        foldTerm = fold,
        waiting: maxWaiting = MAX_WAITING_LISTS,
    }: FoldedTextFilterOptions = {}
): FoldedTextFilter<T> {
    const indexes = new WeakMap<readonly T[], FoldedTextIndex>();
    const builds = new WeakMap<readonly T[], FoldedTextBuild>();
    const textsOf = (items: readonly T[]) => ({
        length: items.length,
        text: (row: number) => foldedWithoutSeparator(textOf(items[row]), fold),
    });
    const waiting: FoldedTextSource<T>[] = [];
    let scheduled = false;

    const indexOf = (items: readonly T[]): FoldedTextIndex => {
        let index = indexes.get(items);
        if (!index) {
            const build = builds.get(items) ?? startBuild(items.length);
            foldRows(build, textsOf(items), () => true);
            index = finishBuild(build);
            indexes.set(items, index);
            builds.delete(items);
        }
        return index;
    };

    const hasTime = (deadline: IdleDeadlineLike) => () =>
        deadline.timeRemaining() > 1;

    const foldWhileIdle = (deadline: IdleDeadlineLike): void => {
        scheduled = false;
        while (waiting.length > 0) {
            const source = waiting[0];
            const items = typeof source === 'function' ? source() : source;
            if (items.length === 0 || indexes.has(items)) {
                waiting.shift();
                continue;
            }
            let build = builds.get(items);
            if (!build) {
                build = startBuild(items.length);
                builds.set(items, build);
            }
            if (!foldRows(build, textsOf(items), hasTime(deadline))) {
                break;
            }
            indexes.set(items, finishBuild(build));
            builds.delete(items);
            waiting.shift();
            if (!hasTime(deadline)()) {
                break;
            }
        }
        if (waiting.length > 0) {
            scheduleFolding();
        }
    };

    const scheduleFolding = (): void => {
        const idle = requestIdle();
        if (scheduled || !idle) {
            return;
        }
        scheduled = true;
        idle(foldWhileIdle, { timeout: IDLE_TIMEOUT_MS });
    };

    const filter = ((items: readonly T[], term: string): readonly T[] => {
        const folded = foldedWithoutSeparator(term.trim(), foldTerm);
        if (!folded || items.length === 0) {
            return items;
        }
        return rowsHoldingFoldedTerm(indexOf(items), folded).map(
            (row) => items[row]
        );
    }) as FoldedTextFilter<T>;
    filter.prepare = (source) => {
        // Without an idle callback nothing is kept waiting (no list held).
        if (
            !requestIdle() ||
            (typeof source !== 'function' &&
                (source.length === 0 || indexes.has(source)))
        ) {
            return;
        }
        if (!waiting.includes(source)) {
            waiting.push(source);
            if (waiting.length > maxWaiting) {
                waiting.shift();
            }
        }
        scheduleFolding();
    };
    filter.follow = (from, to) => {
        const index = indexes.get(from);
        const build = builds.get(from);
        if (index) {
            indexes.set(to, index);
        } else if (build) {
            // Moved, not shared: one list goes on filling it.
            builds.set(to, build);
            builds.delete(from);
        }
        const place = waiting.indexOf(from);
        if (place >= 0) {
            waiting[place] = to;
        }
    };
    return filter;
}
