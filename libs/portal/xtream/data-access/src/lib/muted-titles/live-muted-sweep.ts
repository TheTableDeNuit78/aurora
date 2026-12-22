/**
 * R4 — C208 b, C210 b and C212 a (Hugo, 29 Nov 2026 at 19:35: « Quand
 * j'atterris dans le direct, je vois tous les films qui ne marchent pas » —
 * « films » meaning channels —; at 20:15: the categories he opens, plus his
 * recent and favourite channels; at 20:24, « Le choix A a »): the channels he
 * looks at are asked in the background, the ones on screen first, so a dead
 * one has its ⚠ before he clicks it. A channel asked less than 30 minutes ago
 * is not asked again; while the page stays, a channel's answer is asked again
 * once it is 30 minutes old — a channel that worked, then died, has its ⚠
 * within 30 minutes, without a click. One channel at a time, a short pause
 * between two, under the caller's guards (nothing of the app reads on the
 * account, the window shows, nothing downloads from it, a free place).
 * The muted channels are not this sweep's: Direct asks them every minute
 * (`live-muted-recheck.ts`).
 */

/** A channel's answer stands this long (C212 a). */
export const LIVE_SWEEP_FRESH_MS = 30 * 60_000;
/** Between two channels: the provider is never hurried. */
export const LIVE_SWEEP_PAUSE_MS = 250;
/** The free place is read again after this many channels. */
export const LIVE_SWEEP_ROOM_EVERY = 10;
/** A round a guard stopped (a playback, no place) is tried again then. */
export const LIVE_SWEEP_RETRY_MS = 60_000;
/**
 * The first round waits for the page to settle: its logos, its guide and the
 * first picture go before the probes (and IPTVnator's journey ratchet counts
 * the requests until a source is settled).
 */
export const LIVE_SWEEP_FIRST_DELAY_MS = 3_000;
/** When each channel was last asked, per account. */
export const LIVE_ASKED_STORAGE_PREFIX = 'aurora-live-asked-';
/** An account's dates past this drop the oldest (a few bytes each). */
export const MAX_LIVE_ASKED = 5000;

const askedKey = (playlistId: string) =>
    `${LIVE_ASKED_STORAGE_PREFIX}${playlistId}`;

/** When each of an account's channels was last asked, oldest first. */
export function readLiveAskedAt(playlistId: string): Map<number, number> {
    const asked = new Map<number, number>();
    try {
        const saved = JSON.parse(
            localStorage.getItem(askedKey(playlistId)) ?? '[]'
        ) as unknown;
        if (!Array.isArray(saved)) return asked;
        for (const entry of saved) {
            if (!Array.isArray(entry) || entry.length !== 2) continue;
            const [id, at] = entry as unknown[];
            if (
                Number.isSafeInteger(id) &&
                Number(id) > 0 &&
                typeof at === 'number' &&
                Number.isFinite(at)
            )
                asked.set(id as number, at);
        }
    } catch {
        // Unreadable: every channel is due.
    }
    return asked;
}

/** Dates one channel's ask, kept for the account (the newest last). */
export function stampLiveAsked(
    asked: Map<number, number>,
    playlistId: string,
    channelId: number,
    at: number
): void {
    if (!Number.isSafeInteger(channelId) || channelId <= 0) return;
    asked.delete(channelId);
    asked.set(channelId, at);
    for (const oldest of asked.keys()) {
        if (asked.size <= MAX_LIVE_ASKED) break;
        asked.delete(oldest);
    }
    try {
        localStorage.setItem(askedKey(playlistId), JSON.stringify([...asked]));
    } catch {
        // A storage that refuses keeps the dates for the session only.
    }
}

/**
 * Gives a channel back the date it had before an ask whose verdict was
 * dropped (a playback started meanwhile): it stays due. None before: it has
 * none again.
 */
export function unstampLiveAsked(
    asked: Map<number, number>,
    playlistId: string,
    channelId: number,
    before: number | undefined
): void {
    if (before === undefined) asked.delete(channelId);
    else asked.set(channelId, before);
    try {
        localStorage.setItem(askedKey(playlistId), JSON.stringify([...asked]));
    } catch {
        // A storage that refuses keeps the dates for the session only.
    }
}

/** What a page offers to ask, each list in its own order. */
export interface LiveSweepCandidates {
    /** The tiles on screen, as they are laid out. */
    readonly visible: readonly number[];
    /** His recent channels, then his favourites. */
    readonly extras: readonly number[];
    /** The rest of the category opened (none for « Tout »). */
    readonly rest: readonly number[];
}

/**
 * The channels to ask now: on screen first, then the recent and favourite
 * ones, then the rest of the category; each once, never a muted one (asked
 * every minute elsewhere), never one asked less than `freshMs` ago.
 */
export function liveSweepOrder(
    candidates: LiveSweepCandidates,
    muted: ReadonlySet<number>,
    askedAt: ReadonlyMap<number, number>,
    now: number,
    freshMs = LIVE_SWEEP_FRESH_MS
): number[] {
    const order: number[] = [];
    const seen = new Set<number>();
    for (const list of [candidates.visible, candidates.extras, candidates.rest])
        for (const id of list) {
            if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
            seen.add(id);
            if (muted.has(id)) continue;
            const at = askedAt.get(id);
            if (at !== undefined && now - at < freshMs) continue;
            order.push(id);
        }
    return order;
}

/**
 * When the next channel of the page falls due: the oldest answer among them
 * turns `freshMs` old; null when the page offers none.
 */
export function liveSweepNextDue(
    candidates: LiveSweepCandidates,
    muted: ReadonlySet<number>,
    askedAt: ReadonlyMap<number, number>,
    freshMs = LIVE_SWEEP_FRESH_MS
): number | null {
    let next: number | null = null;
    for (const list of [candidates.visible, candidates.extras, candidates.rest])
        for (const id of list) {
            if (muted.has(id)) continue;
            const at = askedAt.get(id);
            const due = at === undefined ? 0 : at + freshMs;
            if (next === null || due < next) next = due;
        }
    return next;
}

export interface LiveMutedSweepPage {
    /** The account the page shows; null stops the sweep. */
    readonly playlistId: () => string | null;
    /** What the page offers now (read before each channel: it scrolls). */
    readonly candidates: () => LiveSweepCandidates;
    /** The account's muted channels now. */
    readonly muted: () => ReadonlySet<number>;
    /**
     * Nothing of the app reads on the account (a player left on a muted
     * channel's error aside), the window shows, nothing downloads from it.
     * Read before each channel: a playback stops the round there.
     */
    readonly idle: () => boolean;
    /** A free place on the account (one `player_api.php`, no stream). */
    readonly hasRoom: () => Promise<boolean>;
    /** Asks one channel; settles once its verdict is kept. */
    readonly probe: (playlistId: string, channelId: number) => Promise<unknown>;
}

export interface LiveMutedSweepTiming {
    readonly now?: () => number;
    readonly pauseMs?: number;
    readonly freshMs?: number;
    readonly retryMs?: number;
    readonly roomEvery?: number;
    readonly firstDelayMs?: number;
}

/**
 * The page's sweep: `poke()` when it arrives, a category opens or the screen
 * shows other tiles; a round asks what is due, one channel at a time, and the
 * next round comes when the oldest answer turns 30 minutes old. `dispose()`
 * when the page goes: a round under way stops after its channel.
 */
export class LiveMutedSweep {
    private readonly now: () => number;
    private readonly pauseMs: number;
    private readonly freshMs: number;
    private readonly retryMs: number;
    private readonly roomEvery: number;
    private readonly firstDelayMs: number;
    private started = false;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private dueAt = Number.POSITIVE_INFINITY;
    private running = false;
    private again = false;
    private closed = false;
    private askedFor: string | null = null;
    private asked = new Map<number, number>();

    constructor(
        private readonly page: LiveMutedSweepPage,
        timing: LiveMutedSweepTiming = {}
    ) {
        this.now = timing.now ?? Date.now;
        this.pauseMs = timing.pauseMs ?? LIVE_SWEEP_PAUSE_MS;
        this.freshMs = timing.freshMs ?? LIVE_SWEEP_FRESH_MS;
        this.retryMs = timing.retryMs ?? LIVE_SWEEP_RETRY_MS;
        this.roomEvery = timing.roomEvery ?? LIVE_SWEEP_ROOM_EVERY;
        this.firstDelayMs = timing.firstDelayMs ?? LIVE_SWEEP_FIRST_DELAY_MS;
    }

    /** When the account's channels were last asked (for its tests). */
    askedAt(playlistId: string): ReadonlyMap<number, number> {
        return this.datesOf(playlistId);
    }

    /** A channel answered without being asked (its picture came). */
    answered(playlistId: string, channelId: number): void {
        stampLiveAsked(
            this.datesOf(playlistId),
            playlistId,
            channelId,
            this.now()
        );
    }

    /** Something to ask may have come: a round now, or after this one. */
    poke(): void {
        if (this.closed) return;
        if (this.running) {
            this.again = true;
            return;
        }
        // Pokes before the first round keep its time (the sooner wins).
        this.schedule(this.started ? 0 : this.firstDelayMs);
    }

    dispose(): void {
        this.closed = true;
        this.cancel();
    }

    private datesOf(playlistId: string): Map<number, number> {
        if (this.askedFor !== playlistId) {
            this.askedFor = playlistId;
            this.asked = readLiveAskedAt(playlistId);
        }
        return this.asked;
    }

    private cancel(): void {
        clearTimeout(this.timer);
        this.timer = undefined;
        this.dueAt = Number.POSITIVE_INFINITY;
    }

    /** The sooner of two rounds wins. */
    private schedule(delayMs: number): void {
        const at = this.now() + delayMs;
        if (this.timer !== undefined && this.dueAt <= at) return;
        this.cancel();
        this.dueAt = at;
        this.timer = setTimeout(() => {
            this.timer = undefined;
            this.dueAt = Number.POSITIVE_INFINITY;
            void this.round();
        }, delayMs);
    }

    private due(playlistId: string): number[] {
        return liveSweepOrder(
            this.page.candidates(),
            this.page.muted(),
            this.datesOf(playlistId),
            this.now(),
            this.freshMs
        );
    }

    private async round(): Promise<void> {
        if (this.running || this.closed) return;
        this.running = true;
        this.started = true;
        this.again = false;
        let stopped = false;
        const playlistId = this.page.playlistId();
        try {
            if (!playlistId || this.due(playlistId).length === 0) return;
            let sinceRoom = this.roomEvery;
            for (;;) {
                if (this.closed || this.page.playlistId() !== playlistId)
                    return;
                const [channelId] = this.due(playlistId);
                if (channelId === undefined) break;
                if (!this.page.idle()) {
                    stopped = true;
                    break;
                }
                if (sinceRoom >= this.roomEvery) {
                    if (!(await this.page.hasRoom()) || !this.page.idle()) {
                        stopped = true;
                        break;
                    }
                    sinceRoom = 0;
                    if (this.closed || this.page.playlistId() !== playlistId)
                        return;
                }
                const before = this.datesOf(playlistId).get(channelId);
                stampLiveAsked(
                    this.datesOf(playlistId),
                    playlistId,
                    channelId,
                    this.now()
                );
                sinceRoom++;
                await this.page
                    .probe(playlistId, channelId)
                    .catch(() => undefined);
                // A playback started during the ask: its verdict was dropped
                // (the caller's `keepIf`), the channel stays due, and the
                // round stops there.
                if (!this.closed && !this.page.idle()) {
                    unstampLiveAsked(
                        this.datesOf(playlistId),
                        playlistId,
                        channelId,
                        before
                    );
                    stopped = true;
                    break;
                }
                if (this.pauseMs > 0)
                    await new Promise((resolve) =>
                        setTimeout(resolve, this.pauseMs)
                    );
            }
        } finally {
            this.running = false;
            if (!this.closed) this.next(playlistId, stopped);
        }
    }

    private next(playlistId: string | null, stopped: boolean): void {
        if (this.again) {
            this.again = false;
            this.schedule(0);
            return;
        }
        if (!playlistId || this.page.playlistId() !== playlistId) return;
        if (stopped) {
            this.schedule(this.retryMs);
            return;
        }
        const due = liveSweepNextDue(
            this.page.candidates(),
            this.page.muted(),
            this.datesOf(playlistId),
            this.freshMs
        );
        if (due !== null) this.schedule(Math.max(1_000, due - this.now()));
    }
}
