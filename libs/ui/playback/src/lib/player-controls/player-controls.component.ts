import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    OnDestroy,
    afterNextRender,
    computed,
    effect,
    inject,
    input,
    output,
    untracked,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ControlsChannelButtons } from './controls-channel-buttons';
import { ControlsChromeInteractions } from './controls-chrome-interactions';
import { liftCaptionsAboveDock } from './controls-caption-lift';
import { hideCursorOnSurface } from './controls-cursor';
import { ControlsFeedback } from './controls-feedback';
import { ControlsFullscreen } from './controls-fullscreen';
import { ControlsHelpSubtitles } from './controls-help-subtitles';
import { ControlsLayout } from './controls-layout';
import { ControlsLiveLag } from './controls-live-lag';
import { ControlsMenuSelection } from './controls-menu-selection';
import { type ControlsMenu, ControlsMenuState } from './controls-menu-state';
import { ControlsSettings } from './controls-settings';
import { ControlsShortcuts } from './controls-shortcuts';
import { ControlsSurface } from './controls-surface';
import { ControlsTimeline } from './controls-timeline';
import { ControlsTimelineLabel } from './controls-timeline-label';
import { ControlsTimelinePicture } from './controls-timeline-picture';
import { ControlsPauseScreen, pauseScreenOf } from './controls-pause-screen';
import { ControlsFingerJumps } from './controls-picture-taps';
import { ControlsJumps, jumpsOf } from './controls-jumps';
import { ControlsResume, resumeOf } from './controls-resume';
import { ControlsUpNext, upNextOf } from './controls-up-next';
import { ControlsVisibility } from './controls-visibility';
import { createControlsViewModel } from './controls-view-model';
import { ControlsVolume, followControllerVolume } from './controls-volume';
import { ControlsVolumeInteractions } from './controls-volume-interactions';
import { waitingRoundOf } from './controls-waiting-round';
import { ControlsSubtitleSettings } from './controls-subtitle-settings';
import { formatRemainingTime } from './controls-format.utils';
import { ControlsEndTime, endTimeOf } from './controls-end-time';
import { ControlsMediaKeys, mediaKeysOf } from './controls-media-keys';
import { pictureFormatOf } from './controls-picture-format';
import { PLAYER_CHANNEL_ZAP } from './player-channel-zap';
import { lendRemote } from './player-remote';
import { tellSoundsHeard } from './controls-sounds-heard';
import { followPhoneApp } from './controls-phone-app';
import { ControlsTitleMemory } from './controls-title-memory';
import { ControlsTopChrome } from './controls-top-chrome';
import { PLAYER_LIVE_VERSIONS } from './player-live-versions';
import type {
    PlayerController,
    PlayerMediaTitle,
    PlayerTimelineSegment,
    PlayerUpNextItem,
} from './player-controls.model';
import { PlayerPauseScreenComponent } from './player-pause-screen.component';
import { PlayerResumeOfferComponent } from './player-resume-offer.component';
import { ControlsDownload, PLAYER_DISK_PARTS } from './player-download';
import { PlayerSettingsPanelComponent } from './player-settings-panel.component';
import { PlayerTimelineComponent } from './player-timeline.component';
import { PlayerUpNextCardComponent } from './player-up-next-card.component';
import { PlayerContextMenuComponent } from './player-context-menu.component';
import { QuietMoveDirective } from './quiet-move.directive';
import { isTouchPhone } from './touch-phone';

@Component({
    selector: 'app-player-controls',
    templateUrl: './player-controls.component.html',
    // The phone's sheet (T-TEL-LECTEUR) after the PC's, so it wins.
    styleUrls: [
        './player-controls.component.scss',
        './player-controls-phone.scss',
    ],
    imports: [
        MatButtonModule,
        MatIconModule,
        MatProgressSpinnerModule,
        MatTooltipModule,
        TranslatePipe,
        PLAYER_DISK_PARTS,
        PlayerPauseScreenComponent,
        PlayerResumeOfferComponent,
        PlayerSettingsPanelComponent,
        PlayerTimelineComponent,
        PlayerUpNextCardComponent,
        PlayerContextMenuComponent,
        QuietMoveDirective,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'player-controls-host',
        '[class.player-controls-host--cursor-hidden]': 'hideCursor()',
    },
})
export class PlayerControlsComponent implements OnDestroy {
    private readonly host = inject(ElementRef<HTMLElement>).nativeElement;
    readonly translate = inject(TranslateService);
    readonly controller = input.required<PlayerController>();
    readonly playerSurface = input<HTMLElement | null>(null);
    /**
     * Element put into DOM fullscreen; defaults to `playerSurface`. Hosts
     * that remount their player shell per source (`WebPlayerViewComponent`
     * renders one component per playback application) pass an ancestor that
     * outlives the remount: the Fullscreen API exits the moment its element
     * leaves the document, so a shell-owned fullscreen would end with every
     * episode, channel, or alternative-source switch.
     */
    readonly fullscreenTarget = input<HTMLElement | null>(null);
    readonly showControls = input(true);
    readonly shortcutsEnabled = input(true);
    readonly mediaTitle = input<PlayerMediaTitle | null>(null);
    /** A catch-up's programmes drawn as track segments; null draws one. */
    readonly timelineSegments = input<readonly PlayerTimelineSegment[] | null>(
        null
    );
    /** The next episode, for the "Up next" card near the end of this one. */
    readonly upNext = input<PlayerUpNextItem | null>(null);
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();
    readonly menus = new ControlsMenuState();
    readonly feedback = new ControlsFeedback();
    readonly anyMenuOpen = this.menus.anyOpen;
    private readonly shortcuts = new ControlsShortcuts();
    readonly layout = new ControlsLayout();
    /** Compact dock: narrow inline players and phone-sized viewports. */
    readonly isCompact = computed(() => this.layout.mode() === 'compact');
    private readonly visibility = new ControlsVisibility(() => this.canHide());
    private readonly fullscreen = new ControlsFullscreen(
        () => this.fullscreenTarget() ?? this.playerSurface(),
        () => this.reveal()
    );
    private readonly volume = new ControlsVolume({
        apply: (value) => this.controller().commands.setVolume(value),
        flash: (icon, label) => this.feedback.flash(icon, label),
        mutedLabel: () => this.translate.instant('EMBEDDED_MPV.PLAYER.MUTED'),
        openPopover: () => this.menus.open('volume'),
        closePopover: () => this.menus.close('volume'),
    });
    /** On the picture: two touches, ±10 s (173); a slide, further (180). */
    private readonly fingerJumps = new ControlsFingerJumps(this);
    private readonly surface = new ControlsSurface(
        {
            touches: this.fingerJumps,
            reveal: () => this.reveal(),
            toggleFullscreen: () => void this.toggleFullscreen(),
            closePopovers: () => this.closePopovers(),
            // Unguarded: a double-click undoes its first click even if the
            // film started loading in between.
            togglePlay: () => this.togglePlay(),
            canTogglePlay: () => this.vm.canTogglePlayFromSurface(),
            isEnded: () => this.state().status === 'ended',
            isMenuOpen: () => this.menus.anyOpen(),
            controlsVisible: () => this.controlsAreVisible(),
            hideControls: () => this.visibility.hide(),
        },
        this.host
    );
    readonly subtitleSettings = new ControlsSubtitleSettings({
        controller: () => this.titleMemory.controller(),
        revealSticky: () => this.reveal({ scheduleHide: false }),
    });
    readonly menuSelection = new ControlsMenuSelection({
        commands: () => this.titleMemory.controller().commands,
        revealSticky: () => this.reveal({ scheduleHide: false }),
    });
    readonly volumeInteractions = new ControlsVolumeInteractions({
        volume: this.volume,
        menus: this.menus,
        wasTouchInteraction: (event) => this.surface.wasTouchInteraction(event),
        isEmulatedHover: (event) => this.surface.isEmulatedHover(event),
        wasPointerFocusRelease: () => this.surface.wasPointerFocusRelease(),
        canAdjustVolume: () => this.hasVolume(),
        reveal: (options) => this.reveal(options),
    });
    readonly chrome = new ControlsChromeInteractions({
        surface: this.surface,
        visibility: this.visibility,
        reveal: (options) => this.reveal(options),
    });

    readonly state = computed(() => this.controller().state());
    readonly capabilities = computed(() => this.controller().capabilities());
    /**
     * 3R-TEL-BOUTON-SON-LECTEUR-F1 (Hugo, 22 Dec 2026 at 09:28: « qu'on le
     * cache, quoi »): no sound button on a phone, whose own keys do it.
     */
    private readonly phone = isTouchPhone();
    readonly hasVolume = computed(
        () => this.capabilities().volume && !this.phone
    );
    /** None on a film its server lets jump nowhere: it says why (C491 A). */
    readonly jumps: ControlsJumps = new ControlsJumps(jumpsOf(this));
    /** The engine can seek and the stream has a timeline (`jumps`). */
    readonly canSeek = this.jumps.canSeek;
    /** The menus' choices, remembered per title (idea 35). */
    readonly titleMemory = new ControlsTitleMemory(this.controller);
    /** Sound cut, or just gone back: subtitles (idea 16), after the memory. */
    readonly helpSubtitles = new ControlsHelpSubtitles(this);
    readonly settings = new ControlsSettings({
        state: this.state,
        capabilities: this.capabilities,
        showControls: this.showControls,
        menus: this.menus,
        commands: () => this.titleMemory.controller().commands,
        reveal: (options) => this.reveal(options),
        startFormat: this.titleMemory.startFormat,
        liveVersions: inject(PLAYER_LIVE_VERSIONS, { optional: true }),
    });
    /** « Télécharger », without leaving the film (idea 146). */
    readonly download = new ControlsDownload();
    /** The picture button and its key, Z (3R-FORMAT-IMAGE-LECTEUR-F1). */
    readonly pictureFormat = pictureFormatOf(this, this.host, this.translate);
    readonly upNextCard = new ControlsUpNext(upNextOf(this));
    /** « Recommencer depuis le début », 10 s after a resume (C143 a). */
    readonly resume = new ControlsResume(resumeOf(this));
    /** « Tu regardes », 3 s into a pause (idea 24). */
    readonly pauseScreen = new ControlsPauseScreen(pauseScreenOf(this));
    private readonly controllerVolume = computed(() => this.state().volume);
    readonly timeline = new ControlsTimeline(this.state, this.timelineSegments);
    readonly scrubPosition = this.timeline.scrubPosition;
    readonly timelineLabel = new ControlsTimelineLabel({
        duration: this.timeline.duration,
        interactive: this.canSeek,
        segments: this.timeline.segments,
        value: this.timeline.value,
        scrubbing: computed(() => this.scrubPosition() !== null),
    });
    /** The film at the moment under the pointer, above the bar (idea 36). */
    readonly timelinePicture = new ControlsTimelinePicture(this);
    /** `−7:03` while a finite duration is known; the dock prefers it to the total. */
    readonly remainingTimeText = computed(() =>
        formatRemainingTime(this.timeline.value(), this.timeline.duration())
    );
    /** « fini à 21:32 » beside it (idea 25), in the language of the app. */
    readonly endTime = new ControlsEndTime(
        endTimeOf(this, () => this.translate.currentLang)
    );

    readonly displayVolume = this.volume.value;
    readonly isFullscreen = this.fullscreen.isFullscreen;

    /** The fullscreen title, the corner buttons and their shared scrim. */
    readonly topChrome = new ControlsTopChrome({
        showControls: this.showControls,
        isFullscreen: this.isFullscreen,
        mediaTitle: this.mediaTitle,
        state: this.state,
    });
    readonly fullscreenMediaTitle = this.topChrome.fullscreenMediaTitle;
    readonly previousChannel = this.topChrome.previousChannel;
    /** « Revenir au direct » in place of the LIVE badge (idea 10). */
    readonly liveLag = new ControlsLiveLag(this.controller);

    private readonly vm = createControlsViewModel({
        state: this.state,
        capabilities: this.capabilities,
        volume: this.volume.value,
        isFullscreen: this.isFullscreen,
        canFullscreenNative: () => this.fullscreen.canFullscreen(),
        showControls: this.showControls,
        autoHideVisible: this.visibility.visible,
        anyMenuOpen: this.menus.anyOpen,
        quietLoading: this.fingerJumps.quiet,
    });

    readonly isLoading = this.vm.isLoading;
    /** C515 C: the round while the video waits (`controls-waiting-round`). */
    readonly waitingRound = waitingRoundOf(this);
    readonly isPaused = this.vm.isPaused;
    readonly isPlaying = this.vm.isPlaying;
    readonly canTogglePlay = this.vm.canTogglePlay;
    readonly volumeIcon = this.vm.volumeIcon;
    readonly canFullscreen = this.vm.canFullscreen;
    readonly volumePercent = computed(() =>
        Math.round(this.displayVolume() * 100)
    );
    readonly controlsAreVisible = this.vm.controlsAreVisible;
    readonly hideCursor = this.vm.hideCursor;
    /** The dock, whose room lifts the subtitle lines (3R-ST-SOUS-LA-BARRE). */
    readonly dock = viewChild<ElementRef<HTMLElement>>('controlsBar');
    /** The keyboard's media keys, through the page's media session (idea 38). */
    /** The live host's list for « suivant » / « précédent » (C151). */
    readonly channelZap = inject(PLAYER_CHANNEL_ZAP, { optional: true });
    readonly mediaKeys = new ControlsMediaKeys(mediaKeysOf(this));
    readonly channelButtons = new ControlsChannelButtons(this);
    constructor() {
        this.layout.attach(this.host);
        afterNextRender({ read: () => this.layout.measure() });
        this.shortcuts.attach({
            isAvailable: () => this.shortcutsEnabled() && this.showControls(),
            hostElement: () => this.host,
            canTogglePaused: () => this.canTogglePlay(),
            canSeek: () => this.canSeek() || this.jumps.live(),
            canAdjustVolume: () => this.hasVolume(),
            canToggleFullscreen: () => this.canFullscreen(),
            onEscape: () => this.closePopovers(),
            togglePaused: () => this.togglePlay(),
            toggleFullscreen: () => void this.toggleFullscreen(),
            seekBy: (delta) => this.seekBy(delta),
            adjustVolume: (delta) => this.volumeInteractions.adjust(delta),
            toggleMute: () => this.volumeInteractions.toggleMute(),
            canChangePictureFormat: () => this.pictureFormat.available(),
            nextPictureFormat: () => this.pictureFormat.next(),
        });
        effect((onCleanup) => {
            const playerSurface = this.playerSurface();
            const surface = this.showControls() ? playerSurface : null;
            // A replaced fullscreen owner re-syncs the state as well.
            void this.fullscreenTarget();
            this.fullscreen.sync();
            onCleanup(this.surface.attachSurface(surface));
        });
        followControllerVolume(this.volume, this, this.controllerVolume);
        hideCursorOnSurface(this);
        liftCaptionsAboveDock(this);
        tellSoundsHeard(this.controller);
        lendRemote(this, this.host);
        followPhoneApp(this, () => this.closePopovers());
        effect(() => {
            const state = this.state();
            const showControls = this.showControls();
            const capabilities = this.capabilities();
            untracked(() => {
                if (!this.canSeek()) {
                    this.scrubPosition.set(null);
                }
                this.menus.reconcileControllerAvailability(
                    showControls,
                    capabilities,
                    state,
                    this.settings.versions().length
                );
                this.visibility.scheduleHide();
            });
        });
    }
    ngOnDestroy(): void {
        this.layout.dispose();
        this.shortcuts.detach();
        this.feedback.dispose();
        this.visibility.dispose();
        this.fullscreen.dispose();
        this.volume.dispose();
        this.surface.dispose();
    }
    togglePlay(): void {
        this.reveal();
        if (!this.canTogglePlay()) {
            return;
        }
        this.controller().commands.togglePlay();
    }
    seekBy(deltaSeconds: number): void {
        this.reveal();
        this.jumps.by(deltaSeconds);
    }
    onTimelineInput(event: Event): void {
        this.reveal();
        if (this.jumps.refuseSlider(event)) return;
        this.scrubPosition.set(this.timeline.readEventValue(event));
    }
    onTimelineCommit(event: Event): void {
        this.reveal();
        const target = this.timeline.readEventValue(event);
        this.scrubPosition.set(null);
        if (this.jumps.refuseSlider(event)) return;
        if (target === null || !this.canSeek()) {
            return;
        }
        this.controller().commands.seekTo(target);
    }
    requestPreviousEpisode(): void {
        this.reveal();
        if (!this.state().canPreviousEpisode) {
            return;
        }
        this.previousEpisodeRequested.emit();
    }
    requestNextEpisode(): void {
        this.reveal();
        if (!this.state().canNextEpisode) {
            return;
        }
        this.nextEpisodeRequested.emit();
    }
    toggleMenu(menu: ControlsMenu): void {
        this.menus.toggle(menu);
        this.reveal();
    }

    togglePictureInPicture(): void {
        this.reveal();
        const state = this.state();
        if (this.capabilities().pictureInPicture && state.canPictureInPicture) {
            this.controller().commands.togglePictureInPicture();
        }
    }
    async toggleFullscreen(): Promise<void> {
        this.reveal();
        if (!this.canFullscreen()) {
            return;
        }
        await this.fullscreen.toggle();
    }
    private closePopovers(): boolean {
        if (!this.menus.anyOpen()) {
            return false;
        }
        this.menus.closeAll();
        this.visibility.scheduleHide();
        return true;
    }

    reveal(options: { scheduleHide?: boolean } = {}): void {
        this.shortcuts.activate();
        this.visibility.reveal(options);
    }

    private canHide(): boolean {
        return (
            this.isPlaying() &&
            !this.chrome.engaged &&
            !this.menus.anyOpen() &&
            !this.state().statusMessage
        );
    }
}
