import type {
    KeptXtreamDetailAnswer,
    XtreamDetailAnswerKind,
    XtreamDetailAnswerWrite,
} from '@iptvnator/shared/interfaces';
import type { XtreamDetailsAnswerCache } from './xtream-details-request-guard';

/**
 * C145 d1 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
 * ect »): the sheets kept for the session are kept on disk too, so a sheet
 * opened again after a restart is drawn whole in its first frame — the
 * provider's answer and its TMDB merge — as it is within the session.
 */

interface SheetOnDisk {
    readonly kind: XtreamDetailAnswerKind;
    readonly playlistId: string;
    readonly itemId: string;
}

/** `xtreamDetailsAnswerKey` read back; Xtream ids hold no colon. */
export function parseXtreamDetailsAnswerKey(key: string): SheetOnDisk | null {
    const first = key.indexOf(':');
    const last = key.lastIndexOf(':');
    const kind = key.slice(0, first);
    if (first < 1 || last <= first + 1 || last === key.length - 1) return null;
    if (kind !== 'vod' && kind !== 'series') return null;
    return {
        kind,
        playlistId: key.slice(first + 1, last),
        itemId: key.slice(last + 1),
    };
}

/**
 * The cache, each change also kept on disk: a new value of `field` (never the
 * same one twice), and — for the answers — each opening of a kept sheet.
 * The page has no disk: its `keep` only hears of them. Without one, the cache
 * itself.
 */
export function keptOnDisk(
    cache: XtreamDetailsAnswerCache,
    keep: ((entry: XtreamDetailAnswerWrite) => void) | undefined,
    field: 'answer' | 'merge'
): XtreamDetailsAnswerCache {
    if (!keep) return cache;
    const write = (key: string, value?: string): void => {
        const sheet = parseXtreamDetailsAnswerKey(key);
        if (!sheet) return;
        keep(value === undefined ? sheet : { ...sheet, [field]: value });
    };
    return {
        get(key: string): string | undefined {
            const value = cache.get(key);
            if (value !== undefined && field === 'answer') write(key);
            return value;
        },
        peek: (key: string) => cache.peek(key),
        keys: () => cache.keys(),
        set(key: string, value: string): void {
            const before = cache.peek(key);
            cache.set(key, value);
            if (value !== before) write(key, value);
        },
        delete: (key: string) => cache.delete(key),
    };
}

/**
 * Puts the sheets read from disk (the most recent first) in the session's
 * cache, as opened before the session's own: never over one of these, which
 * stay the most recently opened, in their order. Takes the cache itself, not
 * its disk mirror: nothing read back is written again.
 */
export function restoreKeptValues(
    cache: XtreamDetailsAnswerCache,
    rows: readonly KeptXtreamDetailAnswer[],
    keyOf: (row: KeptXtreamDetailAnswer) => string,
    valueOf: (row: KeptXtreamDetailAnswer) => string | null
): void {
    const session = cache.keys();
    for (const row of [...rows].reverse()) {
        const key = keyOf(row);
        if (cache.peek(key) !== undefined) continue;
        const value = valueOf(row);
        if (value !== null) cache.set(key, value);
    }
    for (const key of session) cache.get(key);
}
