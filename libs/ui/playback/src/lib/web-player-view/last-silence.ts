import type { PlaybackDiagnostic } from '@iptvnator/playback/util';

/**
 * DEFAUT-CHAINE-MUETTE-SANS-RELEVE (25 Dec 2026): the last address a player of
 * this app gave up on, its connection open and nothing coming. Neither an
 * answer nor a refusal: its place stays counted. One is enough — it is read as
 * its failure is told.
 */
export class LastSilence {
    private last: { readonly url: string; readonly at: number } | null = null;

    /** The player of `url` failed on `issue`: kept if it had waited too long. */
    note(url: string, { hls, mpegTs }: PlaybackDiagnostic): void {
        if ((hls ?? mpegTs)?.failure === 'timeout')
            this.last = { url, at: Date.now() };
    }

    /** When, unless another address was silent since. */
    at(url: string): number | undefined {
        return this.last?.url === url ? this.last.at : undefined;
    }
}
