import { WebPlayerActivity } from './web-player-activity';
import { PlayingStreamsService } from './playing-streams.service';
import { notePlayingStream } from './note-playing-stream';
import { PLAYBACK_ACTIVITY_EVENTS } from '@iptvnator/services/activity-events';
import {
    Component,
    ElementRef,
    Injector,
    OnDestroy,
    ViewEncapsulation,
    computed,
    effect,
    inject,
    input,
    output,
    signal,
    untracked,
    viewChild,
    ChangeDetectionStrategy,
} from '@angular/core';
import {
    InlinePlaybackPlayer,
    type PlaybackDiagnostic,
    type PlaybackDiagnosticCode,
} from '@iptvnator/playback/util';
import {
    NetworkStatusService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { PlaybackHistoryGate } from '@iptvnator/playback/data-access';
import {
    VideoPlayer,
    type Channel,
    type ResolvedPortalPlayback,
    type VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import { FullscreenChannelPanelComponent } from '../fullscreen-channel-panel/fullscreen-channel-panel.component';
import { HtmlVideoPlayerComponent } from '../html-video-player/html-video-player.component';
import { PlaybackDiagnosticPanelComponent } from '../playback-diagnostic-panel/playback-diagnostic-panel.component';
import { PlaybackHistoryConfirmation } from '../playback-history/playback-history-confirmation';
import type {
    HearPlayerTime,
    PlayerTimeUpdate,
} from '../playback-history/player-time-update';
import {
    type PlayerMediaTitle,
    PlayerUpNextItem,
    type PlayerTimelineSegment,
} from '../player-controls';
import type { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';
import { ElectronStreamHeadersService } from './electron-stream-headers.service';
import { holdPictureInPicture } from '../player-controls/web-video-picture-in-picture-lifecycle';
import {
    type PlaybackBinding,
    PlaybackRecoverySession,
} from './playback-recovery-session';
import { WebPlayerApplicationHandoffCoordinator } from './web-player-application-handoff';
import {
    ownsPlaybackApplication,
    type PlaybackApplicationOwnership,
} from './web-player-application-ownership';
import { createWebPlayerApplicationState } from './web-player-application-state';
import { resolveWebPlayerMediaTitle } from './web-player-playback-state';
import {
    createWebPlayerCutReturns,
    hearFilm,
    type WebPlayerCutReturns,
} from './web-player-cut-returns';
import { WebPlayerLiveAutoFormat } from './web-player-live-auto-format';
import { whenOnline } from './web-player-online';
import { WebPlayerReconnectingComponent } from './web-player-reconnecting.component';
import { WebPlayerRecoveryController } from './web-player-recovery-controller';
import { provideWebPlayerResumeOffer } from './web-player-resume-offer';
import { isPlaybackExternallyTransferable } from './web-player-recovery-policy';
import { provideWebPlayerSharedControls } from './web-player-shared-controls';
import { provideWebPlayerSoundsHeard } from './web-player-sounds-heard';
import { providePlayerTitleMemory } from './web-player-title-memory';
import { provideWebPlayerZapBurst, zapBurst } from './web-player-zap-burst';

@Component({
    selector: 'app-web-player-view',
    templateUrl: './web-player-view.component.html',
    styleUrls: ['./web-player-view.component.scss'],
    host: {
        class: 'web-player-view',
        '[class.web-player-view--reconnecting]': 'reconnecting()',
    },
    imports: [
        FullscreenChannelPanelComponent,
        HtmlVideoPlayerComponent,
        PlaybackDiagnosticPanelComponent,
        WebPlayerReconnectingComponent,
    ],
    providers: [
        provideWebPlayerSharedControls(),
        // What plays (idea 35) and the settings' languages (idea 36).
        providePlayerTitleMemory(() => WebPlayerViewComponent),
        // « Recommencer depuis le début » after a resume (C143 a).
        provideWebPlayerResumeOffer(() => WebPlayerViewComponent),
        // A French sound heard ranges the title in French.
        provideWebPlayerSoundsHeard(() => WebPlayerViewComponent),
        // « Suivant » pressed in a row opens the last channel, not each one.
        provideWebPlayerZapBurst(),
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    encapsulation: ViewEncapsulation.None,
})
export class WebPlayerViewComponent implements OnDestroy {
    /**
     * DOM fullscreen owner handed to every rendered player. Applications are
     * remounted per token (`@for ... track application.token` below), and
     * the Fullscreen API exits the moment its element leaves the document,
     * so a fullscreen owned by the player shell would end with every
     * episode, channel, or alternative-source switch. This host element
     * spans all applications of one mount: fullscreen entered on episode 1
     * is still in place when episode 2's engine mounts, and the fresh
     * controls pick it up through `ControlsFullscreen.sync()`. It is also
     * the stage the fullscreen channel panel tracks, so the panel sits inside
     * the fullscreen element and survives the same remounts.
     */
    readonly fullscreenSurface: HTMLElement = inject(ElementRef<HTMLElement>)
        .nativeElement;
    /** Its `isElectron` is read by the template (the panel's `isDesktop`). */
    protected readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly recoverySession = new PlaybackRecoverySession();
    private readonly historyGate = inject(PlaybackHistoryGate);
    private readonly applicationHandoff =
        new WebPlayerApplicationHandoffCoordinator(
            inject(ElectronStreamHeadersService),
            this.recoverySession
        );

    readonly streamUrl = input.required<string>();
    readonly playbackSessionKey = input.required<string>();
    readonly title = input('');
    readonly playback = input<ResolvedPortalPlayback | null>(null);
    readonly startTime = input(0);
    readonly volume = input(1);
    readonly seriesNavigation = input<SeriesPlaybackNavigation | null>(null);
    readonly mediaTitle = input<PlayerMediaTitle | null>(null);
    /** Next episode for the shared controls' "Up next" card; series hosts only. */
    readonly upNext = input<PlayerUpNextItem | null>(null);
    /** Catch-up programmes drawn as track segments; null draws one. */
    readonly timelineSegments = input<readonly PlayerTimelineSegment[] | null>(
        null
    );
    readonly alternativeSources = input<VodSourceDescriptor[]>([]);
    /** C179: the host's provider refused this stream while somebody else is on the account. */
    readonly accountInUse = input(false);
    /** C425 B: the host's provider sends nothing for this film or episode. */
    readonly providerSilent = input(false);
    /** Its host has another version of what sends nothing. */
    readonly anotherVersion = input<(() => boolean) | null>(null);

    readonly hearTime = input<HearPlayerTime | null>(null);
    readonly alternativeSourceRequested = output<string>();
    readonly sourceCheckRequested = output<string>();
    readonly playbackFailed = output<PlaybackDiagnosticCode>();
    /** 3R-WARN-DES-ECHEC: notes a failure after an answer, before it is told. */
    private noteAnswer: () => void = () => undefined;
    readonly playbackStarted = output<ResolvedPortalPlayback>();
    /** HTML5 starts the stopped stream again on the same URL. */
    readonly playbackReconnecting = output<void>();
    /** A cut film is about to start again: what would follow it can be readied. */
    readonly filmCut = output<void>();
    readonly playbackEnded = output<void>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();

    readonly showCaptions = computed(
        () => this.settingsStore.showCaptions?.() ?? false
    );
    readonly reloadToken = signal(0);
    readonly recoveryPending = this.recoverySession.switchPending;
    readonly activeBinding = this.recoverySession.activeBinding;

    /**
     * Source handed to the rendered engine. Signals, not plain fields: in
     * Electron the handoff lands in the stream-header IPC promise, after the
     * change-detection pass that mounted the application, and this view sits
     * under OnPush hosts (`PortalInlinePlayerComponent`) — a plain field set
     * there was only rendered when something else happened to dirty the
     * subtree, which used to be the fullscreen exit on every episode switch.
     */
    readonly channel = signal<Channel | undefined>(undefined);
    private readonly zapBurst = zapBurst();
    /** {@link channel}, without its address while he walks past it. */
    protected readonly tunedChannel = this.zapBurst.channelOf(this.channel);
    /** The player on screen, drawn with this view: see its template. */
    private readonly player = viewChild<HtmlVideoPlayerComponent>('player');

    /**
     * The player the settings keep, read live rather than once at mount.
     * HTML5 is the one there is (3R-LECTEURS-HTML5-SEUL-F5).
     */
    readonly selectedPlayer = computed<VideoPlayer>(
        () => this.settingsStore.player?.() ?? VideoPlayer.Html5Player
    );
    private readonly liveAutoFormat = new WebPlayerLiveAutoFormat({
        playback: this.playback,
        sessionKey: this.playbackSessionKey,
        player: this.selectedPlayer,
        intent: this.reloadToken,
        injector: inject(Injector),
    });
    private readonly applicationState = createWebPlayerApplicationState({
        playback: this.liveAutoFormat.playback,
        streamUrl: this.streamUrl,
        title: this.title,
        startTime: this.startTime,
        selectedPlayer: this.selectedPlayer,
        reloadToken: this.reloadToken,
    });
    readonly resolvedPlayback = this.applicationState.playback;
    readonly resolvedIsLive = this.applicationState.isLive;
    readonly playbackSourceRevisionToken = this.applicationState.sourceRevision;
    readonly playbackApplicationToken = this.applicationState.token;
    /** Commits deferred "recently viewed" writes once this stream plays. */
    private readonly historyConfirmation = new PlaybackHistoryConfirmation({
        gate: this.historyGate,
        target: () => ({
            sessionKey: this.playbackSessionKey(),
            streamUrls: [this.streamUrl(), this.playback()?.streamUrl],
        }),
        sourceRevision: () => this.playbackSourceRevisionToken(),
    });
    readonly playbackExternallyTransferable = computed(() =>
        isPlaybackExternallyTransferable(this.resolvedPlayback())
    );
    private readonly network = inject(NetworkStatusService);
    private readonly places = inject(PlayingStreamsService);
    /** IDEE-160: a paused download waits for the place of this film. */
    readonly placeAwaited = computed(() =>
        this.places.awaited().includes(this.streamUrl())
    );
    /** A cut film, or channel (IDEE-46), starts again by itself. */
    protected readonly cuts: WebPlayerCutReturns = createWebPlayerCutReturns({
        isLive: this.resolvedIsLive,
        offline: () => !this.network.check(),
        stream: this.resolvedPlayback,
        notedUrl: this.streamUrl,
        places: this.places,
        restart: () => {
            this.recovery.syncSession();
            // A film whose sound the PC converts goes on in the same player,
            // the sound and the subtitles chosen with it; else a new one.
            if (!this.player()?.restartCut()) {
                holdPictureInPicture(this.fullscreenSurface);
                return this.recovery.retryPlayback();
            }
            this.recovery.clearDiagnostic();
            return true;
        },
        letGo: () => this.player()?.letGoOfCutFilm(),
        networkBack: () => this.networkBack(),
        giveUp: (issue) => this.recovery.showFailure(issue),
        filmCut: () => this.filmCut.emit(),
    });
    private readonly cutRestart = this.cuts.film;
    private readonly liveReturn = this.cuts.channel;
    /** The engine's own tries ask first, as the view's do. */
    readonly askEnginePlace = () => this.liveReturn.engineAsks();
    readonly reconnecting = this.cuts.reconnecting;
    readonly accountFull = this.cuts.accountFull;
    readonly cutFacts = this.cutRestart.facts;
    /** No other address, version or source starts by itself meanwhile. */
    readonly pausedByAurora = this.cuts.hushed;
    private readonly recovery = new WebPlayerRecoveryController({
        recoverySession: this.recoverySession,
        applicationHandoff: this.applicationHandoff,
        playbackSessionKey: this.playbackSessionKey,
        playback: this.liveAutoFormat.playback,
        streamUrl: this.streamUrl,
        startTime: this.startTime,
        selectedPlayer: this.selectedPlayer,
        reloadToken: this.reloadToken,
        playbackApplicationToken: this.playbackApplicationToken,
        resolvedIsLive: this.resolvedIsLive,
        alternativeSourceCount: () => this.alternativeSources().length,
        liveFormat: this.liveAutoFormat,
        offline: () => !this.network.check(),
        emitPlaybackFailed: (code) => {
            this.noteAnswer();
            // A film's screen would start its next source. Direct, whose
            // spinner this failure ends, asks `pausedByAurora` itself.
            if (this.pausedByAurora() && !this.resolvedIsLive()) return;
            this.playbackFailed.emit(code);
        },
        tryCutRestart: (issue) => this.cuts.take(issue),
        recovered: () => this.cuts.recovered(),
    });
    readonly playbackDiagnostic = this.recovery.playbackDiagnostic;
    readonly hasStartedPlayback = this.recovery.hasStartedPlayback;
    readonly visiblePlaybackDiagnostic =
        this.recovery.visiblePlaybackDiagnostic;
    readonly recommendations = this.recovery.recommendations;
    readonly effectiveStartTime = computed(() =>
        this.recoverySession.resumeStartTime(
            this.startTime(),
            this.resolvedIsLive()
        )
    );
    readonly playbackInteractionEnabled = computed(
        () =>
            this.visiblePlaybackDiagnostic() === null &&
            this.cutRestart.phase() !== 'waiting'
    );
    readonly resolvedMediaTitle = computed(() =>
        resolveWebPlayerMediaTitle(this.mediaTitle(), this.resolvedPlayback())
    );
    readonly renderedApplications = computed(() => {
        if (this.liveAutoFormat.pending()) return [];
        const binding = this.activeBinding();
        if (!binding) return [];

        const application: PlaybackApplicationOwnership = {
            binding,
            isLive: this.resolvedIsLive(),
            sourceRevision: this.playbackSourceRevisionToken(),
            token: this.playbackApplicationToken(),
        };
        return [
            Object.freeze({
                ...application,
                // Made with its application, never in the template: a new
                // function at each check would be a new input each time.
                hearTime: (event: PlayerTimeUpdate) =>
                    this.handleTimeUpdate(event, application),
                playTs: this.recovery.soundUnheard(binding),
            }),
        ];
    });

    private readonly activity = new WebPlayerActivity(
        inject(PLAYBACK_ACTIVITY_EVENTS, { optional: true })
    );

    constructor() {
        // « Compte plein »: the account check knows what this view reads.
        this.noteAnswer = notePlayingStream(
            this.zapBurst.readUrl(this.streamUrl),
            this.playbackDiagnostic,
            this.hasStartedPlayback
        );
        whenOnline(() => this.networkBack());
        hearFilm(this.fullscreenSurface, this.cuts, () => [
            this.streamUrl(),
            this.resolvedPlayback().streamUrl,
        ]);
        effect(() => this.activity.begin(this.playback()));
        effect(() => {
            // Run the session sync before tracking intent, so that a new
            // session's reset is folded into this application.
            this.recovery.syncSession();
            if (this.liveAutoFormat.pending()) return;
            void this.recovery.diagnosticIntentToken();
            const sourceRevision = this.playbackSourceRevisionToken();
            untracked(() =>
                this.cuts.applied(
                    this.recoverySession.syncSourceRevision(sourceRevision)
                )
            );
            const token = this.playbackApplicationToken();
            const playback = untracked(this.resolvedPlayback);
            this.channel.set(undefined);
            this.recovery.clearDiagnostic();
            const binding = untracked(() =>
                this.recoverySession.beginPlayback(InlinePlaybackPlayer.Html5)
            );
            this.applicationHandoff.apply(
                playback,
                binding,
                token,
                () => this.playbackApplicationToken(),
                (handoff) => this.channel.set(handoff.channel)
            );
        });
    }

    ngOnDestroy(): void {
        this.cuts.cancel();
        this.activity.flush();
        this.liveAutoFormat.destroy();
        this.applicationHandoff.destroy();
    }

    handlePlaybackIssue(
        issue: PlaybackDiagnostic | null,
        binding: PlaybackBinding
    ): void {
        this.recovery.handlePlaybackIssue(issue, binding);
    }

    handlePlaybackStarted(binding: PlaybackBinding): void {
        this.recovery.syncSession();
        if (this.ownsBinding(binding) && !this.liveAutoFormat.pending())
            this.liveAutoFormat.started();
    }

    /** A replaced player's late notice says nothing of the stream shown. */
    handlePlaybackReconnecting(binding: PlaybackBinding): void {
        if (!this.ownsBinding(binding)) return;
        this.liveReturn.engineTries();
        this.playbackReconnecting.emit();
    }

    /** Hidden on the phone, cut in pause, or silent: no connection left. */
    handleConnectionLetGo(binding: PlaybackBinding, silent: boolean): void {
        if (this.ownsBinding(binding)) this.liveReturn.letGo(silent);
    }

    /** « Arrêter »: the panel, and « Réessayer » with it. */
    stopAwaitingChannel(): void {
        this.liveReturn.stop();
    }

    handleTimeUpdate(
        event: PlayerTimeUpdate,
        ownership: PlaybackApplicationOwnership
    ): void {
        if (!this.ownsApplication(ownership)) return;

        this.cuts.heard(event);
        if (this.recovery.recordTimeUpdate(ownership.token, event.playing))
            this.playbackStarted.emit(
                this.playback() ?? this.resolvedPlayback()
            );
        if (!ownership.isLive && !this.activity.record(this.playback(), event))
            return;
        this.recoverySession.recordTimeUpdate(event, ownership.isLive);
        this.historyConfirmation.record(event, !ownership.isLive);
        this.hearTime()?.(event);
    }

    handleActivityEnded(ownership: PlaybackApplicationOwnership): void {
        if (!this.ownsApplication(ownership)) return;
        if (!ownership.isLive) this.activity.finish();
        // Started again on a file with nothing left: it is over, not opening.
        this.cutRestart.cancel();
        this.recovery.recordEnd(ownership.token);
        this.playbackEnded.emit();
    }

    private ownsApplication(ownership: PlaybackApplicationOwnership): boolean {
        return ownsPlaybackApplication({
            ownership,
            currentToken: this.playbackApplicationToken(),
            currentSourceRevision: this.playbackSourceRevisionToken(),
            bindingOwned: this.ownsBinding(ownership.binding, ownership.token),
        });
    }

    private ownsBinding(
        binding: PlaybackBinding | null,
        token = this.playbackApplicationToken()
    ): boolean {
        return !!binding && this.applicationHandoff.owns(binding, token);
    }

    retryPlayback(): void {
        this.cuts.startedByHand();
        this.recovery.syncSession();
        this.recovery.retryPlayback();
    }

    retryFailedPlayback(afterCut = false): boolean {
        if (!this.recovery.canRetry(afterCut)) return false;
        this.retryPlayback();
        return true;
    }

    /**
     * Idea 37: the network back restarts what the cut broke, at once. Not
     * under « Compte plein »: it would cut whoever took the place.
     */
    private networkBack(): void {
        if (this.cuts.online()) return;
        if (!this.accountFull()) this.retryFailedPlayback(true);
    }
}
