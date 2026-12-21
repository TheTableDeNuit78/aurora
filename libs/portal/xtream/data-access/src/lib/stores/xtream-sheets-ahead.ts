import type { XtreamDetailsAnswerCache } from './xtream-details-request-guard';

/**
 * C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
 * ect »): what a card's sheet asked ahead brings — the provider's answer, its
 * TMDB merge — is kept apart, in memory only. Resting the pointer on a whole
 * grid never pushes out a sheet opened before (drawn whole since d1), and
 * never writes on disk; opening a sheet asked ahead moves it among the opened
 * ones, on disk too, as if it had been opened that way.
 */

/** Sheets asked ahead at most, and their characters (UTF-16 units). */
export const XTREAM_SHEETS_AHEAD = 24;
export const XTREAM_SHEET_ANSWERS_AHEAD_CHARS = 4_000_000;
export const XTREAM_SHEET_MERGES_AHEAD_CHARS = 1_000_000;

/**
 * The opened sheets, as an opening reads them: a sheet asked ahead is taken
 * in when it opens. One asked ahead is always newer than its opened copy —
 * each write of an opened sheet drops it.
 */
export function withSheetsAhead(
    opened: XtreamDetailsAnswerCache,
    ahead: XtreamDetailsAnswerCache
): XtreamDetailsAnswerCache {
    return {
        get(key: string): string | undefined {
            const value = ahead.peek(key);
            if (value === undefined) return opened.get(key);
            ahead.delete(key);
            opened.set(key, value);
            return value;
        },
        peek: (key: string) => ahead.peek(key) ?? opened.peek(key),
        keys: () => opened.keys(),
        set(key: string, value: string): void {
            ahead.delete(key);
            opened.set(key, value);
        },
        delete(key: string): void {
            ahead.delete(key);
            opened.delete(key);
        },
    };
}

/**
 * The same sheets as one asked ahead reads and keeps them: its own, else an
 * opened one, left in its place; what it keeps stays ahead.
 */
export function sheetsAheadView(
    opened: XtreamDetailsAnswerCache,
    ahead: XtreamDetailsAnswerCache
): XtreamDetailsAnswerCache {
    return {
        get: (key: string) => ahead.get(key) ?? opened.peek(key),
        peek: (key: string) => ahead.peek(key) ?? opened.peek(key),
        keys: () => ahead.keys(),
        set: (key: string, value: string) => ahead.set(key, value),
        delete: (key: string) => ahead.delete(key),
    };
}
