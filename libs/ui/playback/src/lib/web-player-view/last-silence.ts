import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import type { StoppedStream } from './stopped-streams-storage';

/**
 * DEFAUT-CHAINE-MUETTE-SANS-RELEVE (25 Dec 2026): the last address a player of
 * this app gave up on, its connection open and nothing coming. Neither an
 * answer nor a refusal: its place stays counted. One is enough — it is read as
 * its failure is told.
 */
export class LastSilence {
    private last: { readonly url: string; readonly at: number } | null = null;
    /** Of this app's stops, those {@link add} was told a silence made. */
    private readonly stops = new WeakSet<StoppedStream>();

    /** The player of `url` failed on `issue`: kept if it had waited too long. */
    note(url: string, { hls, mpegTs }: PlaybackDiagnostic): void {
        if ((hls ?? mpegTs)?.failure === 'timeout')
            this.last = { url, at: Date.now() };
    }

    /** When, unless another address was silent since. */
    at(url: string): number | undefined {
        return this.last?.url === url ? this.last.at : undefined;
    }

    /**
     * `stopped` with one more stop, of `url` at `at`.
     *
     * DEFAUT-CHAINE-QUI-JOUAIT-FIGEE-SANS-RELANCE: `silent`, closed because
     * it sent nothing any more and opened again at once, the stop takes the
     * place of the one its silence before made. A try every 12 to 20 s would
     * leave some fifteen within the provider's grace, all taken off the places
     * in use, and somebody else on the account would no longer be seen.
     */
    add(
        stopped: readonly StoppedStream[],
        url: string,
        at: number,
        silent: boolean
    ): StoppedStream[] {
        const stop = { url, at };
        if (!silent) return [...stopped, stop];
        const others = stopped.filter(
            (kept) => kept.url !== url || !this.stops.has(kept)
        );
        this.stops.add(stop);
        return [...others, stop];
    }
}
