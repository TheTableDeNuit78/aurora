import { LIVE_SWEEP_OWN_HOLD_MS } from './live-muted-sweep';
import { LIVE_MUTED_PROBE_WAIT_MS } from './muted-probe';

/**
 * 3R-FAUX-COMPTE-PLEIN-GUIDE (the 5th window, 5 Dec 2026): where the end of
 * our last ask on an account is kept, so a reload of the page or a restart
 * of the app does not forget it — the provider still counts it after either.
 * Seen in the exe: the page reloaded ~60 s after a ⚠ probe, then a click on
 * a channel got « Compte plein … un autre appareil » for our own probe, and
 * the sheet stayed while the account was free. The app reloads its page
 * itself (its shortcut, an update, some settings, the sources' sync).
 */
export const LIVE_OWN_ASK_END_STORAGE_PREFIX = 'aurora-live-own-ask-end-';

/** What keeps the end across a reload (`localStorage` in the app). */
export type LiveOwnAskEndStorage = Pick<
    Storage,
    'getItem' | 'setItem' | 'removeItem'
>;

function pageStorage(): LiveOwnAskEndStorage | null {
    try {
        return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
        return null;
    }
}

/**
 * 3R-SONDE-COMPTE-PLEIN-FAUX (the 5th window, 4 Dec 2026): per account, the
 * « Compte plein » check's holds on the channels' probe, and when our last
 * ask to the provider ran — the provider still counts it up to
 * {@link LIVE_SWEEP_OWN_HOLD_MS} after it ends, whatever it answered (a
 * stream, a 407, nothing) or if it was cut. Kept by account id, not by the
 * checker's account state: an account the checker learns while a start is
 * held stays held, and an ask's end outlives the account's removal.
 */
export class LiveOwnHolds {
    private readonly holds = new Map<string, number>();
    private readonly asking = new Map<string, number>();
    private readonly lastEnd = new Map<string, number>();
    /** The asks waiting for the account's last hold to go ({@link afterHolds}). */
    private readonly waiting = new Map<string, Array<() => void>>();

    constructor(
        private readonly storage: LiveOwnAskEndStorage | null = pageStorage()
    ) {}

    /** A start is being checked on the account: nothing is asked on it. */
    held(playlistId: string): boolean {
        return (this.holds.get(playlistId) ?? 0) > 0;
    }

    /**
     * One more hold on the account; the function returned lets it go (a 2nd
     * call does nothing). `lastGone` runs once the account's last hold went.
     */
    hold(playlistId: string, lastGone: () => void): () => void {
        this.holds.set(playlistId, (this.holds.get(playlistId) ?? 0) + 1);
        let gone = false;
        return () => {
            if (gone) return;
            gone = true;
            const left = (this.holds.get(playlistId) ?? 1) - 1;
            if (left > 0) {
                this.holds.set(playlistId, left);
                return;
            }
            this.holds.delete(playlistId);
            lastGone();
            const waiting = this.waiting.get(playlistId) ?? [];
            this.waiting.delete(playlistId);
            for (const wake of waiting) wake();
        };
    }

    /**
     * Runs one ask to the provider, its start and its end noted. From its
     * start, its latest possible end (it lets the provider answer
     * {@link LIVE_MUTED_PROBE_WAIT_MS} at most) is kept outside the page:
     * a reload during the ask would never note its end.
     */
    async during<T>(playlistId: string, ask: () => Promise<T>): Promise<T> {
        this.asking.set(playlistId, (this.asking.get(playlistId) ?? 0) + 1);
        this.keep(
            playlistId,
            Math.max(
                this.kept(playlistId) ?? Number.NEGATIVE_INFINITY,
                Date.now() + LIVE_MUTED_PROBE_WAIT_MS
            )
        );
        try {
            return await ask();
        } finally {
            const left = (this.asking.get(playlistId) ?? 1) - 1;
            if (left > 0) this.asking.set(playlistId, left);
            else this.asking.delete(playlistId);
            const end = Date.now();
            this.lastEnd.set(playlistId, end);
            if (left <= 0) this.keep(playlistId, end);
        }
    }

    /**
     * 3R-SONDE-FILMS-COMPTE-PLEIN (the 5th window, 4 Dec 2026): an ask from
     * outside the round. While a start is checked on the account it is not
     * made — `null` at once, `ask` never called, nothing noted; otherwise it
     * runs as {@link during} does, noted from this call on. A hold that comes
     * while it runs does not cut it: it stays noted until it ends.
     */
    unlessHeld<T>(
        playlistId: string,
        ask: () => Promise<T>
    ): Promise<T | null> {
        if (this.held(playlistId)) return Promise.resolve(null);
        return this.during(playlistId, ask);
    }

    /**
     * 3R-SONDE-CHAINE-RATEE (the 5th window, 4 Dec 2026): an ask that must
     * be made — a channel that just failed to play, whose ⚠ (C103 A) or
     * « somebody is on the account » (C179) hangs on its answer. A start
     * checked on the account holds it 10 s after the start
     * (`ACCOUNT_START_HOLD_MS`), so {@link unlessHeld} lost it each time a
     * channel failed that fast. It waits for the account's last hold to go
     * (one that came meanwhile too), then runs as {@link during} does.
     */
    async afterHolds<T>(playlistId: string, ask: () => Promise<T>): Promise<T> {
        while (this.held(playlistId)) {
            await new Promise<void>((wake) => {
                const waiting = this.waiting.get(playlistId) ?? [];
                waiting.push(wake);
                this.waiting.set(playlistId, waiting);
            });
        }
        return this.during(playlistId, ask);
    }

    /**
     * Until when the provider may still count an ask of ours on the account:
     * one under way, {@link LIVE_SWEEP_OWN_HOLD_MS} from now; otherwise that
     * long after the last one ended — the page's own note, or, when the page
     * has none (reloaded, or the app restarted), the one kept outside it;
     * never asked, minus infinity.
     */
    until(playlistId: string): number {
        if ((this.asking.get(playlistId) ?? 0) > 0)
            return Date.now() + LIVE_SWEEP_OWN_HOLD_MS;
        const end =
            this.lastEnd.get(playlistId) ?? this.kept(playlistId) ?? null;
        return end === null
            ? Number.NEGATIVE_INFINITY
            : end + LIVE_SWEEP_OWN_HOLD_MS;
    }

    /** Keeps the account's end outside the page; refused, the page keeps it. */
    private keep(playlistId: string, endMs: number): void {
        try {
            this.storage?.setItem(
                LIVE_OWN_ASK_END_STORAGE_PREFIX + playlistId,
                String(endMs)
            );
        } catch {
            // Full or refused: the page's own note still holds it.
        }
    }

    /**
     * The end kept outside the page, while the provider may still count it;
     * an older one is dropped (null).
     */
    private kept(playlistId: string): number | null {
        try {
            const key = LIVE_OWN_ASK_END_STORAGE_PREFIX + playlistId;
            const raw = this.storage?.getItem(key) ?? null;
            const end = raw === null ? Number.NaN : Number(raw);
            if (!Number.isFinite(end)) return null;
            if (end + LIVE_SWEEP_OWN_HOLD_MS <= Date.now()) {
                this.storage?.removeItem(key);
                return null;
            }
            return end;
        } catch {
            return null;
        }
    }
}
