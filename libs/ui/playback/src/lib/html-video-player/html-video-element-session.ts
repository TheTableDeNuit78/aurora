import { createDevLogger } from '@iptvnator/shared/interfaces';
import {
    InlinePlaybackPlayer,
    type PlaybackDiagnostic,
    classifyNativePlaybackIssue,
    createPlaybackSourceMetadata,
} from '@iptvnator/playback/util';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';

const debugHtmlPlayer = createDevLogger('HtmlVideoPlayer');

export interface HtmlVideoElementSessionConfig {
    video: HTMLVideoElement;
    getChannelUrl: () => string | undefined;
    getStartTime: () => number;
    emitPlaybackIssue: (issue: PlaybackDiagnostic | null) => void;
    emitTimeUpdate: (value: PlayerTimeUpdate) => void;
    emitPlaybackEnded: () => void;
    emitPlaybackStarted?: () => void;
    /**
     * Set while the audio relay plays: the element counts from the relay's
     * start, the film from 0. The relay already starts at the resume point.
     */
    timeline?: () => {
        readonly offsetSeconds: number;
        readonly durationSeconds: number;
    } | null;
}

/**
 * What a failed `<source>` tells: nothing but its failure. The element's own
 * `error` said MEDIA_ERR_SRC_NOT_SUPPORTED (4) for a file set on `src`.
 */
const SOURCE_FAILURE = { code: 4 } as const;

export class HtmlVideoElementSession {
    private attached = false;

    /**
     * Heard in the capture phase: an `error` does not bubble, and a `<source>`
     * that cannot load raises its error on itself, never on the element, whose
     * `error` stays null (html-video-audio-relay-element.ts, its
     * `loadRelayStream`). Listening on the element alone left a file the
     * browser cannot read black at 0:00, without the notice nor MPV and VLC
     * (3 Dec 2026, C316 b: HTML5 became the default player).
     */
    private readonly handleNativePlaybackError = (event: Event): void => {
        const video = this.config.video;
        const target = event.target;
        if (
            target !== video &&
            // A replaced <source> is out of the element: its error never
            // reaches here.
            (!(target instanceof HTMLSourceElement) ||
                // The audio relay's own <source>: it tries a refused jump
                // again, or gives the film back.
                this.config.timeline?.())
        ) {
            return;
        }
        const url = this.config.getChannelUrl() ?? video.currentSrc;
        this.config.emitPlaybackIssue(
            classifyNativePlaybackIssue(
                target === video ? video.error : SOURCE_FAILURE,
                createPlaybackSourceMetadata({
                    url,
                    player: InlinePlaybackPlayer.Html5,
                })
            )
        );
    };

    private readonly handlePlaying = (): void => {
        this.clearPlaybackIssue();
        this.config.emitPlaybackStarted?.();
    };

    private readonly clearPlaybackIssue = (): void => {
        this.config.emitPlaybackIssue(null);
    };

    private readonly handleVolumeChange = (): void => {
        const currentVolume = this.config.video.volume;
        debugHtmlPlayer('Volume changed to:', currentVolume);
        localStorage.setItem('volume', currentVolume.toString());
    };

    private readonly handleLoadedMetadata = (): void => {
        // The relay was started at the resume point (and at every jump):
        // its 0 is already there, and its stream cannot seek.
        if (this.config.timeline?.()) {
            return;
        }
        const startTime = this.config.getStartTime();
        if (startTime > 0) {
            this.config.video.currentTime = startTime;
        }
    };

    private readonly handleTimeUpdate = (): void => {
        const video = this.config.video;
        const timeline = this.config.timeline?.() ?? null;
        this.config.emitTimeUpdate({
            currentTime: (timeline?.offsetSeconds ?? 0) + video.currentTime,
            duration:
                timeline && timeline.durationSeconds > 0
                    ? timeline.durationSeconds
                    : video.duration,
            playing: !video.paused && !video.seeking,
        });
    };

    private readonly handlePlaybackEnded = (): void => {
        this.config.emitPlaybackEnded();
    };

    private readonly listeners: ReadonlyArray<
        readonly [event: string, listener: EventListener]
    > = [
        ['volumechange', this.handleVolumeChange],
        ['loadedmetadata', this.handleLoadedMetadata],
        ['timeupdate', this.handleTimeUpdate],
        ['loadeddata', this.clearPlaybackIssue],
        ['playing', this.handlePlaying],
        ['ended', this.handlePlaybackEnded],
    ];

    constructor(private readonly config: HtmlVideoElementSessionConfig) {}

    attach(): void {
        if (this.attached) {
            return;
        }
        this.attached = true;
        for (const [event, listener] of this.listeners) {
            this.config.video.addEventListener(event, listener);
        }
        this.config.video.addEventListener(
            'error',
            this.handleNativePlaybackError,
            true
        );
    }

    play(): void {
        const playPromise = this.config.video.play();
        if (playPromise === undefined) {
            return;
        }

        // Autoplay failures are surfaced by the surrounding player UI. Caption
        // state is owned by WebVideoSourceTracks, which tracks the active
        // source engine instead of guessing once when playback starts.
        void playPromise.catch(() => undefined);
    }

    destroy(): void {
        if (!this.attached) {
            return;
        }
        this.attached = false;
        for (const [event, listener] of this.listeners) {
            this.config.video.removeEventListener(event, listener);
        }
        this.config.video.removeEventListener(
            'error',
            this.handleNativePlaybackError,
            true
        );
    }
}
