/**
 * 3R-TEL-REPRISE-1MIN-F4 (Hugo, 10 Dec 2026 at 17:13: « j'étais à 26
 * minutes. Et quand je suis retourné sur Google pour terminer l'épisode, il
 * m'a mis à 1 minute » ; 17:40: « j'ai cliqué pour continuer l'épisode et la
 * barre est revenue à 1 minute »). The relay's ffmpeg writes as fast as the
 * element reads; paused long in the background, the element reads nothing,
 * the provider drops the idle connection, ffmpeg stops, and the relay's
 * stream ENDS there — not the film. The element says `ended`: the next
 * episode played, or the film was written as finished and Play read the
 * stream again from where the relay started (the probe of 20:42,
 * `notes/fenetre-4-travail/apres-nuit-10dec/reprise-1min/NOTES.md`).
 *
 * A stream that ends short of the film's known length was cut: the relay
 * restarts at the second reached, playing. Once per cut: the restart's own
 * stream ending again without moving on is the film's real end (its last
 * seconds a provider's file may lack). A jump of the viewer's, or another
 * film, starts the relay elsewhere: its stream is a new one.
 */

/** A stream ending further than this from the film's known end was cut. */
export const RELAY_CUT_END_MARGIN_SECONDS = 5;

/** A restart that ends within this of where it began did not move on. */
export const RELAY_CUT_PROGRESS_SECONDS = 2;

/** The audio relay's side a restart needs (HtmlVideoAudioRelay). */
export interface RelayCutTarget {
    timeline(): {
        readonly offsetSeconds: number;
        readonly durationSeconds: number;
    } | null;
    seek(seconds: number, resume?: boolean): boolean;
}

export class RelayCutStream {
    /** The film second the relay's stream restarted at after a cut. */
    private restartedAt: number | null = null;

    /**
     * At `ended`: true when the relay's stream was cut short of the film and
     * the relay restarts at the second reached — the film did not end (no
     * next episode, no film written as finished).
     */
    restart(
        relay: RelayCutTarget | null | undefined,
        video: HTMLVideoElement
    ): boolean {
        const timeline = relay?.timeline();
        if (!relay || !timeline) return false;
        const second = this.restartAt(
            timeline.offsetSeconds,
            video.currentTime,
            timeline.durationSeconds
        );
        if (second === null) return false;
        // Short of the film's end by more than the margin, the relay keeps
        // the second as its stream's start (relaySeekTarget clamps nothing).
        relay.seek(second, true);
        this.restartedAt = second;
        return true;
    }

    /**
     * Where a stream that started at `offsetSeconds` and ended `currentTime`
     * into it should restart; null: the film's end — within the margin of
     * its length (`durationSeconds`; not finite, or 0, unknown: the end is
     * believed — a place is never below 0 minus the margin), or the last
     * restart's stream ending without moving on.
     */
    restartAt(
        offsetSeconds: number,
        currentTime: number,
        durationSeconds: number
    ): number | null {
        if (!Number.isFinite(durationSeconds) || !Number.isFinite(currentTime))
            return null;
        if (
            offsetSeconds === this.restartedAt &&
            currentTime <= RELAY_CUT_PROGRESS_SECONDS
        )
            return null;
        const place = offsetSeconds + currentTime;
        if (place >= durationSeconds - RELAY_CUT_END_MARGIN_SECONDS)
            return null;
        return place;
    }
}
