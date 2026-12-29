/**
 * 5-SAUT-RELAYE-ADRESSE-REDEMANDEE-F4 — where a relayed film really is.
 *
 * A panel often answers a film's address by a redirect to another server.
 * ffmpeg starts again at each jump and each resume, and asked that first
 * address again each time: two connections and two answers before the first
 * byte, though the listing at opening had already been led to the film. The
 * address it was led to is kept with the film's two ends, and asked first.
 *
 * It may hold a key that dies. Refused there, silent, or another film: the
 * film's own address is asked as before, and the kept one never again for
 * this film — one wasted request at most, not one per jump.
 */
import { askedFrom, rangedTotal } from './audio-relay-range';
import type { OpenRelaySource, RelaySourceAnswer } from './audio-relay-source';

/**
 * Longer than a panel's usual answer (under 100 ms), shorter than the
 * silences met now and then (1.1 to 1.6 s): the film's own address is asked
 * then, the connection before closed first.
 */
export const RELAY_ELSEWHERE_MS = 1000;

export class FilmElsewhere {
    private url: string | null = null;
    private over = false;

    /** Where the film's own address has just led. */
    learn(film: string, url: string): void {
        if (!this.over && url !== new URL(film).href) this.url = url;
    }

    /** Null: not known, or no longer the film; its own address is asked. */
    async ask(
        open: OpenRelaySource,
        headers: Record<string, string>,
        signal: AbortSignal,
        waitMs: number,
        total: number | null
    ): Promise<RelaySourceAnswer | null> {
        const range = headers['Range'];
        const from = askedFrom(range);
        // Without the film's length, nothing tells it from another answer.
        if (!this.url || !range || from === null || total === null) return null;
        const late = new AbortController();
        const timer = setTimeout(() => late.abort(), waitMs);
        try {
            const answer = await open(
                this.url,
                headers,
                AbortSignal.any([signal, late.signal])
            );
            const film = rangedTotal(answer, from) === total;
            if (film || answer.status === 416) return answer;
            answer.body.destroy();
        } catch {
            // ffmpeg left meanwhile: that says nothing of the address.
            signal.throwIfAborted();
        } finally {
            clearTimeout(timer);
        }
        this.url = null;
        this.over = true;
        return null;
    }
}
