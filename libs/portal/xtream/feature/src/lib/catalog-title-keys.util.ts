import {
    NormalizedTitleKeys,
    normalizeTitleKeys,
} from '@iptvnator/shared/interfaces';

/** Catalog rows vary by source (API vs DB) — fields are read structurally */
export type CatalogStream = object;

export function field(stream: CatalogStream, key: string): unknown {
    return (stream as Record<string, unknown>)[key];
}

export function streamTitle(stream: CatalogStream): string {
    const title = field(stream, 'name') ?? field(stream, 'title');
    return typeof title === 'string' ? title : '';
}

/**
 * Each catalog's title keys, normalized once (C145 d, 26 Nov 2026). The
 * Similar and saga rails of a sheet walk the whole catalog; normalizing
 * every title again took 41 ms of a reopened film's first image on Hugo's
 * provider (Chromium trace of 26 Nov at 03:58: `similarItems`), now that
 * the sheet opens with its TMDB part. A walk fills the keys it reads; a new
 * catalog array starts over. `warmed`: how far the idle warm-up went.
 */
export interface CatalogTitleKeys {
    readonly keys: (NormalizedTitleKeys | undefined)[];
    /**
     * Each key, exact or base → its rows among the first `warmed`, in the
     * catalog's order. Kept too (23 Dec 2026): walking Hugo's 106,174 films
     * for the Similar rail took 14 ms of a kept sheet's first image, and each
     * actor's page built an index of them all, 50 to 70 ms.
     */
    readonly rows: Map<string, number | number[]>;
    warmed: number;
}

const catalogTitleKeys = new WeakMap<
    readonly CatalogStream[],
    CatalogTitleKeys
>();

export function titleKeysOf(
    streams: readonly CatalogStream[]
): CatalogTitleKeys {
    let kept = catalogTitleKeys.get(streams);
    if (!kept) {
        kept = {
            keys: new Array(streams.length),
            rows: new Map(),
            warmed: 0,
        };
        catalogTitleKeys.set(streams, kept);
    }
    return kept;
}

export function titleKeysAt(
    streams: readonly CatalogStream[],
    kept: CatalogTitleKeys,
    index: number
): NormalizedTitleKeys {
    return (kept.keys[index] ??= normalizeTitleKeys(
        streamTitle(streams[index])
    ));
}

function fileRow(kept: CatalogTitleKeys, key: string, row: number): void {
    const rows = kept.rows.get(key);
    if (rows === undefined) {
        kept.rows.set(key, row);
    } else if (typeof rows === 'number') {
        kept.rows.set(key, [rows, row]);
    } else {
        rows.push(row);
    }
}

/** Normalizes and files the rows from `warmed` to `end`. */
export function fileRows(
    streams: readonly CatalogStream[],
    kept: CatalogTitleKeys,
    end: number
): void {
    for (let index = kept.warmed; index < end; index += 1) {
        const keys = titleKeysAt(streams, kept, index);
        if (!keys.exact) {
            continue;
        }
        fileRow(kept, keys.exact, index);
        // The base tier only exists for titles that carried a year tag
        if (keys.base !== keys.exact) {
            fileRow(kept, keys.base, index);
        }
    }
    kept.warmed = end;
}

export function filedRows(
    kept: CatalogTitleKeys,
    key: string
): readonly number[] {
    const rows = kept.rows.get(key);
    if (rows === undefined) {
        return [];
    }
    return typeof rows === 'number' ? [rows] : rows;
}

/** The rows filed under one of `wanted`, in the catalog's order. */
export function rowsFiledUnder(
    kept: CatalogTitleKeys,
    wanted: Iterable<string>
): number[] {
    const filed = new Set<number>();
    for (const key of wanted) {
        for (const row of filedRows(kept, key)) {
            filed.add(row);
        }
    }
    return [...filed].sort((a, b) => a - b);
}

/** Titles normalized between two looks at the time left. */
const WARM_STEP = 64;

/**
 * Normalizes and files the catalog's titles ahead while `timeLeft()` (ms)
 * leaves more than 1 ms; true once every title is.
 */
export function warmCatalogTitleKeys(
    streams: readonly CatalogStream[],
    timeLeft: () => number
): boolean {
    const kept = titleKeysOf(streams);
    while (kept.warmed < streams.length) {
        if (timeLeft() <= 1) return false;
        fileRows(
            streams,
            kept,
            Math.min(streams.length, kept.warmed + WARM_STEP)
        );
    }
    return true;
}

interface IdleScheduler {
    request(work: (timeLeft: () => number) => void): number;
    cancel(handle: number): void;
}

/** The browser's idle time; without it, 8 ms slices between tasks. */
const browserIdle: IdleScheduler = {
    request: (work) =>
        typeof requestIdleCallback === 'function'
            ? requestIdleCallback((deadline) =>
                  work(() => deadline.timeRemaining())
              )
            : (setTimeout(() => {
                  const end = performance.now() + 8;
                  work(() => end - performance.now());
              }) as unknown as number),
    cancel: (handle) =>
        typeof cancelIdleCallback === 'function'
            ? cancelIdleCallback(handle)
            : clearTimeout(handle),
};

/**
 * Normalizes the catalogs' titles when the app is idle, one after the
 * other, so a sheet's first image never waits for them. Returns the stop.
 */
export function warmCatalogTitleKeysWhenIdle(
    catalogs: readonly (readonly CatalogStream[])[],
    idle: IdleScheduler = browserIdle
): () => void {
    let handle: number | null = null;
    let next = 0;
    const step = (timeLeft: () => number) => {
        handle = null;
        while (next < catalogs.length) {
            if (!warmCatalogTitleKeys(catalogs[next], timeLeft)) {
                handle = idle.request(step);
                return;
            }
            next += 1;
        }
    };
    if (catalogs.some((streams) => streams.length)) {
        handle = idle.request(step);
    }
    return () => {
        if (handle !== null) idle.cancel(handle);
        handle = null;
        next = catalogs.length;
    };
}
