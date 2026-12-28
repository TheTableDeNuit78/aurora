import {
    Component,
    ElementRef,
    EventEmitter,
    inject,
    input,
    Input,
    OnChanges,
    OnDestroy,
    OnInit,
    Output,
    SimpleChanges,
    viewChild,
    ViewChild,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import { type Channel, createDevLogger } from '@iptvnator/shared/interfaces';
import {
    holdsPictureInPicture,
    releaseVideoPictureInPicture,
} from '../player-controls/web-video-picture-in-picture-lifecycle';
import {
    InlinePlaybackPlayer,
    PlaybackDiagnostic,
    PlaybackSourceKind,
    resolvePlaybackUrlSourceKind,
} from '@iptvnator/playback/util';
import {
    type LegacyPlayerShortcuts,
    PlayerControlsComponent,
    type PlayerMediaTitle,
    PlayerUpNextItem,
    type PlayerTimelineSegment,
    WEB_PLAYER_SHARED_CONTROLS,
    WebVideoControlsAdapter,
} from '../player-controls';
import { SeriesPlaybackNavigationControlsComponent } from '../portal-inline-player/series-playback-navigation-controls.component';
import type { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';
import { ShakaVideoSession } from '../shaka-engine/shaka-video-session';
import { exitOwnedFullscreen } from '../web-video-support/exit-owned-fullscreen.util';
import { HlsListAhead } from '../web-video-support/hls-list-ahead';
import { HlsWorkerHandover } from '../web-video-support/hls-worker-handover';
import type { AskPlaceBeforeRestart } from '../web-video-support/place-before-restart';
import {
    clearNativeVideoSources,
    resolveNativeSourceMimeType,
    setNativeVideoSource,
} from '../web-video-support/web-video-native-source.util';
import { WebVideoSourceTracks } from '../web-video-support/web-video-source-tracks';
import { attachHtmlVideoLegacyShortcuts } from './html-video-legacy-shortcuts';
import { StreamProbeService } from '@iptvnator/services';
import { HtmlVideoAudioRelay } from './html-video-audio-relay';
import { isTouchPhone } from '../player-controls/touch-phone';
import { injectWantedSound } from './html-video-wanted-sound';
import { HtmlVideoElementSession } from './html-video-element-session';
import { FileSound } from './html-video-file-sound';
import { noPictureNotice } from './html-video-no-picture';
import { HtmlVideoHls } from './html-video-hls';
import { liveSoundOf } from './html-video-live-sound';
import {
    HtmlVideoMpegTs,
    type HtmlVideoMpegTsConfig,
} from './html-video-mpegts';
import {
    HtmlVideoPlayerControlsBridge,
    type HtmlVideoControlsSource,
} from './html-video-player-controls.bridge';
import { htmlVideoRelayControls } from './html-video-player-relay-controls';
import { filmForRelay, relaySourceReach } from './html-video-relay-source';
import { followPhoneLive } from './phone-live-connection';
import { HtmlVideoPhoneFilms } from '../phone-player/html-video-phone-films';
import { SlowPlaybackNoticeComponent } from './slow-playback-notice.component';
import type { HearPlayerTime } from '../playback-history/player-time-update';
import { SubtitlePictureComponent } from './subtitle-picture.component';

const debugHtmlPlayer = createDevLogger('HtmlVideoPlayer');

/**
 * This component contains the implementation of HTML5 based video player
 */
@Component({
    selector: 'app-html-video-player',
    templateUrl: './html-video-player.component.html',
    styleUrls: ['./html-video-player.component.scss'],
    imports: [
        PlayerControlsComponent,
        SeriesPlaybackNavigationControlsComponent,
        SubtitlePictureComponent,
        SlowPlaybackNoticeComponent,
    ],
    providers: [WebVideoControlsAdapter],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: true,
})
export class HtmlVideoPlayerComponent implements OnInit, OnChanges, OnDestroy {
    /** Channel to play  */
    @Input() channel!: Channel;
    @Input() volume = 1;
    /**
     * Where to start, asked each time the film opens again. A function: the
     * second it answers moves with the film, and a value handed anew at each
     * report would check this player each time.
     */
    @Input() startTime: () => number = () => 0;
    @Input() seriesNavigation: SeriesPlaybackNavigation | null = null;
    readonly isLive = input(true);
    readonly interactionEnabled = input(true);
    /** « Reconnexion… » shows: the film comes back, in full screen as it was. */
    readonly reconnecting = input(false);
    /** IDEE-160: a paused download waits for this film's place. */
    readonly placeAwaited = input(false);
    /** Asked before a cut stream opens again (`PlaceBeforeRestart`). */
    readonly askPlace = input<AskPlaceBeforeRestart | null>(null);
    /** Another version may follow a channel that sends nothing. */
    readonly anotherVersion = input<(() => boolean) | null>(null);
    /** Told of a list that plays without its sound: a `.ts` may have it. */
    readonly playTs = input<HtmlVideoMpegTsConfig['playTs']>();
    readonly showCaptions = input(false);
    readonly mediaTitle = input<PlayerMediaTitle | null>(null);
    readonly upNext = input<PlayerUpNextItem | null>(null);
    /** The film's sound as its provider announces it (C329 a). */
    readonly audioCodec = input<string | null>(null);
    /** 3R-DBZ-NAL-3-OCTETS: the picture's NAL length size, as announced. */
    readonly videoNalLengthSize = input<number | null>(null);
    /**
     * The film's length measured at a viewing before (the saved position's):
     * the sound relay's last resort when neither the element nor the relay's
     * probe gives one (3R-REPRISE-BANDEAU-ABSENT).
     */
    readonly knownDurationSeconds = input<number | null>(null);
    /** Catch-up programmes drawn as track segments; null draws one. */
    readonly timelineSegments = input<readonly PlayerTimelineSegment[] | null>(
        null
    );
    /** See `PlayerControlsComponent.fullscreenTarget`; null keeps the shell. */
    readonly fullscreenTarget = input<HTMLElement | null>(null);
    readonly hearTime = input<HearPlayerTime | null>(null);
    @Output() playbackIssue = new EventEmitter<PlaybackDiagnostic | null>();
    @Output() playbackEnded = new EventEmitter<void>();
    @Output() playbackStarted = new EventEmitter<void>();
    @Output() previousEpisodeRequested = new EventEmitter<void>();
    @Output() nextEpisodeRequested = new EventEmitter<void>();
    /** The stream stopped on the network and starts again on the same URL. */
    @Output() playbackReconnecting = new EventEmitter<void>();
    /** Hidden on the phone, cut in pause, or silent: its place may go. */
    @Output() connectionLetGo = new EventEmitter<'silent' | void>();

    readonly sharedControls = inject(WEB_PLAYER_SHARED_CONTROLS);
    readonly controlsAdapter = inject(WebVideoControlsAdapter);
    /** C423 B: the title that plays, and the settings' languages. */
    private readonly wanted = injectWantedSound();
    /** 3R-SAUT-BLOQUE-RELAIS-F4: is the film's server there, its relay failed. */
    private readonly probes = inject(StreamProbeService);
    private readonly seriesNavigationSignal =
        signal<SeriesPlaybackNavigation | null>(null);

    /** Video player DOM element */
    readonly playerRoot = viewChild<ElementRef<HTMLElement>>('playerRoot');

    @ViewChild('videoPlayer', { static: true })
    videoPlayer!: ElementRef<HTMLVideoElement>;

    /** What hls.js and mpegts.js ask of this player. */
    private readonly engineConfig: HtmlVideoMpegTsConfig = {
        video: () => this.videoPlayer.nativeElement,
        isLive: () => this.isLive(),
        play: () => this.handlePlayOperation(),
        emitPlaybackIssue: (issue) => this.emitPlaybackIssue(issue),
        onReconnecting: () => this.playbackReconnecting.emit(),
        askPlace: () => this.askPlace(),
        anotherVersion: () => this.anotherVersion()?.() ?? false,
        paused: () => this.getVideoSession().pausedByHand(),
        onHeld: (why) => this.connectionLetGo.emit(why),
        onAnsweredEmpty: () => this.getVideoSession().sayFailure(),
        liveSound: liveSoundOf(() => this.channel),
        playTs: (sound) => this.playTs()?.(sound),
        // Android's player first, as for any film the page plays mute (4.19).
        relayFile: (url) =>
            this.phone.films.playWhole('sound') || this.fileSound.relay(url),
    };
    /** hls.js, back after a fatal error (H26-5-1). */
    private readonly hls = new HtmlVideoHls(
        this.engineConfig,
        inject(HlsWorkerHandover),
        inject(HlsListAhead)
    );
    /** mpegts.js for raw MPEG-TS streams, back after a live cut (H26-5-1b) */
    private readonly mpegTs = new HtmlVideoMpegTs(this.engineConfig);
    /** What mpegts.js reads that is no channel, its sound not one it plays. */
    private readonly fileSound = new FileSound(this, {
        mpegTs: this.mpegTs,
        relay: () => this.getAudioRelay(),
        // 3R-SAUT-BLOQUE-RELAIS-F4: « Ton fournisseur ne répond pas ».
        reach: relaySourceReach(this.probes, (issue) =>
            this.emitPlaybackIssue(issue)
        ),
        bind: (source) => this.bindControlsSource(source),
    });
    /** The phone app's own player, for what the page cannot read (4.19). */
    private readonly phone = new HtmlVideoPhoneFilms(
        this.engineConfig,
        this,
        this.wanted.languages,
        (session) => this.bindControlsSource({ kind: 'phone', session })
    );
    /** The phone app, hidden: a channel gives its connection back (3.19). */
    private readonly phoneLive = followPhoneLive({
        ...this.engineConfig,
        cut: () => {
            this.stopSource();
            // « Lecture » stays: it asks for a source, played or not.
            this.bindControlsSource({ kind: 'native' });
            this.connectionLetGo.emit();
        },
        askPlace: () => this.askPlace(),
        tune: () => this.playChannel(this.channel),
        fail: () => this.phone.sayNotReopened(),
    });
    /** Shaka session for DASH (.mpd) streams, created on first use */
    private shakaSession: ShakaVideoSession | null = null;
    private controlsSource: HtmlVideoControlsSource | null = null;
    private controlsBridge: HtmlVideoPlayerControlsBridge | null = null;
    /**
     * Legacy (vendor-chrome) counterpart of {@link controlsBridge}: without
     * shared controls there is no adapter to feed, but the `showCaptions`
     * preference still has to reach the active source engine.
     */
    private captionTracks: WebVideoSourceTracks | null = null;
    private videoSession: HtmlVideoElementSession | null = null;
    /** Films and episodes whose sound Chromium cannot decode (AC-3, DTS). */
    private audioRelay: HtmlVideoAudioRelay | null = null;
    private legacyShortcuts: LegacyPlayerShortcuts | null = null;
    /**
     * 3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1: the account has a place, the
     * cut relay goes on in this player; false: it holds nothing to restart.
     */
    readonly restartCut = (): boolean => this.audioRelay?.resumeCut() ?? false;
    /** Its connection was cut, and its place is somebody else's. */
    readonly letGoOfCutFilm = (): void => this.videoSession?.letGoOfCutFilm();

    ngOnInit() {
        if (this.sharedControls) {
            this.seriesNavigationSignal.set(this.seriesNavigation);
            this.controlsAdapter.setContext({
                seriesNavigation: this.seriesNavigationSignal,
            });
            this.controlsBridge = new HtmlVideoPlayerControlsBridge({
                video: this.videoPlayer.nativeElement,
                adapter: this.controlsAdapter,
                isLive: () => this.isLive(),
                showCaptions: () => this.showCaptions(),
                // The relay's timeline, film subtitles and sounds (C416 A).
                ...htmlVideoRelayControls(
                    () => this.getAudioRelay(),
                    () => this.audioRelay,
                    () => this.videoSession?.announceJump()
                ),
            });
            this.controlsBridge.attach();
        } else {
            this.captionTracks = new WebVideoSourceTracks({
                video: this.videoPlayer.nativeElement,
                showCaptions: () => this.showCaptions(),
                vendorCaptionControls: true,
            });
            this.legacyShortcuts = attachHtmlVideoLegacyShortcuts({
                ...this.engineConfig,
                hostElement: () => this.playerRoot()?.nativeElement ?? null,
                isAvailable: () => this.interactionEnabled(),
            });
        }
        if (this.controlsSource) {
            this.bindControlsSource(this.controlsSource);
        }
        this.getVideoSession().attach();
        // After the session: at `loadedmetadata` the session has already put
        // the film at its resume point when the relay reads it.
        this.getAudioRelay().attach();
    }

    /**
     * Listen for component input changes
     * @param changes component changes
     */
    ngOnChanges(changes: SimpleChanges): void {
        if (changes['seriesNavigation']) {
            this.seriesNavigationSignal.set(this.seriesNavigation);
        }
        if (changes['channel'] && changes['channel'].currentValue) {
            this.playChannel(changes['channel'].currentValue);
        }
        if (changes['placeAwaited'])
            this.getVideoSession().placeAwaited(this.placeAwaited());
        if (changes['isLive'] || changes['showCaptions']) {
            this.controlsBridge?.refreshInputs();
            this.captionTracks?.refreshInputs();
        }
        // 3R-FILM-COUPE-SORT-PLEIN-ECRAN-F5: a cut film's wait takes the
        // controls away, never the full screen; its failure takes both.
        if (
            (changes['interactionEnabled'] || changes['reconnecting']) &&
            !this.interactionEnabled() &&
            !this.reconnecting()
        ) {
            exitOwnedFullscreen(
                this.sharedControls,
                this.fullscreenTarget() ?? this.playerRoot()?.nativeElement,
                (error) => debugHtmlPlayer('Fullscreen exit failed:', error)
            );
        }
        if (changes['volume']?.currentValue !== undefined) {
            // A phone's volume is its own keys' (`ControlsVolume`).
            const volume = isTouchPhone() ? 1 : changes['volume'].currentValue;
            debugHtmlPlayer('Setting HTML5 player volume to:', volume);
            this.videoPlayer.nativeElement.volume = volume;
        }
    }

    /**
     * Starts to play the given channel
     * @param channel given channel object
     * @param at its second, when it changes players on the way (4.19)
     */
    playChannel(channel: Channel, at?: number): void {
        this.phoneLive.forget();
        this.phone.films.opens(at);
        this.stopSource();
        if (channel.url) {
            this.playbackIssue.emit(null);
            const url = channel.url + (channel.epgParams ?? '');
            const sourceKind = resolvePlaybackUrlSourceKind(channel.url);
            // Never its name nor its address: the password is in it.
            debugHtmlPlayer('Playing:', sourceKind);

            // The scoped Electron header override is owned by
            // WebPlayerViewComponent, which configures the full header set
            // (incl. portal Cookie/Authorization) before this component
            // receives the channel. Re-issuing the three-header call here
            // would overwrite that richer override.

            if (this.phone.start(url)) return;
            if (sourceKind === PlaybackSourceKind.Dash) {
                const session = this.getShakaSession();
                this.bindControlsSource({ kind: 'shaka', session });
                session.start(this.videoPlayer.nativeElement, url, channel.drm);
                if (channel.drm && !channel.drm.supported) {
                    // No source is loaded for unsupported DRM; reset the
                    // element so the previous stream cannot resume playing
                    // underneath the diagnostic banner.
                    this.videoPlayer.nativeElement.load();
                } else {
                    this.handlePlayOperation();
                }
            } else if (
                sourceKind === PlaybackSourceKind.MpegTs &&
                mpegts.isSupported()
            ) {
                this.fileSound.start(url);
            } else if (
                sourceKind !== PlaybackSourceKind.Native &&
                Hls &&
                Hls.isSupported()
            ) {
                // HLS manifests, plus raw MPEG-TS when mpegts.js is
                // unavailable (the historical engine order). Native
                // containers never reach hls.js: fed an .mkv it raised a
                // manifest error over media the browser plays by itself.
                this.hls.start(url, (hls) =>
                    this.bindControlsSource({ kind: 'hls', hls })
                );
            } else {
                const mimeType = resolveNativeSourceMimeType(channel.url);
                const relay = this.getAudioRelay();
                if (!this.isLive()) {
                    // Films and episodes only: a live channel is not a file
                    // ffmpeg can start at a second.
                    relay.watch(filmForRelay(url, mimeType, channel, this));
                }
                this.bindControlsSource({ kind: 'native' });
                // C329 a: a sound announced as dropped goes to the relay first.
                if (relay.openBeforeLoad()) return;
                const video = this.videoPlayer.nativeElement;
                const address = this.phone.films.address(url);
                setNativeVideoSource(video, address, mimeType);
                video.load();
                this.handlePlayOperation();
            }
        }
    }

    /** What played goes, its engine and its connection with it. */
    private stopSource(): void {
        this.videoSession?.newPlayback();
        this.fileSound.reset();
        this.getAudioRelay().reset();
        this.clearControlsSource();
        this.mpegTs.stop();
        this.hls.stop();
        this.phone.stop();
        this.shakaSession?.stop();
        clearNativeVideoSources(this.videoPlayer.nativeElement);
    }

    private bindControlsSource(source: HtmlVideoControlsSource): void {
        if (source.kind !== 'hls') this.hls.release();
        this.controlsSource = source;
        this.controlsBridge?.setSource(source);
        this.captionTracks?.setSource(source);
    }

    private clearControlsSource(): void {
        this.controlsBridge?.clearSource();
        this.captionTracks?.clearSource();
        this.controlsSource = null;
    }

    private getShakaSession(): ShakaVideoSession {
        this.shakaSession ??= new ShakaVideoSession({
            player: InlinePlaybackPlayer.Html5,
            emitPlaybackIssue: (issue) => this.emitPlaybackIssue(issue),
            showCaptions: () => this.showCaptions(),
        });
        return this.shakaSession;
    }

    /**
     * Handles promise based play operation
     */
    handlePlayOperation(): void {
        this.getVideoSession().play();
    }

    /**
     * 3R-DIAG-SANS-CAUSE-F5 (Hugo, 10 Dec 2026 at 02:07: his copied
     * diagnostic said neither the jump, nor where): each failure, whatever
     * engine found it, leaves with what the player was doing and where.
     */
    private emitPlaybackIssue(issue: PlaybackDiagnostic | null): void {
        const moment = issue ? this.videoSession?.moment() : undefined;
        const said = issue && moment ? { ...issue, moment } : issue;
        // Android's player may read what the page's cannot, or the reverse.
        if (!said || !this.phone.films.makesUpFor(said))
            this.playbackIssue.emit(said);
    }

    /**
     * Destroy hls instance on component destroy and clean up event listener
     */
    ngOnDestroy(): void {
        if (!this.sharedControls) {
            releaseVideoPictureInPicture(this.videoPlayer?.nativeElement);
        }
        this.legacyShortcuts?.detach();
        this.legacyShortcuts = null;
        this.controlsBridge?.destroy();
        this.controlsBridge = null;
        this.captionTracks?.destroy();
        this.captionTracks = null;
        this.controlsSource = null;
        this.audioRelay?.destroy();
        this.audioRelay = null;
        this.videoSession?.destroy();
        this.videoSession = null;
        this.mpegTs.stop();
        this.hls.destroy();
        this.phone.destroy();
        this.shakaSession?.destroy();
        this.shakaSession = null;
        // DEFAUT-FILM-FERME-GARDE-LA-PLACE: a film read as it is kept its
        // connection until the element was collected (17.7 s, measured), and
        // cut there by a parent's channel, Chromium asked for it again.
        const video = this.videoPlayer?.nativeElement;
        if (!video || holdsPictureInPicture(video)) return;
        clearNativeVideoSources(video);
        video.load();
    }

    private getVideoSession(): HtmlVideoElementSession {
        this.videoSession ??= new HtmlVideoElementSession({
            video: this.videoPlayer.nativeElement,
            getChannelUrl: () => this.channel?.url,
            getStartTime: () => this.phone.films.startTime(),
            emitPlaybackIssue: (issue) => this.emitPlaybackIssue(issue),
            emitTimeUpdate: (value) => this.hearTime()?.(value),
            emitPlaybackEnded: () => this.playbackEnded.emit(),
            emitPlaybackStarted: () => this.playbackStarted.emit(),
            timeline: () => this.audioRelay?.timeline() ?? null,
            restartCutStream: () =>
                this.audioRelay?.restartCutStream() ?? false,
            sourceAnsweredEmpty: () => this.mpegTs.answeredEmpty,
            isFilm: () => !this.isLive(),
        });
        return this.videoSession;
    }

    private getAudioRelay(): HtmlVideoAudioRelay {
        this.audioRelay ??= new HtmlVideoAudioRelay({
            video: this.videoPlayer.nativeElement,
            getStartTime: () => this.phone.films.startTime(),
            onChange: () => this.controlsAdapter.refresh(),
            playElsewhere: (missing) => this.phone.films.playWhole(missing),
            play: () => this.handlePlayOperation(),
            warn: (...args) => debugHtmlPlayer(...args),
            // 3R-ST-FILM-PREFERENCE: a film's own subtitle shows by itself.
            showCaptions: () => this.showCaptions(),
            // C367 C: a picture that never decodes, and no converting relay
            // (no ffmpeg, or it failed): today's « could not decode » notice.
            onPictureFailed: () =>
                this.emitPlaybackIssue(noPictureNotice(this.channel?.url)),
            // C423 B: on the phone, the film starts in its wanted language.
            wantedSound: this.wanted.sound,
            ...this.fileSound.relayConfig,
        });
        return this.audioRelay;
    }
}
