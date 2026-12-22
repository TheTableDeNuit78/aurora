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
 * The muted channels are not this sweep's: the one channels' checker asks
 * them every minute (`live-channel-checker.ts`, C230 a′).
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
 * 3R-T1-place: the provider still counts a probe of ours this long after it
 * ended. Measured on Hugo's one-place account on 1 Dec 2026 (C242 a, 500
 * channels): free 2 s after a channel that answered, 10.8 s at most after a
 * 407, 15.1 s at most after a channel that never answered — and at 250 ms
 * between channels, 7 of the 49 place reads saw the place held by our own
 * previous probe, which stopped the round for a minute.
 * 3R-ROND-COMPTE-PLEIN-SONDE (the 5th window, 5 Dec 2026): measured again on
 * the same account, a probe of a channel that never answered, cut after 3 s
 * as a click cuts it, was still counted 23.1 s and 18.2 s after the cut — and
 * a click on Direct right after such a probe got « Compte plein … un autre
 * appareil » at 15.8 s for our own probe. Read every 2 s, a place freed
 * earlier still starts at once: the hold only bounds the wait.
 * 3R-ROND-CONNEXION-OUVERTE (the 5th window, 5 Dec 2026, the exe's
 * connections counted every 3 s, by process): the main process held one
 * probe's connection at a time, and the provider still counted the place
 * 44.5 to 53.6 s (04:50), then 59.3 to 65.6 s (04:58) after the last one
 * closed — and a player that failed on a channel, 72 s (03:55). At 30 s, a
 * click 10 s after the round got « Compte plein … un autre appareil » for our
 * own probes. 90 s covers the longest with room; it costs nothing when nobody
 * else comes, since the round only asks while the account has a free place.
 */
export const LIVE_SWEEP_OWN_HOLD_MS = 90_000;
/** While the place may still be held by our last probe, read it this often. */
export const LIVE_SWEEP_ROOM_RECHECK_MS = 2_000;
/**
 * The first round waits for the page to settle: its logos, its guide and the
 * first picture go before the probes (and IPTVnator's journey ratchet counts
 * the requests until a source is settled).
 */
export const LIVE_SWEEP_FIRST_DELAY_MS = 3_000;
/** When each channel was last asked, per account. */
export const LIVE_ASKED_STORAGE_PREFIX = 'aurora-live-asked-';
/**
 * An account's dates past this drop the oldest (~23 bytes each). 3R-T1, add
 * (2) (Hugo, 30 Nov 2026 at 18:23: « vous pouvez code mtn »): every channel
 * keeps its date — his « Tout » holds 21 801, and at 5 000 the oldest dates
 * fell and those channels were asked again for nothing.
 */
export const MAX_LIVE_ASKED = 50_000;
/**
 * A round's dates are written at most this often (and when the sweep goes):
 * a whole account's are ~500 KB, too much to write at each channel.
 */
export const LIVE_ASKED_WRITE_MS = 5_000;

const askedKey = (playlistId: string) =>
    `${LIVE_ASKED_STORAGE_PREFIX}${playlistId}`;

/** What was written, or null when the storage refused it. */
function writeLiveAsked(
    playlistId: string,
    asked: ReadonlyMap<number, number>
): string | null {
    const text = JSON.stringify([...asked]);
    try {
        localStorage.setItem(askedKey(playlistId), text);
        return text;
    } catch {
        // A storage that refuses keeps the dates for the session only.
        return null;
    }
}

/** The account's dates as kept, the text read as it is. */
function readLiveAskedText(playlistId: string): string | null {
    try {
        return localStorage.getItem(askedKey(playlistId));
    } catch {
        return null;
    }
}

function parseLiveAsked(text: string | null): Map<number, number> {
    const asked = new Map<number, number>();
    try {
        const saved = JSON.parse(text ?? '[]') as unknown;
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

/** Dates one channel's ask in memory (the newest last, the oldest dropped). */
export function dateLiveAsked(
    asked: Map<number, number>,
    channelId: number,
    at: number,
    max = MAX_LIVE_ASKED
): boolean {
    if (!Number.isSafeInteger(channelId) || channelId <= 0) return false;
    asked.delete(channelId);
    asked.set(channelId, at);
    for (const oldest of asked.keys()) {
        if (asked.size <= max) break;
        asked.delete(oldest);
    }
    return true;
}

/** When each of an account's channels was last asked, oldest first. */
export function readLiveAskedAt(playlistId: string): Map<number, number> {
    return parseLiveAsked(readLiveAskedText(playlistId));
}

/** Dates one channel's ask, kept for the account (the newest last). */
export function stampLiveAsked(
    asked: Map<number, number>,
    playlistId: string,
    channelId: number,
    at: number
): void {
    if (dateLiveAsked(asked, channelId, at)) writeLiveAsked(playlistId, asked);
}

/** What a page offers to ask, each list in its own order. */
export interface LiveSweepCandidates {
    /** The tiles on screen, as they are laid out. */
    readonly visible: readonly number[];
    /**
     * 3R-T1 (C232 a′, Hugo, 30 Nov 2026 at 17:50: « quand c'est fait les 50
     * prochains et si je descend la liste elle verifie la liste »), then
     * C248 b (20:04): the tiles that follow the screen, one screen of them,
     * in the grid's order — « Tout » included.
     */
    readonly ahead?: readonly number[];
    /** His recent channels, then his favourites. */
    readonly extras: readonly number[];
}

/**
 * C239 b (Hugo, 30 Nov 2026 at 19:32: « les autres quin voit pas ect ne le
 * fzir pas »; 19:43: « BRG »): only what a screen shows — no rest of the
 * category, no channels asked wherever he is.
 */
const listsOf = (candidates: LiveSweepCandidates) => [
    candidates.visible,
    candidates.ahead ?? [],
    candidates.extras,
];

/** The page's channels due now, in its order, each once. */
function* liveSweepDue(
    candidates: LiveSweepCandidates,
    muted: ReadonlySet<number>,
    askedAt: ReadonlyMap<number, number>,
    now: number,
    freshMs: number
): Generator<number> {
    const seen = new Set<number>();
    for (const list of listsOf(candidates))
        for (const id of list) {
            if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
            seen.add(id);
            if (muted.has(id)) continue;
            const at = askedAt.get(id);
            if (at !== undefined && now - at < freshMs) continue;
            yield id;
        }
}

/**
 * The channels to ask now: on screen first, then those that follow it, then
 * the recent and favourite ones; each once, never a muted one (asked every
 * minute on its own), never one asked less than `freshMs` ago.
 */
export function liveSweepOrder(
    candidates: LiveSweepCandidates,
    muted: ReadonlySet<number>,
    askedAt: ReadonlyMap<number, number>,
    now: number,
    freshMs = LIVE_SWEEP_FRESH_MS
): number[] {
    return [...liveSweepDue(candidates, muted, askedAt, now, freshMs)];
}

/**
 * The first of `liveSweepOrder`, without walking the rest (3R-T1: an
 * account's 21 801 channels, read before each one asked).
 */
export function liveSweepFirst(
    candidates: LiveSweepCandidates,
    muted: ReadonlySet<number>,
    askedAt: ReadonlyMap<number, number>,
    now: number,
    freshMs = LIVE_SWEEP_FRESH_MS
): number | undefined {
    return liveSweepDue(candidates, muted, askedAt, now, freshMs).next()
        .value as number | undefined;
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
    for (const list of listsOf(candidates))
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
    /**
     * Asks one channel; settles once its verdict is kept. `signal` aborts
     * when a playback starts (`interrupt()`): the ask stops there and its
     * verdict, if one still comes, is dropped.
     */
    readonly probe: (
        playlistId: string,
        channelId: number,
        signal: AbortSignal
    ) => Promise<unknown>;
}

export interface LiveMutedSweepTiming {
    readonly now?: () => number;
    readonly pauseMs?: number;
    readonly freshMs?: number;
    /**
     * When a round a guard stopped is tried again; a function is read each
     * time (3R-T1, add (1): a few seconds once a playback of ours ended).
     */
    readonly retryMs?: number | (() => number);
    readonly roomEvery?: number;
    readonly firstDelayMs?: number;
    readonly writeEveryMs?: number;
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
    private readonly retryMs: () => number;
    private readonly roomEvery: number;
    private readonly firstDelayMs: number;
    private readonly writeEveryMs: number;
    private started = false;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private dueAt = Number.POSITIVE_INFINITY;
    private running = false;
    private again = false;
    private closed = false;
    private askedFor: string | null = null;
    private asked = new Map<number, number>();
    private writeTimer: ReturnType<typeof setTimeout> | undefined;
    /** The dates' text as last read or written here (undefined: never). */
    private stored: string | null | undefined;
    /** The dates changed here since the last write. */
    private readonly pending = new Map<number, number | undefined>();
    private inFlight: AbortController | null = null;
    private inFlightId: number | null = null;
    /** When our last ask ended (the provider may still count it). */
    private lastAskEnd = Number.NEGATIVE_INFINITY;

    constructor(
        private readonly page: LiveMutedSweepPage,
        timing: LiveMutedSweepTiming = {}
    ) {
        this.now = timing.now ?? Date.now;
        this.pauseMs = timing.pauseMs ?? LIVE_SWEEP_PAUSE_MS;
        this.freshMs = timing.freshMs ?? LIVE_SWEEP_FRESH_MS;
        const retry = timing.retryMs ?? LIVE_SWEEP_RETRY_MS;
        this.retryMs = typeof retry === 'function' ? retry : () => retry;
        this.roomEvery = timing.roomEvery ?? LIVE_SWEEP_ROOM_EVERY;
        this.firstDelayMs = timing.firstDelayMs ?? LIVE_SWEEP_FIRST_DELAY_MS;
        this.writeEveryMs = timing.writeEveryMs ?? LIVE_ASKED_WRITE_MS;
    }

    /** When the account's channels were last asked. */
    askedAt(playlistId: string): ReadonlyMap<number, number> {
        return this.datesOf(playlistId);
    }

    /** A channel answered without being asked (its picture came). */
    answered(playlistId: string, channelId: number): void {
        const at = this.now();
        if (dateLiveAsked(this.datesOf(playlistId), channelId, at))
            this.changed(channelId, at);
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

    /**
     * 3R-T1, add (4): a playback starts — the ask under way is cut, so it
     * never holds the account's one place against his click; its channel
     * stays due.
     */
    interrupt(): void {
        this.inFlight?.abort();
    }

    /**
     * C239 r (Hugo, 30 Nov 2026 at 19:32: « si on fait direct une autre
     * recherche il arrête et fait la nouvelle »): a new search — the ask under
     * way is cut unless its channel is still wanted (`keep`), its channel
     * staying due, and a round asks the new list at once.
     */
    restart(keep: (channelId: number) => boolean): void {
        if (this.inFlightId !== null && !keep(this.inFlightId))
            this.inFlight?.abort();
        this.poke();
    }

    dispose(): void {
        this.closed = true;
        this.cancel();
        this.inFlight?.abort();
        this.writeNow();
    }

    private datesOf(playlistId: string): Map<number, number> {
        if (this.askedFor !== playlistId) {
            this.writeNow();
            this.askedFor = playlistId;
            this.asked = new Map();
            this.stored = undefined;
            this.mergeStored();
        }
        return this.asked;
    }

    /** A date changed here since the last write (undefined: removed). */
    private changed(channelId: number, at: number | undefined): void {
        this.pending.set(channelId, at);
        this.writeSoon();
    }

    /**
     * Someone else wrote the account's dates since this sweep last read or
     * wrote them (a test that dates every channel, or one back): their text
     * is taken as it is, then the dates changed here since the last write go
     * back on it. Unchanged, nothing is parsed. The map is kept (a round holds
     * it across an ask).
     */
    private mergeStored(): void {
        if (this.askedFor === null) return;
        const text = readLiveAskedText(this.askedFor);
        if (text === this.stored) return;
        this.stored = text;
        this.asked.clear();
        for (const [id, at] of parseLiveAsked(text)) this.asked.set(id, at);
        for (const [id, at] of this.pending)
            if (at === undefined) this.asked.delete(id);
            else dateLiveAsked(this.asked, id, at);
    }

    /** The dates written within `writeEveryMs`, once for many channels. */
    private writeSoon(): void {
        if (this.writeTimer !== undefined) return;
        this.writeTimer = setTimeout(() => this.writeNow(), this.writeEveryMs);
    }

    private writeNow(): void {
        if (this.writeTimer === undefined) return;
        clearTimeout(this.writeTimer);
        this.writeTimer = undefined;
        if (this.askedFor === null) return;
        this.mergeStored();
        this.stored = writeLiveAsked(this.askedFor, this.asked);
        this.pending.clear();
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

    private due(playlistId: string): number | undefined {
        return liveSweepFirst(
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
            if (!playlistId) return;
            this.datesOf(playlistId);
            this.mergeStored();
            if (this.due(playlistId) === undefined) return;
            let sinceRoom = this.roomEvery;
            for (;;) {
                if (this.closed || this.page.playlistId() !== playlistId)
                    return;
                const channelId = this.due(playlistId);
                if (channelId === undefined) break;
                if (!this.page.idle()) {
                    stopped = true;
                    break;
                }
                if (sinceRoom >= this.roomEvery) {
                    if (
                        !(await this.roomFor(playlistId)) ||
                        !this.page.idle()
                    ) {
                        stopped = true;
                        break;
                    }
                    sinceRoom = 0;
                    if (this.closed || this.page.playlistId() !== playlistId)
                        return;
                }
                const dates = this.datesOf(playlistId);
                const before = dates.get(channelId);
                const at = this.now();
                dateLiveAsked(dates, channelId, at);
                this.changed(channelId, at);
                sinceRoom++;
                const ask = new AbortController();
                this.inFlight = ask;
                this.inFlightId = channelId;
                await this.page
                    .probe(playlistId, channelId, ask.signal)
                    .catch(() => undefined);
                this.lastAskEnd = this.now();
                this.inFlight = null;
                this.inFlightId = null;
                // A playback started during the ask (or cut it): its verdict
                // was dropped (the caller's `keepIf`), the channel stays due,
                // and the round stops there.
                if (!this.closed && (ask.signal.aborted || !this.page.idle())) {
                    if (before === undefined) dates.delete(channelId);
                    else dates.set(channelId, before);
                    this.changed(channelId, before);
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

    /**
     * A free place (3R-T1-place). Taken while our last ask ended less than
     * the provider's hold ago, it may be ours: read again every 2 s until that
     * hold is over — no channel is asked meanwhile, so a place somebody else
     * holds is never pressed. Taken past it, or a playback or another account
     * meanwhile: false, the round stops as before.
     */
    private async roomFor(playlistId: string): Promise<boolean> {
        for (;;) {
            if (await this.page.hasRoom()) return true;
            const left = this.lastAskEnd + LIVE_SWEEP_OWN_HOLD_MS - this.now();
            if (left <= 0) return false;
            await new Promise((resolve) =>
                setTimeout(resolve, Math.min(LIVE_SWEEP_ROOM_RECHECK_MS, left))
            );
            if (
                this.closed ||
                this.page.playlistId() !== playlistId ||
                !this.page.idle()
            )
                return false;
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
            this.schedule(this.retryMs());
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
