import Hls, { type ErrorData, type ManifestParsedData } from 'hls.js';
import { HlsFatalRecovery } from '../web-video-support/hls-fatal-recovery';
import {
    HLS_LIVE_FIRST_PIECE,
    showFirstPieceAsItComes,
} from '../web-video-support/hls-live-first-piece';
import type { HlsListAhead } from '../web-video-support/hls-list-ahead';
import { HLS_LIVE_HELD } from '../web-video-support/hls-live-held';
import type { HlsWorkerHandover } from '../web-video-support/hls-worker-handover';
import { PausedCut } from '../web-video-support/paused-cut';
import type { HtmlVideoMpegTsConfig } from './html-video-mpegts';
import {
    emitFatalHlsPlaybackError,
    emitUnsupportedHlsManifestCodecs,
} from './html-video-player-diagnostics';

/**
 * The HTML5 player's hls.js engine: an HLS manifest, or a raw `.ts` stream
 * where mpegts.js is unavailable. A played stream comes back by itself after
 * a fatal error (H26-5-1, {@link HlsFatalRecovery}). Kept out of
 * `html-video-player.component.ts` (its 400 lines of `max-lines`).
 */
export class HtmlVideoHls {
    /** The engine playing now; null between channels. */
    player: Hls | null = null;
    private recovery: HlsFatalRecovery | null = null;

    /**
     * What both live engines ask of the player is the same; `handover` hands
     * the worker that cuts a channel up to the next channel, `ahead` a
     * channel's list asked as the button went down on it.
     */
    constructor(
        private readonly config: HtmlVideoMpegTsConfig,
        private readonly handover: HlsWorkerHandover,
        private readonly ahead: HlsListAhead
    ) {}

    /**
     * Plays `url`, the engine before it stopped; `beforeLoad` runs between
     * media attachment and loading.
     */
    start(url: string, beforeLoad: (hls: Hls) => void): void {
        const isLive = this.config.isLive();
        const hls = this.handover.start(
            isLive
                ? {
                      ...HLS_LIVE_HELD,
                      ...HLS_LIVE_FIRST_PIECE,
                      pLoader: this.ahead.loader(),
                  }
                : {}
        );
        if (isLive) this.ahead.plays(this, Hls.DefaultConfig);
        this.player = hls;
        this.recovery = new HlsFatalRecovery(hls, {
            url,
            isLive: () => this.config.isLive(),
            play: () => this.config.play(),
            onReconnecting: () => this.config.onReconnecting?.(),
            askPlace: this.config.askPlace?.(),
            pausedCut: new PausedCut(this.config),
        });
        // A replaced engine's late events are not the channel's.
        hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
            if (this.player !== hls) return;
            this.handleManifestParsed(url, data);
        });
        hls.on(Hls.Events.ERROR, (_, data) => {
            if (this.player !== hls) return;
            this.handleError(url, data);
        });
        hls.attachMedia(this.config.video());
        if (isLive) showFirstPieceAsItComes(hls, this.config.video());
        beforeLoad(hls);
        hls.loadSource(url);
        this.config.play();
    }

    /** Another source, or none: the engine goes and no reload waits. */
    stop(): void {
        this.ahead.stopped(this);
        this.recovery?.dispose();
        this.recovery = null;
        const hls = this.player;
        this.player = null;
        if (hls) this.handover.leave(hls);
    }

    /** Something else than a channel plays: the worker ends too. */
    release(): void {
        this.handover.release();
    }

    private handleManifestParsed(url: string, data: ManifestParsedData): void {
        emitUnsupportedHlsManifestCodecs(
            url,
            data,
            this.config.emitPlaybackIssue
        );
    }

    private handleError(url: string, data: ErrorData): void {
        const fail = (): void =>
            emitFatalHlsPlaybackError(
                url,
                data,
                this.config.emitPlaybackIssue,
                this.player?.levels ?? []
            );
        if (!this.recovery?.handle(data, fail)) fail();
    }
}
