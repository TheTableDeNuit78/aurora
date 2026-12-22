import { LIVE_SWEEP_OWN_HOLD_MS } from './live-muted-sweep';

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

    /** Runs one ask to the provider, its start and its end noted. */
    async during<T>(playlistId: string, ask: () => Promise<T>): Promise<T> {
        this.asking.set(playlistId, (this.asking.get(playlistId) ?? 0) + 1);
        try {
            return await ask();
        } finally {
            const left = (this.asking.get(playlistId) ?? 1) - 1;
            if (left > 0) this.asking.set(playlistId, left);
            else this.asking.delete(playlistId);
            this.lastEnd.set(playlistId, Date.now());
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
     * long after the last one ended; never asked, minus infinity.
     */
    until(playlistId: string): number {
        if ((this.asking.get(playlistId) ?? 0) > 0)
            return Date.now() + LIVE_SWEEP_OWN_HOLD_MS;
        const end = this.lastEnd.get(playlistId);
        return end === undefined
            ? Number.NEGATIVE_INFINITY
            : end + LIVE_SWEEP_OWN_HOLD_MS;
    }
}
