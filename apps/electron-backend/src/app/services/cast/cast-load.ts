import type { MediaStatusEntry } from './cast-receiver';
import type { CastItem } from './cast-run';

/**
 * What a Cast TV is asked to load (C275 b): the whole film as an HLS VOD
 * list when the relay has one, else the relay's progressive stream.
 *
 * Hugo, 1 Dec. 2026 at 15:47, on his TV: « quand je fais 30 secondes, plus
 * loin à droite […] l'écran repasse sur l'accueil de base sur la télé […]
 * je pouvais pas voir combien dure le film. C'était comme si un peu une
 * chaîne TV. » The progressive stream has no byte ranges, so it goes as
 * LIVE: the TV shows no length, and a jump loads it again. A whole VOD list
 * of fMP4 segments gives the TV the film's length, its remote seeks on its
 * own, and a jump is a SEEK (a Google TV played such a list at once, with
 * its length, and seeked in about 1 s: heyarr-kmp PR #249).
 */

/** How long the TV has to play an HLS film before the stream of today goes. */
export const HLS_FALLBACK_MS = 15_000;

export interface CastLoadSource {
    /** The relay's progressive stream, its `?start=` included. */
    readonly url: string;
    /** The whole film's HLS list, or null: `url` goes, as LIVE. */
    readonly hlsUrl: string | null;
    /** Where the film starts, in its own seconds. */
    readonly startSeconds: number;
    readonly durationSeconds: number | null;
}

/** The LOAD message for `item`, as Google's Default Media Receiver reads it. */
export function buildLoad(
    item: CastItem,
    source: CastLoadSource
): Record<string, unknown> {
    const metadata = {
        // An episode goes as GENERIC (0): its « S1 · É5 · title »
        // subtitle is shown under the series name. As TV_SHOW (2),
        // the TV ignores `subtitle` and shows the series name only
        // (seen on the Freebox Player POP; Hugo, 1 Dec. 2026 at 13:51:
        // « Le 2eme j'aime bien s1 e5 »). A film stays MOVIE (1).
        metadataType: item.contentInfo?.contentType === 'episode' ? 0 : 1,
        title: item.title,
        ...(item.subtitle ? { subtitle: item.subtitle } : {}),
        ...(item.poster ? { images: [{ url: item.poster }] } : {}),
    };
    if (!source.hlsUrl) {
        // The relay starts at `startSeconds` itself: the TV's clock, at 0.
        return {
            type: 'LOAD',
            autoplay: true,
            currentTime: 0,
            media: {
                contentId: source.url,
                contentType: 'video/mp4',
                streamType: 'LIVE',
                metadata,
            },
        };
    }
    // The list holds the whole film: the TV starts at the resume point
    // itself, and its clock is the film's. The receiver's player needs the
    // segment formats named to read fMP4 segments.
    return {
        type: 'LOAD',
        autoplay: true,
        currentTime: source.startSeconds,
        media: {
            contentId: source.hlsUrl,
            contentType: 'application/x-mpegURL',
            streamType: 'BUFFERED',
            hlsSegmentFormat: 'fmp4',
            hlsVideoSegmentFormat: 'fmp4',
            ...(source.durationSeconds
                ? { duration: source.durationSeconds }
                : {}),
            metadata,
        },
    };
}

/** Sends a message to the film on the TV; settles once the TV answered. */
export type CastMediaSend = (
    message: Record<string, unknown>
) => Promise<unknown>;

/**
 * Whether this session's films go as HLS, and the way back to the stream of
 * today. Hugo's Freebox cannot be tried (1 Dec. 2026 at 15:57: « Je lance
 * rien sur la télé Freebox »): a TV that refuses the list, fails it, or does
 * not play it in time gets the progressive stream instead, for the rest of
 * the session. Once the TV has played a list, its error is the film's, as
 * with the stream of today.
 */
export class CastHls {
    /** The film loading or playing now went as HLS. */
    private active = false;
    /** The TV has played it: the list works on this TV. */
    private played = false;
    private refused = false;
    private held = false;
    private seekCount = 0;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private readonly waitMs: number;

    constructor(
        waitMs: number | undefined,
        private readonly fallBack: () => void
    ) {
        this.waitMs = waitMs ?? HLS_FALLBACK_MS;
    }

    /** A jump is a SEEK: the film is an HLS list the TV has played. */
    get canSeek(): boolean {
        return this.active && this.played;
    }

    /** A SEEK the TV has not answered: its clock may still say where it was. */
    get seeking(): boolean {
        return this.held;
    }

    /**
     * A film about to load: its HLS list, or null when the stream of today
     * goes (no list, or the TV refused one in this session). The TV then has
     * `waitMs` to play the list.
     */
    begin(hlsUrl: string | null | undefined): string | null {
        this.halt();
        this.played = false;
        this.held = false;
        if (!hlsUrl || this.refused) return null;
        this.active = true;
        this.timer = setTimeout(() => this.refuse(), this.waitMs);
        return hlsUrl;
    }

    /**
     * A status of the film on the TV. PLAYING, or PAUSED (only a film that
     * opened can be paused), proves the list plays; an error or an end
     * before that is the list refused. True when the stream of today goes.
     */
    heard(entry: MediaStatusEntry): boolean {
        const state = entry.playerState;
        if (state === 'PLAYING' || state === 'PAUSED') {
            this.played = true;
            this.clearTimer();
            return false;
        }
        const reason = entry.idleReason;
        const failed = reason === 'ERROR' || reason === 'FINISHED';
        return state === 'IDLE' && failed && this.refuse();
    }

    /**
     * The TV failed the HLS film before playing it: the stream of today goes,
     * once. False when the film is not an HLS one still on trial.
     */
    refuse(): boolean {
        this.clearTimer();
        if (!this.active || this.played) return false;
        this.active = false;
        this.refused = true;
        this.fallBack();
        return true;
    }

    /**
     * A jump in the list: a SEEK, the film playing on after it. The TV's
     * clock is not read until it has answered the last SEEK sent, so the bar
     * never shows the second it left.
     */
    seek(seconds: number, send: CastMediaSend): void {
        const mine = ++this.seekCount;
        const answered = () => {
            if (mine === this.seekCount) this.held = false;
        };
        this.held = true;
        void send({
            type: 'SEEK',
            currentTime: seconds,
            resumeState: 'PLAYBACK_START',
        }).then(answered, answered);
    }

    /** The session stops or ends: nothing may load the film again. */
    halt(): void {
        this.active = false;
        this.clearTimer();
    }

    private clearTimer(): void {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
    }
}
