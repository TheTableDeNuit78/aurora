import {
    applyVideoSpeed,
    LIVE_EDGE_MARGIN_SECONDS,
    readHeldRange,
    readVideoIsLive,
    type WebVideoMetadataOptions,
} from './web-video-controls.media-helpers';

/** Past it, a silence is an outage, no longer the way the channel comes in. */
const LONGEST_SILENCE_SECONDS = 15;

/**
 * Watched faster than it comes in, a channel catches up with its present, runs
 * dry, stops, and would start again as fast, without end (APK-MOBILE.md,
 * 4.24). It comes in pieces, some 10 s apart: it goes back to 1x while it
 * still holds the longest silence heard between two of them, so its picture
 * never stops (DEFAUT-CHAINE-PLUS-VITE-FIGE-UNE-FOIS-F3).
 */
export class LiveChannelPace {
    private heldEnd: number | null = null;
    private cameAt = 0;
    private silenceSeconds = 0;

    constructor(
        private readonly video: HTMLVideoElement,
        private readonly options: WebVideoMetadataOptions
    ) {}

    /** Called on each event of the video. */
    follow(event?: Event): void {
        const { video } = this;
        if (event?.type === 'emptied') {
            // Another source: a channel comes in its own way.
            this.heldEnd = null;
            this.silenceSeconds = 0;
        }
        if (!readVideoIsLive(video, this.options)) {
            return;
        }
        const aheadSeconds = this.listen(event);
        const dry =
            event?.type === 'waiting' ||
            (aheadSeconds !== null &&
                aheadSeconds <= this.silenceSeconds + LIVE_EDGE_MARGIN_SECONDS);
        // A jump empties it for a moment too: that one keeps its speed.
        if (dry && !video.seeking && video.playbackRate > 1) {
            applyVideoSpeed(video, 1);
        }
    }

    /** Hears what came in; returns what is held ahead of the picture. */
    private listen(event?: Event): number | null {
        const { video } = this;
        const end = readHeldRange(video)?.end ?? null;
        const now = performance.now();
        // Paused or jumping, its events are rare: no silence can be told.
        const heard =
            this.heldEnd !== null &&
            !video.paused &&
            !video.seeking &&
            event?.type !== 'play' &&
            event?.type !== 'seeked';
        if (heard) {
            this.silenceSeconds = Math.min(
                LONGEST_SILENCE_SECONDS,
                Math.max(this.silenceSeconds, (now - this.cameAt) / 1000)
            );
        }
        if (!heard || end !== this.heldEnd) {
            this.cameAt = now;
        }
        this.heldEnd = end;
        return end === null ? null : end - video.currentTime;
    }
}
