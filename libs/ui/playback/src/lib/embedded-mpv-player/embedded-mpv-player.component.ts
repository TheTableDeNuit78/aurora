import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    OnDestroy,
    computed,
    effect,
    inject,
    input,
    model,
    output,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { injectTranslationTick } from '@iptvnator/services';
import {
    EmbeddedMpvAudioTrack,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import { sameTimelineSegments } from '../player-controls/chapter-timeline-segments';
import { PlayerControlsComponent } from '../player-controls/player-controls.component';
import type {
    PlayerMediaTitle,
    PlayerUpNextItem,
    PlayerTimelineSegment,
} from '../player-controls/player-controls.model';
import type { SeriesPlaybackNavigation } from '../portal-inline-player/series-playback-navigation';
import { embeddedMpvTimelineSegments } from './embedded-mpv-chapter-segments';
import { EmbeddedMpvControlsAdapter } from './embedded-mpv-controls.adapter';
import { EmbeddedMpvDockPanelComponent } from './embedded-mpv-dock-panel.component';
import { EmbeddedMpvDockPanelState } from './embedded-mpv-dock-panels';
import { EmbeddedMpvLegacyInteractions } from './embedded-mpv-legacy-interactions';
import { EmbeddedMpvMediaKeys } from './embedded-mpv-media-keys';
import { EmbeddedMpvOverlayVisibilityService } from './embedded-mpv-overlay-visibility.service';
import { EmbeddedMpvSessionController } from './embedded-mpv-session-controller';
import { EmbeddedMpvShortcuts } from './embedded-mpv-shortcuts';
import {
    EmbeddedMpvFeedback,
    EmbeddedMpvMenuState,
} from './embedded-mpv-ui-state';
import {
    ASPECT_PRESETS,
    HIDDEN_BOUNDS,
    SPEED_PRESETS,
    aspectLabel,
    audioTrackLabel,
    formatTime,
    measureBounds,
    persistVolume,
    readStoredVolume,
    speedLabel,
    subtitleTrackLabel,
    volumeIcon,
} from './embedded-mpv-format.utils';
import type { PlayerTimeUpdate } from '../playback-history/player-time-update';

@Component({
    selector: 'app-embedded-mpv-player',
    templateUrl: './embedded-mpv-player.component.html',
    styleUrl: './embedded-mpv-player.component.scss',
    imports: [
        EmbeddedMpvDockPanelComponent,
        MatButtonModule,
        MatIconModule,
        MatProgressSpinnerModule,
        MatTooltipModule,
        PlayerControlsComponent,
        TranslatePipe,
    ],
    providers: [EmbeddedMpvControlsAdapter, EmbeddedMpvSessionController],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'embedded-mpv-player-host',
    },
})
export class EmbeddedMpvPlayerComponent implements OnDestroy {
    readonly playback = input.required<ResolvedPortalPlayback>();
    readonly showControls = input(true);
    readonly liveSubtitlesOff = model(false);
    readonly seriesNavigation = input<SeriesPlaybackNavigation | null>(null);
    readonly mediaTitle = input<PlayerMediaTitle | null>(null);
    readonly upNext = input<PlayerUpNextItem | null>(null);
    /** Catch-up programmes drawn as track segments; they outrank chapters. */
    readonly timelineSegments = input<readonly PlayerTimelineSegment[] | null>(
        null
    );
    /** See `PlayerControlsComponent.fullscreenTarget`; null keeps the root. */
    readonly fullscreenTarget = input<HTMLElement | null>(null);

    readonly timeUpdate = output<PlayerTimeUpdate>();
    readonly playbackEnded = output<void>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();

    private readonly overlayVisibility = inject(
        EmbeddedMpvOverlayVisibilityService
    );
    private readonly translate = inject(TranslateService);
    /**
     * Ticks when the active language or a loaded translation file changes.
     * translate.instant() is invisible to the signal graph, so every
     * computed()/template helper that calls it must read this signal first —
     * otherwise labels keep the previous language (or the raw key when the
     * component mounts before the translation file finishes loading).
     */
    private readonly translationsTick = injectTranslationTick();
    readonly controller = inject(EmbeddedMpvSessionController);
    readonly sharedControls = inject(EmbeddedMpvControlsAdapter);
    private readonly shortcuts = new EmbeddedMpvShortcuts();
    readonly menus = new EmbeddedMpvMenuState();
    readonly feedback = new EmbeddedMpvFeedback();
    readonly dockPanels: EmbeddedMpvDockPanelState;

    readonly viewport = viewChild<ElementRef<HTMLDivElement>>('viewport');
    readonly playerRoot = viewChild<ElementRef<HTMLDivElement>>('playerRoot');
    readonly playerSurface = computed(
        () => this.playerRoot()?.nativeElement ?? null
    );
    /** Element that owns DOM fullscreen: the host's target, else the root. */
    readonly fullscreenSurface = computed(
        () => this.fullscreenTarget() ?? this.playerSurface()
    );
    readonly sharedShortcutsEnabled = computed(
        () => !this.overlayVisibility.overlayActive()
    );

    readonly support = this.controller.support;
    readonly session = this.controller.session;
    /** ⏯ ⏭ ⏮ taken from the system while mpv plays (idea 38). */
    readonly mediaKeys = new EmbeddedMpvMediaKeys(
        () => this.session()?.status ?? null
    );
    /** Catch-up programmes first, else the file's chapters; see the helper. */
    readonly controlsTimelineSegments = computed(
        () =>
            embeddedMpvTimelineSegments(
                this.timelineSegments(),
                this.session()
            ),
        { equal: sameTimelineSegments }
    );
    readonly stalled = this.controller.stalled;

    readonly volume = signal(readStoredVolume());
    readonly isFullscreen = signal(false);
    readonly controlsVisible = signal(true);

    readonly speedPresets = SPEED_PRESETS;
    readonly aspectPresets = ASPECT_PRESETS;

    readonly isSupported = computed(() => this.support()?.supported ?? false);
    readonly isFrameCopyEngine = computed(
        () => this.support()?.engine === 'frame-copy'
    );
    readonly capabilities = computed(
        () =>
            this.support()?.capabilities ?? {
                subtitles: false,
                playbackSpeed: false,
                aspectOverride: false,
                screenshot: false,
            }
    );
    readonly isLoading = computed(
        () =>
            !this.support() ||
            this.session()?.status === 'loading' ||
            (!this.session() && this.isSupported())
    );
    readonly isPaused = computed(
        () =>
            this.session()?.status === 'paused' ||
            this.session()?.status === 'idle' ||
            this.session()?.status === 'ended'
    );
    readonly isPlaying = computed(() => this.session()?.status === 'playing');
    readonly isErrored = computed(() => this.session()?.status === 'error');
    /**
     * The main process is waiting to reload a dropped stream or has the
     * reload in flight (see embedded-mpv-reconnect.ts); shown like an error
     * with a countdown-free "attempt N of M" line, Retry still available.
     */
    readonly reconnectInfo = computed(() => this.session()?.reconnect ?? null);
    readonly isReconnecting = computed(() => this.reconnectInfo() !== null);
    readonly isLivePlayback = computed(() => {
        const playback = this.playback();
        if (typeof playback.isLive === 'boolean') {
            return playback.isLive;
        }

        return !playback.contentInfo;
    });
    /**
     * A live stream that ended and is not being reconnected: a broadcast
     * never ends on its own, so this is a loss the viewer must be able to
     * act on — the `ended` state otherwise looks like a paused player.
     */
    readonly isLiveEnded = computed(
        () => this.isLivePlayback() && this.session()?.status === 'ended'
    );
    readonly canSeek = computed(
        () =>
            !this.isLivePlayback() && (this.session()?.durationSeconds ?? 0) > 0
    );
    readonly canFullscreen = computed(
        () =>
            typeof document !== 'undefined' &&
            Boolean(this.fullscreenSurface()?.requestFullscreen) &&
            Boolean(document.exitFullscreen)
    );
    readonly statusLabel = computed(() => {
        this.translationsTick();
        const session = this.session();
        if (session?.reconnect) {
            return this.translate.instant('EMBEDDED_MPV.PLAYER.RECONNECTING', {
                attempt: session.reconnect.attempt,
                maxAttempts: session.reconnect.maxAttempts,
            });
        }
        if (session?.status === 'error') {
            return (
                session.error ||
                this.translate.instant('EMBEDDED_MPV.PLAYER.PLAYBACK_FAILED')
            );
        }
        if (session?.status === 'ended' && this.isLivePlayback()) {
            return this.translate.instant('EMBEDDED_MPV.PLAYER.STREAM_ENDED');
        }
        if (!this.support()) {
            return this.translate.instant(
                'EMBEDDED_MPV.PLAYER.CHECKING_SUPPORT'
            );
        }
        if (!this.isSupported()) {
            return (
                this.support()?.reason ||
                this.translate.instant('EMBEDDED_MPV.PLAYER.NOT_AVAILABLE')
            );
        }
        if (!session || session.status === 'loading') {
            return this.translate.instant('EMBEDDED_MPV.PLAYER.LOADING_STREAM');
        }
        return '';
    });
    readonly fullscreenLabel = computed(() => {
        this.translationsTick();
        return this.translate.instant(
            this.isFullscreen()
                ? 'EMBEDDED_MPV.PLAYER.EXIT_FULLSCREEN'
                : 'EMBEDDED_MPV.PLAYER.ENTER_FULLSCREEN'
        );
    });
    readonly audioTracks = computed(() => this.session()?.audioTracks ?? []);
    readonly hasAudioTracks = computed(() => this.audioTracks().length > 1);
    readonly subtitleTracks = computed(
        () => this.session()?.subtitleTracks ?? []
    );
    readonly hasSubtitleTracks = computed(
        () => this.subtitleTracks().length > 0
    );
    readonly selectedSubtitleTrackId = computed(
        () => this.session()?.selectedSubtitleTrackId ?? null
    );
    readonly playbackSpeed = computed(() => this.session()?.playbackSpeed ?? 1);
    readonly aspectOverride = computed(
        () => this.session()?.aspectOverride ?? 'no'
    );
    readonly volumeIcon = computed(() => volumeIcon(this.volume()));
    readonly volumeLabel = computed(() => {
        this.translationsTick();
        return this.translate.instant('EMBEDDED_MPV.PLAYER.VOLUME_LABEL', {
            percent: Math.round(this.volume() * 100),
        });
    });
    readonly volumePercent = computed(
        () => `${Math.round(this.volume() * 100)}%`
    );
    readonly dockPanelBackLabel = computed(() => {
        this.translationsTick();
        return this.translate.instant('EMBEDDED_MPV.PLAYER.BACK');
    });
    /**
     * Non-null while the user drags the timeline: the slider and time label
     * preview this value locally and the single seek IPC call is deferred to
     * the release (`change`) event instead of firing per drag pixel.
     */
    readonly scrubPosition = signal<number | null>(null);
    readonly timelineValue = computed(
        () =>
            this.scrubPosition() ??
            Math.max(0, this.session()?.positionSeconds ?? 0)
    );
    readonly controlsAreVisible = computed(
        () =>
            this.showControls() &&
            this.isSupported() &&
            (this.controlsVisible() ||
                this.isLoading() ||
                this.isPaused() ||
                this.menus.anyOpen() ||
                Boolean(this.statusLabel()))
    );
    readonly hideCursor = computed(
        () =>
            this.isFullscreen() &&
            this.isPlaying() &&
            !this.controlsAreVisible()
    );
    readonly showSeriesNavigation = computed(
        () => !this.isLivePlayback() && this.seriesNavigation() !== null
    );
    readonly canPreviousEpisode = computed(
        () =>
            this.showSeriesNavigation() &&
            this.seriesNavigation()?.canPrevious === true
    );
    readonly canNextEpisode = computed(
        () =>
            this.showSeriesNavigation() &&
            this.seriesNavigation()?.canNext === true
    );

    private mutedVolume = 0;
    private lastEndedSessionId: string | null = null;
    private readonly legacyInteractions: EmbeddedMpvLegacyInteractions;

    private readonly onFullscreenChange = () => {
        this.syncFullscreenState();
        this.legacyInteractions.revealControls();
        this.controller.triggerBoundsSync();
    };

    private syncFullscreenState(): void {
        const surface = this.fullscreenSurface();
        this.isFullscreen.set(
            Boolean(
                surface &&
                typeof document !== 'undefined' &&
                document.fullscreenElement === surface
            )
        );
    }

    constructor() {
        this.legacyInteractions = new EmbeddedMpvLegacyInteractions({
            isAvailable: () => !this.isFrameCopyEngine(),
            playerRoot: () => this.playerRoot()?.nativeElement ?? null,
            menus: this.menus,
            controlsVisible: this.controlsVisible,
            isLoading: this.isLoading,
            isErrored: this.isErrored,
            isStalled: this.stalled,
            isPlaying: this.isPlaying,
            statusLabel: this.statusLabel,
            togglePaused: () => this.togglePaused(),
            toggleFullscreen: () => this.toggleFullscreen(),
        });
        this.legacyInteractions.attach();

        this.dockPanels = new EmbeddedMpvDockPanelState({
            menus: this.menus,
            audioTracks: this.audioTracks,
            subtitleTracks: this.subtitleTracks,
            selectedSubtitleTrackId: this.selectedSubtitleTrackId,
            playbackSpeed: this.playbackSpeed,
            aspectOverride: this.aspectOverride,
            translateLabel: (key) => {
                this.translationsTick();
                return this.translate.instant(key);
            },
            audioTrackLabel: (track, index) => this.trackLabel(track, index),
            subtitleTrackLabel: (track, index) =>
                this.subtitleLabel(track, index),
            aspectLabel: (aspect) => this.aspectLabel(aspect),
            selectAudioTrack: (trackId) => void this.selectAudioTrack(trackId),
            selectSubtitleTrack: (trackId) =>
                void this.selectSubtitleTrack(trackId),
            selectSpeed: (speed) => void this.selectSpeed(speed),
            selectAspect: (aspect) => void this.selectAspect(aspect),
            closePanels: () => this.legacyInteractions.closePopovers(),
            playerRoot: () => this.playerRoot()?.nativeElement ?? null,
            revealControls: () => this.legacyInteractions.revealControls(),
        });

        this.sharedControls.configure({
            playback: this.playback,
            selectSubtitleTrack: this.applySubtitleTrack,
            seriesNavigation: this.seriesNavigation,
        });

        if (typeof document !== 'undefined') {
            document.addEventListener(
                'fullscreenchange',
                this.onFullscreenChange
            );
        }
        // A player remounted for the next episode can start inside the
        // host-owned fullscreen; no `fullscreenchange` fires for it, so the
        // state is read once the fullscreen surface resolves.
        effect(() => {
            void this.fullscreenSurface();
            untracked(() => this.syncFullscreenState());
        });

        this.controller.setBoundsProvider((host) => {
            // The frame-copy engine paints into an ordinary DOM canvas:
            // dialogs and overlays stack above it natively, so the
            // hide-offscreen compositor workaround must not shrink its
            // render size.
            if (this.isFrameCopyEngine()) {
                return measureBounds(host);
            }
            if (this.overlayVisibility.overlayActive()) {
                return HIDDEN_BOUNDS;
            }
            // Control menus render as horizontal panels inside the
            // fixed-height dock strip below the video host, so open menus
            // never require shrinking the native MPV view.
            return measureBounds(host);
        });

        this.shortcuts.attach({
            isAvailable: () =>
                this.legacyInteractions.isAvailable() &&
                !this.overlayVisibility.overlayActive(),
            hostElement: () => this.playerRoot()?.nativeElement ?? null,
            arrowKeysBlocked: () => this.menus.dockPanelOpen(),
            onEscape: () => this.legacyInteractions.closePopovers(),
            togglePaused: () => void this.togglePaused(),
            toggleFullscreen: () => void this.toggleFullscreen(),
            seekBy: (delta) => void this.seekBy(delta),
            adjustVolume: (delta) => this.adjustVolume(delta),
            toggleMute: () => this.toggleMute(),
        });

        effect((onCleanup) => {
            const viewport = this.viewport();
            const playback = this.playback();
            const supported = this.isSupported();
            this.controller.retryToken();

            if (
                !viewport ||
                !playback.streamUrl ||
                !supported ||
                !window.electron
            ) {
                return;
            }

            // volume is read untracked so adjusting it during playback does
            // not re-trigger this effect (which would tear down and recreate
            // the session, restarting the stream from the beginning).
            // Subsequent volume changes flow through controller.applyVolume.
            const teardown = this.controller.startSession(
                viewport.nativeElement,
                playback,
                untracked(() => this.volume()),
                untracked(
                    () =>
                        this.liveSubtitlesOff() &&
                        this.isLivePlayback() &&
                        this.capabilities().subtitles
                )
            );
            onCleanup(teardown);
        });

        effect(() => {
            this.overlayVisibility.overlayActive();
            this.controller.triggerBoundsSync();
        });

        effect(() => {
            const panelOpen = this.menus.dockPanelOpen();
            untracked(() => this.dockPanels.handlePanelOpenChange(panelOpen));
        });

        effect(() => {
            const session = this.session();
            if (!session) {
                this.lastEndedSessionId = null;
                return;
            }
            // Side effects must not pull in transitive signal deps via
            // scheduleControlsHide — otherwise opening a popover, pausing, or
            // hovering would re-run this body and re-emit timeUpdate (which
            // could feed back into playback inputs and restart the stream).
            untracked(() => {
                this.volume.set(session.volume);
                this.timeUpdate.emit({
                    currentTime: session.positionSeconds,
                    duration: session.durationSeconds ?? 0,
                    playing: session.status === 'playing',
                });
                this.legacyInteractions.scheduleControlsHide();
            });
        });

        effect(() => {
            const session = this.session();
            // An `ended` the main process is reloading is a dropped
            // connection, not the end: autoplay would skip the rest of the
            // episode (#1902).
            if (!session || session.status !== 'ended' || session.reconnect) {
                return;
            }
            if (this.lastEndedSessionId === session.id) {
                return;
            }

            this.lastEndedSessionId = session.id;
            this.playbackEnded.emit();
        });

        effect(() => {
            const isFrameCopyEngine = this.isFrameCopyEngine();
            untracked(() => {
                this.feedback.clear();
                this.legacyInteractions.handleEngineTransition(
                    isFrameCopyEngine
                );
            });
        });
    }

    ngOnDestroy(): void {
        this.shortcuts.detach();
        this.feedback.dispose();
        if (typeof document !== 'undefined') {
            document.removeEventListener(
                'fullscreenchange',
                this.onFullscreenChange
            );
        }
        this.legacyInteractions.dispose();
    }

    onPlayerInteraction(): void {
        this.legacyInteractions.onPlayerInteraction();
    }

    onViewportClick(event: MouseEvent): void {
        this.legacyInteractions.onViewportClick(event);
    }

    onPlayerDblClick(event: MouseEvent): void {
        this.legacyInteractions.onPlayerDblClick(event);
    }

    async togglePaused(): Promise<void> {
        this.legacyInteractions.revealControls();
        await this.controller.togglePaused();
    }

    async toggleFullscreen(): Promise<void> {
        this.legacyInteractions.revealControls();
        const surface = this.fullscreenSurface();
        if (!surface || !this.canFullscreen()) {
            return;
        }
        try {
            if (document.fullscreenElement === surface) {
                await document.exitFullscreen();
            } else {
                await surface.requestFullscreen();
            }
        } catch {
            return;
        } finally {
            this.controller.triggerBoundsSync();
        }
    }

    async seekBy(deltaSeconds: number): Promise<void> {
        this.legacyInteractions.revealControls();
        const ok = await this.controller.seekBy(deltaSeconds);
        if (ok) {
            this.feedback.flash(
                deltaSeconds >= 0 ? 'forward_10' : 'replay_10',
                `${deltaSeconds >= 0 ? '+' : ''}${Math.round(deltaSeconds)}s`
            );
        }
    }

    requestPreviousEpisode(): void {
        this.legacyInteractions.revealControls();
        if (!this.canPreviousEpisode()) {
            return;
        }
        this.previousEpisodeRequested.emit();
    }

    requestNextEpisode(): void {
        this.legacyInteractions.revealControls();
        if (!this.canNextEpisode()) {
            return;
        }
        this.nextEpisodeRequested.emit();
    }

    onTimelineInput(event: Event): void {
        this.legacyInteractions.revealControls();
        this.scrubPosition.set(
            Number((event.target as HTMLInputElement).value)
        );
    }

    async onTimelineCommit(event: Event): Promise<void> {
        const target = Number((event.target as HTMLInputElement).value);
        this.scrubPosition.set(null);
        await this.controller.seekTo(target);
    }

    onVolumeInput(event: Event): void {
        const next = Number((event.target as HTMLInputElement).value);
        this.applyVolume(next);
        this.legacyInteractions.revealControls(false);
    }

    onVolumeWheel(event: WheelEvent): void {
        event.preventDefault();
        this.adjustVolume(event.deltaY > 0 ? -0.05 : 0.05);
    }

    onVolumeHoverEnter(): void {
        this.legacyInteractions.onVolumeHoverEnter();
    }

    onVolumeHoverLeave(): void {
        this.legacyInteractions.onVolumeHoverLeave();
    }

    toggleMute(): void {
        const current = this.volume();
        if (current > 0) {
            this.mutedVolume = current;
            this.applyVolume(0);
            this.feedback.flash(
                'volume_off',
                this.translate.instant('EMBEDDED_MPV.PLAYER.MUTED')
            );
        } else {
            const restored = this.mutedVolume || 0.5;
            this.applyVolume(restored);
            this.feedback.flash(
                volumeIcon(restored),
                `${Math.round(restored * 100)}%`
            );
        }
        this.legacyInteractions.revealControls();
    }

    toggleAudioMenu(): void {
        this.dockPanels.toggle('audio');
    }
    toggleSubtitleMenu(): void {
        this.dockPanels.toggle('subtitle');
    }
    toggleSpeedMenu(): void {
        this.dockPanels.toggle('speed');
    }
    toggleAspectMenu(): void {
        this.dockPanels.toggle('aspect');
    }

    async selectAudioTrack(trackId: number): Promise<void> {
        this.legacyInteractions.revealControls(false);
        await this.controller.setAudioTrack(trackId);
        this.menus.close('audio');
        this.legacyInteractions.scheduleControlsHide();
    }

    private readonly applySubtitleTrack = (trackId: number): Promise<void> => {
        if (this.isLivePlayback()) {
            this.liveSubtitlesOff.set(trackId === -1);
        }
        return this.controller.setSubtitleTrack(trackId);
    };

    async selectSubtitleTrack(trackId: number): Promise<void> {
        this.legacyInteractions.revealControls(false);
        await this.applySubtitleTrack(trackId);
        this.menus.close('subtitle');
        this.legacyInteractions.scheduleControlsHide();
    }

    async selectSpeed(speed: number): Promise<void> {
        this.legacyInteractions.revealControls(false);
        await this.controller.setSpeed(speed);
        this.menus.close('speed');
        this.legacyInteractions.scheduleControlsHide();
    }

    async selectAspect(aspect: string): Promise<void> {
        this.legacyInteractions.revealControls(false);
        await this.controller.setAspect(aspect);
        this.menus.close('aspect');
        this.legacyInteractions.scheduleControlsHide();
    }

    retry(): void {
        this.controller.retry();
    }

    // These helpers run inside the template's reactive context, so the
    // translationsTick() read makes them re-evaluate on language changes.
    formatTime = formatTime;
    trackLabel = (track: EmbeddedMpvAudioTrack, index: number) => {
        this.translationsTick();
        return audioTrackLabel(track, index, {
            fallback: this.translate.instant(
                'EMBEDDED_MPV.PLAYER.AUDIO_TRACK_FALLBACK',
                { index: index + 1 }
            ),
            defaultLabel: this.translate.instant(
                'EMBEDDED_MPV.PLAYER.TRACK_DEFAULT'
            ),
        });
    };
    subtitleLabel = (track: EmbeddedMpvAudioTrack, index: number) => {
        this.translationsTick();
        return subtitleTrackLabel(track, index, {
            fallback: this.translate.instant(
                'EMBEDDED_MPV.PLAYER.SUBTITLE_TRACK_FALLBACK',
                { index: index + 1 }
            ),
            defaultLabel: this.translate.instant(
                'EMBEDDED_MPV.PLAYER.TRACK_DEFAULT'
            ),
        });
    };
    speedLabel = speedLabel;
    aspectLabel = (aspect: string) => {
        this.translationsTick();
        return aspect === 'no'
            ? this.translate.instant('EMBEDDED_MPV.PLAYER.ASPECT_DEFAULT')
            : aspectLabel(aspect);
    };

    private adjustVolume(delta: number): void {
        const next = Math.max(0, Math.min(1, this.volume() + delta));
        this.applyVolume(next);
        this.legacyInteractions.revealControls();
        this.feedback.flash(volumeIcon(next), `${Math.round(next * 100)}%`);
    }

    private applyVolume(value: number): void {
        this.volume.set(value);
        persistVolume(value);
        void this.controller.applyVolume(value);
    }
}

export type EmbeddedMpvAudioTrackView = EmbeddedMpvAudioTrack;
