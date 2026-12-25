import mpegts from 'mpegts.js';
import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import { secondsPlayed } from '../web-video-support/hls-fatal-recovery';
import { MpegTsLiveRecovery } from '../web-video-support/mpegts-live-recovery';
import { LongPause } from '../web-video-support/long-pause';
import { PausedCut } from '../web-video-support/paused-cut';
import type { AskPlaceBeforeRestart } from '../web-video-support/place-before-restart';
import {
    mpegTsReceived,
    SilentStream,
} from '../web-video-support/silent-stream';
import { emitMpegTsPlaybackError } from './html-video-player-diagnostics';

export interface HtmlVideoMpegTsConfig {
    /** The element, read when a channel starts (a static view child). */
    readonly video: () => HTMLVideoElement;
    readonly isLive: () => boolean;
    readonly play: () => void;
    readonly emitPlaybackIssue: (issue: PlaybackDiagnostic) => void;
    /** A cut or closed channel starts again on the same URL (C96-2 B). */
    readonly onReconnecting?: () => void;
    /** The question before each restart, read when a channel starts. */
    readonly askPlace?: () => AskPlaceBeforeRestart | null;
    /** Another version may follow a channel that sends nothing. */
    readonly anotherVersion?: () => boolean;
    /** Somebody paused what was playing ({@link PausedCut}). */
    readonly paused: () => boolean;
    /** Cut in pause, a channel gives its place up until « Lecture ». */
    readonly onHeld?: () => void;
    /** An empty answer the element will never say itself. */
    readonly onAnsweredEmpty?: () => void;
}

/** What a stream the provider closed for good tells the panel. */
const CLOSED_FOR_GOOD = {
    type: 'NetworkError',
    details: 'UnrecoverableEarlyEof',
    info: { code: -1, msg: 'The provider closed the stream' },
};

/** What mpegts.js never says of a stream open and silent. */
const NOTHING_RECEIVED = {
    type: 'NetworkError',
    details: 'ConnectingTimeout',
    info: { code: -1, msg: 'Nothing received' },
};

/**
 * 5-TS-DEMANDE-DES-LE-DEPART-F5: how long the element has to say an empty
 * answer itself. Asked for at once, that answer can end before the element's
 * media source is open: mpegts.js then has nothing to end, and the element
 * waits for ever without an error. Its own error takes a few ms.
 */
const EMPTY_ANSWER_SAID_MS = 50;

/**
 * The HTML5 player's mpegts.js engine for a raw `.ts` stream. mpegts.js
 * reconnects only a file of known size: a live channel that played and that
 * the provider then cuts or closes starts again on a new engine (H26-5-1b,
 * {@link MpegTsLiveRecovery}); one that never played shows the panel.
 */
export class HtmlVideoMpegTs {
    /** The engine playing now; null between channels. */
    player: mpegts.Player | null = null;
    private recovery: MpegTsLiveRecovery | null = null;
    private longPause: LongPause | null = null;
    private silence: SilentStream | null = null;
    /** See {@link answeredEmpty}. */
    private endedEmpty = false;
    private emptyTimer: ReturnType<typeof setTimeout> | undefined;

    constructor(private readonly config: HtmlVideoMpegTsConfig) {}

    /**
     * 3R-VERSIONS-CHAINE-VIDE-TS-F4: the server answered the engine playing
     * now and closed without a picture (a dead channel's 200 of no byte).
     * mpegts.js ends its empty media source: the element's error that follows
     * tells neither the answer nor its status.
     */
    get answeredEmpty(): boolean {
        return this.endedEmpty;
    }

    /** Plays `url`; `beforeLoad` runs between media attachment and loading. */
    start(url: string, beforeLoad?: () => void): void {
        this.stop();
        this.recovery = new MpegTsLiveRecovery({
            isLive: () => this.config.isLive(),
            restart: () => {
                this.destroyEngine();
                this.startEngine(url);
            },
            secondsPlayed: () => secondsPlayed(this.config.video()),
            onReconnecting: () => this.config.onReconnecting?.(),
            askPlace: this.config.askPlace?.(),
            pausedCut: new PausedCut(this.config),
        });
        this.longPause = new LongPause(this.config.video(), () =>
            this.recovery?.rest(
                () => this.player?.unload(),
                () =>
                    emitMpegTsPlaybackError(
                        url,
                        CLOSED_FOR_GOOD,
                        this.config.emitPlaybackIssue,
                        this.player?.mediaInfo
                    )
            )
        );
        this.startEngine(url, beforeLoad);
    }

    /** Another source, or none: the engine goes and no restart waits. */
    stop(): void {
        this.silence?.stop();
        this.silence = null;
        this.longPause?.stop();
        this.longPause = null;
        this.recovery?.dispose();
        this.recovery = null;
        this.destroyEngine();
    }

    private startEngine(url: string, beforeLoad?: () => void): void {
        const engine = mpegts.createPlayer(
            {
                type: 'mpegts',
                isLive: this.config.isLive(),
                url: url,
            },
            // Asked for at once: by default, it waits until the element has
            // opened its media source, once the page is drawn. What comes
            // before is kept for it (5-TS-DEMANDE-DES-LE-DEPART-F5).
            { deferLoadAfterSourceOpen: false }
        );
        this.player = engine;
        let parsed = false;
        engine.attachMediaElement(this.config.video());
        beforeLoad?.();
        // A replaced engine's late events are not the channel's.
        const current = () => this.player === engine;
        const fail = (error: {
            type: string;
            details: string;
            info: unknown;
        }): void =>
            emitMpegTsPlaybackError(
                url,
                error,
                this.config.emitPlaybackIssue,
                engine.mediaInfo
            );
        const failed = (type: string, details: string, info: unknown): void => {
            if (!current()) return;
            this.silence?.stop();
            const failNow = () => fail({ type, details, info });
            if (!this.recovery?.handleError(type, details, info, failNow))
                failNow();
        };
        engine.on(mpegts.Events.ERROR, failed);
        // The first engine only: the next ones start a channel that played.
        if (this.config.isLive())
            this.silence ??= new SilentStream(mpegTsReceived(engine), {
                paused: () => this.config.video().paused,
                another: () => this.config.anotherVersion?.() ?? false,
                silent: () => {
                    const { type, details, info } = NOTHING_RECEIVED;
                    engine.unload();
                    failed(type, details, info);
                },
            });
        engine.on(mpegts.Events.MEDIA_INFO, () => {
            if (!current()) return;
            parsed = true;
            this.silence?.stop();
            this.recovery?.markPlaying();
        });
        engine.on(mpegts.Events.LOADING_COMPLETE, () => {
            if (!current()) return;
            this.silence?.stop();
            // Complete: a 2xx read to its end (a refusal is an ERROR).
            this.endedEmpty = !parsed;
            if (this.endedEmpty) this.sayIfSilent();
            this.recovery?.handleEnd(() => fail(CLOSED_FOR_GOOD));
        });
        engine.load();
        this.config.play();
    }

    /** Said only of an element without an error that received nothing. */
    private sayIfSilent(): void {
        this.emptyTimer = setTimeout(() => {
            const video = this.config.video();
            if (!video.error && !video.readyState)
                this.config.onAnsweredEmpty?.();
        }, EMPTY_ANSWER_SAID_MS);
    }

    private destroyEngine(): void {
        const player = this.player;
        this.player = null;
        this.endedEmpty = false;
        clearTimeout(this.emptyTimer);
        if (!player) {
            return;
        }
        player.pause();
        player.unload();
        player.detachMediaElement();
        player.destroy();
    }
}
