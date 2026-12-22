import type Artplayer from 'artplayer';
import type { Option } from 'artplayer';
import Hls, { type ErrorData, type ManifestParsedData } from 'hls.js';
import mpegts from 'mpegts.js';
import type { ChannelDrm } from '@iptvnator/shared/interfaces';
import {
    InlinePlaybackPlayer,
    type PlaybackDiagnostic,
    classifyHlsPlaybackIssue,
    classifyMpegTsPlaybackIssue,
    classifyUnsupportedHlsManifestCodecs,
    createHlsPlaybackEvidence,
    createMpegTsPlaybackEvidence,
    createPlaybackSourceMetadata,
    collectPlaybackCodecs,
} from '@iptvnator/playback/util';
import { isBrowserMediaTypeSupported } from '../web-video-support/browser-media-type-support';
import { HlsFatalRecovery } from '../web-video-support/hls-fatal-recovery';
import { MpegTsLiveRecovery } from '../web-video-support/mpegts-live-recovery';
import { hlsWorkerConfig } from '../web-video-support/hls-worker-config';
import type { WebVideoControlsAdapter } from '../player-controls';
import type { ShakaModuleLoader } from '../shaka-engine/shaka-module.types';
import { ShakaVideoSession } from '../shaka-engine/shaka-video-session';
import {
    type WebVideoControlsSource,
    WebVideoSourceControlsBridge,
} from '../web-video-support/web-video-source-controls.bridge';
import { WebVideoSourceTracks } from '../web-video-support/web-video-source-tracks';
import { addHlsAudioTrackSettings } from './art-player-audio-tracks';
import { ART_PLAYER_NATIVE_SOURCE_TYPE } from './art-player-setup';

export interface ArtPlayerSourceSessionConfig {
    sharedControls: boolean;
    controlsAdapter: WebVideoControlsAdapter;
    isLive: () => boolean;
    showCaptions: () => boolean;
    emitPlaybackIssue: (issue: PlaybackDiagnostic) => void;
    /** A cut stream starts again on the same URL (C96-2 B). */
    onReconnecting?: () => void;
    /** DRM config of the active channel, used by the DASH (`mpd`) engine. */
    getDrm?: () => ChannelDrm | undefined;
    /** Test seam for the lazily imported shaka-player module. */
    loadShaka?: ShakaModuleLoader;
}

/**
 * Owns ArtPlayer's custom source engines and the shared-controls track bridge.
 *
 * A session belongs to one ArtPlayer instance. Its customType callbacks use the
 * callback-local `art` argument and become no-ops after destroy, so ArtPlayer's
 * delayed URL dispatch cannot mutate a newer component player.
 */
export class ArtPlayerSourceSession {
    readonly customType: NonNullable<Option['customType']> = {
        m3u8: (video, url, art) => this.startHls(video, url, art),
        mpd: (video, url) => this.startDash(video, url),
        ts: (video, url) => this.startMpegTs(video, url),
        [ART_PLAYER_NATIVE_SOURCE_TYPE]: (video, url) =>
            this.startNative(video, url),
    };

    private player: Artplayer | null = null;
    private controlsBridge: WebVideoSourceControlsBridge | null = null;
    /**
     * Legacy (ArtPlayer chrome) counterpart of {@link controlsBridge}: keeps
     * the `showCaptions` preference authoritative without a controls adapter.
     */
    private captionTracks: WebVideoSourceTracks | null = null;
    private pendingControlsSource: WebVideoControlsSource = { kind: 'native' };
    private hls: Hls | null = null;
    /** Brings a played stream back after a fatal hls.js error (H26-5-1). */
    private hlsRecovery: HlsFatalRecovery | null = null;
    private hlsManifestListener:
        ((event: unknown, data: ManifestParsedData) => void) | null = null;
    private hlsErrorListener:
        ((event: unknown, data: ErrorData) => void) | null = null;
    private mpegTsPlayer: mpegts.Player | null = null;
    private mpegTsErrorListener:
        ((type: unknown, details: unknown, info: unknown) => void) | null =
        null;
    private mpegTsMediaInfoListener: (() => void) | null = null;
    private mpegTsCompleteListener: (() => void) | null = null;
    /** Brings a played live `.ts` channel back after a cut (H26-5-1b). */
    private mpegTsRecovery: MpegTsLiveRecovery | null = null;
    private shakaSession: ShakaVideoSession | null = null;
    private destroyed = false;

    constructor(private readonly config: ArtPlayerSourceSessionConfig) {}

    attach(player: Artplayer): void {
        if (this.destroyed || this.player) {
            return;
        }

        this.player = player;
        if (!this.config.sharedControls) {
            this.captionTracks = new WebVideoSourceTracks({
                video: player.video,
                showCaptions: this.config.showCaptions,
                vendorCaptionControls: true,
            });
            this.captionTracks.setSource(this.pendingControlsSource);
            return;
        }

        const bridge = new WebVideoSourceControlsBridge({
            video: player.video,
            adapter: this.config.controlsAdapter,
            isLive: this.config.isLive,
            showCaptions: this.config.showCaptions,
        });
        this.controlsBridge = bridge;
        bridge.attach();
        bridge.setSource(this.pendingControlsSource);
    }

    refreshInputs(): void {
        this.controlsBridge?.refreshInputs();
        this.captionTracks?.refreshInputs();
    }

    resolveDuration(fallbackDuration: number): number {
        const correctedDuration = this.controlsBridge?.readDuration() ?? NaN;
        return Number.isNaN(correctedDuration)
            ? fallbackDuration
            : correctedDuration;
    }

    destroy(): void {
        if (this.destroyed) {
            return;
        }

        this.destroyed = true;
        this.controlsBridge?.destroy();
        this.controlsBridge = null;
        this.captionTracks?.destroy();
        this.captionTracks = null;
        this.destroyHls();
        this.destroyMpegTs();
        this.shakaSession?.destroy();
        this.shakaSession = null;
        this.player = null;
    }

    private startHls(
        video: HTMLVideoElement,
        url: string,
        art: Artplayer
    ): void {
        if (this.destroyed) {
            return;
        }

        this.prepareForSourceChange();
        if (Hls.isSupported()) {
            const hls = new Hls(hlsWorkerConfig());
            this.hls = hls;
            this.hlsRecovery = new HlsFatalRecovery(hls, {
                url,
                isLive: this.config.isLive,
                play: () => {
                    const playResult = video.play();
                    if (playResult) {
                        void playResult.catch(() => undefined);
                    }
                },
                onReconnecting: () => this.config.onReconnecting?.(),
            });
            this.hlsManifestListener = (_event, data) => {
                if (this.destroyed || this.hls !== hls) {
                    return;
                }
                this.handleHlsManifestParsed(url, data);
            };
            this.hlsErrorListener = (_event, data) => {
                if (this.destroyed || this.hls !== hls) {
                    return;
                }
                this.handleHlsError(url, data);
            };
            hls.on(Hls.Events.MANIFEST_PARSED, this.hlsManifestListener);
            hls.on(Hls.Events.ERROR, this.hlsErrorListener);
            hls.attachMedia(video);
            this.bindControlsSource({ kind: 'hls', hls });
            hls.loadSource(url);
            if (!this.config.sharedControls) {
                addHlsAudioTrackSettings(art, hls);
            }
            return;
        }

        if (video.canPlayType('application/vnd.apple.mpegurl')) {
            video.src = url;
            this.bindControlsSource({ kind: 'native' });
        }
    }

    private startMpegTs(video: HTMLVideoElement, url: string): void {
        if (this.destroyed) {
            return;
        }

        this.prepareForSourceChange();
        if (!mpegts.isSupported()) {
            return;
        }
        this.mpegTsRecovery = new MpegTsLiveRecovery({
            isLive: this.config.isLive,
            restart: () => {
                if (this.destroyed) {
                    return;
                }
                this.destroyMpegTsEngine();
                this.createMpegTsEngine(video, url);
            },
            onReconnecting: () => this.config.onReconnecting?.(),
        });
        this.createMpegTsEngine(video, url, () =>
            this.bindControlsSource({ kind: 'mpegts' })
        );
    }

    /** One mpegts.js engine; a restart after a cut (H26-5-1b) makes another
     * on the same channel. */
    private createMpegTsEngine(
        video: HTMLVideoElement,
        url: string,
        beforeLoad?: () => void
    ): void {
        const engine = mpegts.createPlayer({
            type: 'mpegts',
            isLive: this.config.sharedControls ? this.config.isLive() : true,
            url,
        });
        this.mpegTsPlayer = engine;
        const current = () => !this.destroyed && this.mpegTsPlayer === engine;
        this.mpegTsMediaInfoListener = () => {
            if (current()) this.mpegTsRecovery?.markPlaying();
        };
        this.mpegTsCompleteListener = () => {
            if (current()) this.mpegTsRecovery?.handleEnd();
        };
        this.mpegTsErrorListener = (type, details, info) => {
            if (!current()) {
                return;
            }
            if (this.mpegTsRecovery?.handleError(type, details, info)) {
                return;
            }
            this.config.emitPlaybackIssue(
                classifyMpegTsPlaybackIssue(
                    createMpegTsPlaybackEvidence(type, details, info),
                    {
                        ...this.createSourceMetadata(url, 'video/mp2t'),
                        ...collectPlaybackCodecs([engine.mediaInfo ?? {}]),
                    }
                )
            );
        };

        engine.attachMediaElement(video);
        beforeLoad?.();
        engine.on(mpegts.Events.ERROR, this.mpegTsErrorListener);
        engine.on(mpegts.Events.MEDIA_INFO, this.mpegTsMediaInfoListener);
        engine.on(mpegts.Events.LOADING_COMPLETE, this.mpegTsCompleteListener);
        engine.load();
        const playResult = engine.play();
        if (playResult) {
            void playResult.catch(() => undefined);
        }
    }

    private startDash(video: HTMLVideoElement, url: string): void {
        if (this.destroyed) {
            return;
        }

        this.prepareForSourceChange();
        const session = this.getShakaSession();
        this.bindControlsSource({ kind: 'shaka', session });
        session.start(video, url, this.config.getDrm?.());
    }

    private startNative(video: HTMLVideoElement, url: string): void {
        if (this.destroyed) {
            return;
        }

        this.prepareForSourceChange();
        video.src = url;
        this.bindControlsSource({ kind: 'native' });
    }

    private prepareForSourceChange(): void {
        this.controlsBridge?.clearSource();
        this.captionTracks?.clearSource();
        this.destroyHls();
        this.destroyMpegTs();
        this.shakaSession?.stop();
    }

    private getShakaSession(): ShakaVideoSession {
        this.shakaSession ??= new ShakaVideoSession({
            player: InlinePlaybackPlayer.ArtPlayer,
            emitPlaybackIssue: (issue) => this.config.emitPlaybackIssue(issue),
            showCaptions: this.config.showCaptions,
            loadShaka: this.config.loadShaka,
        });
        return this.shakaSession;
    }

    private bindControlsSource(source: WebVideoControlsSource): void {
        this.pendingControlsSource = source;
        this.controlsBridge?.setSource(source);
        this.captionTracks?.setSource(source);
    }

    private destroyHls(): void {
        this.hlsRecovery?.dispose();
        this.hlsRecovery = null;
        const hls = this.hls;
        if (!hls) {
            this.hlsManifestListener = null;
            this.hlsErrorListener = null;
            return;
        }

        if (this.hlsManifestListener) {
            hls.off(Hls.Events.MANIFEST_PARSED, this.hlsManifestListener);
        }
        if (this.hlsErrorListener) {
            hls.off(Hls.Events.ERROR, this.hlsErrorListener);
        }
        this.hlsManifestListener = null;
        this.hlsErrorListener = null;
        hls.destroy();
        this.hls = null;
    }

    private destroyMpegTs(): void {
        this.mpegTsRecovery?.dispose();
        this.mpegTsRecovery = null;
        this.destroyMpegTsEngine();
    }

    private destroyMpegTsEngine(): void {
        const engine = this.mpegTsPlayer;
        const errorListener = this.mpegTsErrorListener;
        const mediaInfoListener = this.mpegTsMediaInfoListener;
        const completeListener = this.mpegTsCompleteListener;
        this.mpegTsErrorListener = null;
        this.mpegTsMediaInfoListener = null;
        this.mpegTsCompleteListener = null;
        if (!engine) {
            return;
        }

        if (errorListener) {
            engine.off(mpegts.Events.ERROR, errorListener);
        }
        if (mediaInfoListener) {
            engine.off(mpegts.Events.MEDIA_INFO, mediaInfoListener);
        }
        if (completeListener) {
            engine.off(mpegts.Events.LOADING_COMPLETE, completeListener);
        }
        engine.pause();
        engine.unload();
        engine.detachMediaElement();
        engine.destroy();
        this.mpegTsPlayer = null;
    }

    private handleHlsManifestParsed(
        url: string,
        data: ManifestParsedData
    ): void {
        const metadata = this.createSourceMetadata(
            url,
            'application/x-mpegURL',
            data.levels
                .map((level) => level.audioCodec)
                .filter((codec): codec is string => Boolean(codec)),
            data.levels
                .map((level) => level.videoCodec)
                .filter((codec): codec is string => Boolean(codec))
        );
        const issue = classifyUnsupportedHlsManifestCodecs(
            metadata,
            isBrowserMediaTypeSupported
        );
        if (issue) {
            this.config.emitPlaybackIssue(issue);
        }
    }

    private handleHlsError(url: string, data: ErrorData): void {
        if (this.hlsRecovery?.handle(data)) {
            return;
        }
        const issue = classifyHlsPlaybackIssue(
            createHlsPlaybackEvidence(data),
            {
                ...this.createSourceMetadata(url, 'application/x-mpegURL'),
                ...collectPlaybackCodecs(this.hls?.levels ?? []),
            }
        );
        if (!issue) {
            return;
        }

        this.config.emitPlaybackIssue(issue);
    }

    private createSourceMetadata(
        url: string,
        mimeType?: string,
        audioCodecs: readonly string[] = [],
        videoCodecs: readonly string[] = []
    ) {
        return createPlaybackSourceMetadata({
            url,
            mimeType,
            player: InlinePlaybackPlayer.ArtPlayer,
            audioCodecs,
            videoCodecs,
        });
    }
}
