import Hls, {
    ErrorDetails,
    ErrorTypes,
    type ErrorData,
    type ManifestParsedData,
} from 'hls.js';
import { HlsFatalRecovery } from '../web-video-support/hls-fatal-recovery';
import {
    HLS_LIVE_FIRST_PIECE,
    showFirstPieceAsItComes,
} from '../web-video-support/hls-live-first-piece';
import { HlsListAgain } from '../web-video-support/hls-list-again';
import type { HlsListAhead } from '../web-video-support/hls-list-ahead';
import {
    HLS_LIVE_HELD,
    jumpWhatTheListDropped,
} from '../web-video-support/hls-live-held';
import type { HlsWorkerHandover } from '../web-video-support/hls-worker-handover';
import { LongPause } from '../web-video-support/long-pause';
import { PausedCut } from '../web-video-support/paused-cut';
import { hlsReceived, SilentStream } from '../web-video-support/silent-stream';
import { relayClosing } from './html-video-audio-relay-bridge';
import { firstPieceTold, type ListedSound } from './html-video-list-sound';
import type { HtmlVideoMpegTsConfig } from './html-video-mpegts';
import { noPictureNotice } from './html-video-no-picture';
import {
    emitFatalHlsPlaybackError,
    emitUnsupportedHlsManifestCodecs,
} from './html-video-player-diagnostics';

/** A channel left in pause, whose account does not answer at « Lecture ». */
const LEFT_IN_PAUSE: ErrorData = {
    type: ErrorTypes.NETWORK_ERROR,
    details: ErrorDetails.LEVEL_LOAD_TIMEOUT,
    fatal: true,
    error: new Error('Left in pause'),
};

/** A channel that receives nothing any more ({@link SilentStream}). */
const nothingReceived = (listed: boolean): ErrorData => ({
    type: ErrorTypes.NETWORK_ERROR,
    details: listed
        ? ErrorDetails.FRAG_LOAD_TIMEOUT
        : ErrorDetails.MANIFEST_LOAD_TIMEOUT,
    fatal: true,
    error: new Error('Nothing received'),
});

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
    private longPause: LongPause | null = null;
    private silence: SilentStream | null = null;
    private stopJumping: (() => void) | null = null;

    /**
     * What both live engines ask of the player is the same; `handover` hands
     * the worker that cuts a channel up to the next channel, `ahead` a
     * channel's list asked as the button went down on it.
     */
    constructor(
        private readonly config: HtmlVideoMpegTsConfig,
        private readonly handover: HlsWorkerHandover,
        private readonly ahead: HlsListAhead
    ) {
        ahead.opens(this, Hls.DefaultConfig);
    }

    /**
     * Plays `url`, the engine before it stopped; `beforeLoad` runs between
     * media attachment and loading.
     */
    start(url: string, beforeLoad: (hls: Hls) => void): void {
        const isLive = this.config.isLive();
        // What played before by a relay is over first: its ffmpeg holds the
        // account's one place. A list takes none: its pieces alone wait.
        const closing = relayClosing();
        const list = isLive ? new HlsListAgain(url) : undefined;
        const hls: Hls = this.handover.start({
            ...(list
                ? {
                      ...HLS_LIVE_HELD,
                      ...HLS_LIVE_FIRST_PIECE,
                      pLoader: list.loader(this.ahead.loader()),
                      fLoader: firstPieceTold((sound) => {
                          if (this.player === hls)
                              this.unheard(hls, url, sound);
                      }),
                  }
                : {}),
            ...(closing ? { autoStartLoad: false } : {}),
        });
        this.player = hls;
        this.recovery = new HlsFatalRecovery(hls, {
            url,
            isLive: () => this.config.isLive(),
            play: () => this.config.play(),
            onReconnecting: () => this.config.onReconnecting?.(),
            askPlace: this.config.askPlace?.(),
            pausedCut: new PausedCut(this.config),
            list,
        });
        this.longPause = new LongPause(this.config.video(), () =>
            this.recovery?.rest(LEFT_IN_PAUSE, () =>
                this.fail(url, LEFT_IN_PAUSE)
            )
        );
        if (isLive) this.silence = this.watchSilence(hls, url);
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
        if (isLive) {
            showFirstPieceAsItComes(hls, this.config.video());
            this.stopJumping = jumpWhatTheListDropped(hls, this.config.video());
        }
        beforeLoad(hls);
        hls.loadSource(url);
        void closing?.then(() => {
            if (this.player !== hls) return;
            // Its list loaded again after a cut starts by itself.
            hls.config.autoStartLoad = true;
            hls.startLoad();
        });
        this.config.play();
    }

    /** Another source, or none: the engine goes and no reload waits. */
    stop(): void {
        this.silence?.stop();
        this.silence = null;
        this.stopJumping?.();
        this.stopJumping = null;
        this.longPause?.stop();
        this.longPause = null;
        this.recovery?.dispose();
        this.recovery = null;
        const hls = this.player;
        this.player = null;
        if (hls) this.handover.leave(hls);
    }

    /** The player itself goes. */
    destroy(): void {
        this.stop();
        this.ahead.closes(this);
    }

    /** Something else than a channel plays: the worker ends too. */
    release(): void {
        this.handover.release();
    }

    /**
     * Its `.ts` may need the relay to be heard, or Android's player in the
     * phone app (4.24); black, it shows more anyway.
     */
    private unheard(hls: Hls, url: string, sound: ListedSound): void {
        const { mute, relayed, black, oldPicture } = sound;
        const { liveSound, phone } = this.config;
        const heard = !relayed || liveSound?.available || phone?.().isThere();
        if (!black && !(mute && heard)) return;
        if (this.config.playTs?.(sound) || !oldPicture) return;
        // DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6: no `.ts` for the relay to
        // convert. Said once hls.js is done with the piece that tells it.
        setTimeout(() => {
            if (this.player !== hls) return;
            this.stop();
            this.config.emitPlaybackIssue(noPictureNotice(url));
        });
    }

    /** Silent, hls.js stops as at a fatal error: one that played reloads. */
    private watchSilence(hls: Hls, url: string): SilentStream {
        let listed = false;
        let played = false;
        hls.on(Hls.Events.MANIFEST_PARSED, () => (listed = true));
        hls.on(Hls.Events.FRAG_BUFFERED, () => (played = true));
        return new SilentStream({
            video: this.config.video(),
            received: hlsReceived(hls),
            soon: () => played || !!this.config.anotherVersion?.(),
            silent: () => {
                const { recovery } = this;
                // Stopped already, after a cut: its reload waits.
                if (!recovery || recovery.inCharge) return;
                const data = nothingReceived(listed);
                const fail = (): void => this.fail(url, data);
                hls.stopLoad();
                this.config.onHeld?.('silent');
                if (!recovery.handleSilence(data, fail)) fail();
            },
        });
    }

    private handleManifestParsed(url: string, data: ManifestParsedData): void {
        emitUnsupportedHlsManifestCodecs(
            url,
            data,
            this.config.emitPlaybackIssue
        );
    }

    private handleError(url: string, data: ErrorData): void {
        const fail = (): void => this.fail(url, data);
        if (!this.recovery?.handle(data, fail)) fail();
    }

    private fail(url: string, data: ErrorData): void {
        // hls.js lets go of a silent piece every 10 s, and goes on.
        if (data.fatal) this.silence?.stop();
        emitFatalHlsPlaybackError(
            url,
            data,
            this.config.emitPlaybackIssue,
            this.player?.levels ?? []
        );
    }
}
