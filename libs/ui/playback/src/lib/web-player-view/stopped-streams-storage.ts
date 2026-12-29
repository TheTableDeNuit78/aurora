/**
 * The streams this app let go a moment ago, kept on disk so that they outlive
 * the app (C319 b, 3 Dec 2026): the provider still counts a stopped stream
 * about 5 min (5 min 8 s and 5 min 10 s, measured on Hugo's account), so an
 * Aurora closed — or killed — and reopened within those minutes must still
 * know the film it just stopped for its own, not someone else's (« Compte
 * plein »). The addresses carry the account's name and password, as the
 * accounts' base of the same profile already does: they go nowhere else.
 */

/** The `localStorage` key: `[{ "url": …, "at": … }]`, the oldest stop first. */
export const STOPPED_STREAMS_KEY = 'aurora-stopped-streams';

/**
 * How long a stop is kept: longer than any grace the readers ask for (six
 * minutes, the account's `RELEASED_STREAM_GRACE_MS`), each reader asking its
 * own window — as `StreamProbeService` keeps the streams its probes opened.
 */
export const STOPPED_STREAMS_KEPT_MS = 15 * 60_000;

/** At most this many, the oldest dropped: a long evening of zapping never grows it unbounded. */
export const MAX_STOPPED_STREAMS = 200;

export interface StoppedStream {
    readonly url: string;
    /** When it stopped, in ms since the epoch. */
    readonly at: number;
    /**
     * A download of this app's: `ended` a moment ago, or `running` when this
     * was written — stopped then, if Aurora closed. Without it, a player's.
     */
    readonly download?: 'ended' | 'running';
}

/** The `sessionStorage` key: this window has read the stops once. */
export const STOPPED_STREAMS_READ_KEY = 'aurora-stopped-streams-read';

/**
 * Whether this window had read the stops before: its page was loaded again,
 * the main process never stopped, and the downloads went on. That store lasts
 * as long as the window — hidden near the clock, never closed —, so as long as
 * Aurora itself. To ask once per page: the answer is `true` from then on. No
 * store: an Aurora just opened.
 */
export function pageLoadedAgain(): boolean {
    try {
        const store = globalThis.sessionStorage;
        const again = store.getItem(STOPPED_STREAMS_READ_KEY) !== null;
        store.setItem(STOPPED_STREAMS_READ_KEY, '1');
        return again;
    } catch {
        return false;
    }
}

/**
 * The stops kept on disk, the oldest first: those older than
 * {@link STOPPED_STREAMS_KEPT_MS} left, an entry it cannot read ignored, a
 * time in the future (the PC's clock went back) brought back to `nowMs`.
 * No store (no `window`, storage disabled or refusing): none, and no error.
 */
export function readStoppedStreams(
    nowMs: number,
    storage?: Storage | null
): StoppedStream[] {
    const store = storage === undefined ? pageStorage() : storage;
    if (!store) return [];
    let parsed: unknown;
    try {
        const raw = store.getItem(STOPPED_STREAMS_KEY);
        if (raw === null) return [];
        parsed = JSON.parse(raw);
    } catch {
        return [];
    }
    return Array.isArray(parsed) ? keptStops(parsed, nowMs) : [];
}

/**
 * Writes `entries` in place of what was kept, as {@link readStoppedStreams}
 * would read them back at `nowMs`; nothing left empties the key. A store
 * that refuses (full, disabled) leaves the list in memory only, silently.
 */
export function writeStoppedStreams(
    entries: readonly StoppedStream[],
    nowMs: number,
    storage?: Storage | null
): void {
    const store = storage === undefined ? pageStorage() : storage;
    if (!store) return;
    const kept = keptStops(entries, nowMs);
    try {
        if (kept.length) {
            store.setItem(STOPPED_STREAMS_KEY, JSON.stringify(kept));
        } else {
            store.removeItem(STOPPED_STREAMS_KEY);
        }
    } catch {
        // Storage full or refused: the stops last this session, in memory.
    }
}

function pageStorage(): Storage | null {
    try {
        return typeof globalThis.localStorage === 'undefined'
            ? null
            : globalThis.localStorage;
    } catch {
        // Reading `localStorage` itself throws where storage is disabled.
        return null;
    }
}

function keptStops(
    entries: readonly unknown[],
    nowMs: number
): StoppedStream[] {
    const kept: StoppedStream[] = [];
    for (const entry of entries) {
        const stop = readableStop(entry, nowMs);
        if (stop && nowMs - stop.at < STOPPED_STREAMS_KEPT_MS) kept.push(stop);
    }
    // A stable sort: two stops at the same time keep their order.
    kept.sort((a, b) => a.at - b.at);
    return kept.length > MAX_STOPPED_STREAMS
        ? kept.slice(kept.length - MAX_STOPPED_STREAMS)
        : kept;
}

function readableStop(entry: unknown, nowMs: number): StoppedStream | null {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        return null;
    }
    const { url, at, download } = entry as Record<string, unknown>;
    if (typeof url !== 'string' || url === '') return null;
    if (typeof at !== 'number' || !Number.isFinite(at)) return null;
    const stop = { url, at: Math.min(at, nowMs) };
    return download === 'ended' || download === 'running'
        ? { ...stop, download }
        : stop;
}
