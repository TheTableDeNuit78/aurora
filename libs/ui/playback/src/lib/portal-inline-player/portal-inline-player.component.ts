import { ClipboardModule } from '@angular/cdk/clipboard';
import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    input,
    output,
    signal,
    TemplateRef,
    untracked,
    viewChild,
    ViewContainerRef,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslateModule } from '@ngx-translate/core';
import {
    PlaybackPositionData,
    PlayerContentInfo,
    ResolvedPortalPlayback,
    type VodSourceDescriptor,
    type VodSourceMatchKind,
} from '@iptvnator/shared/interfaces';
import type { PlaybackDiagnosticCode } from '@iptvnator/playback/util';
import { SettingsStore } from '@iptvnator/services';
import { applyChannelNameStrip } from '@iptvnator/shared/m3u-utils';
import type { PlayerMediaTitle, PlayerUpNextItem } from '../player-controls';
import type {
    HearPlayerTime,
    PlayerTimeUpdate,
} from '../playback-history/player-time-update';
import {
    FULLSCREEN_CHANNEL_PANEL,
    type FullscreenChannelPanelContext,
} from '../fullscreen-channel-panel/fullscreen-channel-panel.model';
import { FullscreenEpisodePanelComponent } from '../fullscreen-episode-panel/fullscreen-episode-panel.component';
import type { FullscreenPanelEpisodeLike } from '../fullscreen-episode-panel/fullscreen-episode-panel.util';
import {
    createEpisodePanelHost,
    type SeasonLoadStates,
} from './portal-inline-player-episode-panel.host';
import { WebPlayerViewComponent } from '../web-player-view/web-player-view.component';
import type {
    SeriesEpisodeMetadata,
    SeriesPlaybackNavigation,
} from './series-playback-navigation';
import { VodSourcesChipComponent } from '@iptvnator/ui/components';
import {
    observeStageSize,
    type StageSize,
    UP_NEXT_RAIL_MIN_WIDTH,
    upNextRailAvailableWidth,
    upNextRailWidth,
} from './portal-inline-player-stage.util';
import {
    DEFAULT_INLINE_PLAYER_ASPECT,
    observeVideoAspect,
} from './portal-inline-player-aspect';
import { inlinePlayerHeading } from './inline-player-heading';
import { inlinePauseDetails } from './inline-player-pause';
import { tellPcFilm } from './inline-player-pc-film';
import { UpNextRailComponent } from './up-next-rail.component';
import type { UpNextRailItem } from './up-next-rail.util';
import { IdleControlsVisibility } from './idle-controls-visibility';
import { InlinePlayerPhone } from './inline-player-phone';
import { InlinePlayerLock } from './inline-player-lock';
import { InlinePlayerPull } from './inline-player-pull';
import { InlinePlayerFullscreen } from './inline-player-fullscreen';
import { InlinePlayerMiniComponent } from './inline-player-mini.component';
import { InlinePlayerMiniDesktopComponent } from './inline-player-mini-desktop.component';
import { InlinePlayerMiniLink } from './inline-player-mini-link';
import { QuietMoveDirective } from '../player-controls/quiet-move.directive';

@Component({
    selector: 'app-portal-inline-player',
    templateUrl: './portal-inline-player.component.html',
    // The phone's sheet after the PC's: its rules weigh as much and win.
    styleUrls: [
        './portal-inline-player.component.scss',
        './portal-inline-player-phone.scss',
        './portal-inline-player-mini.scss',
        './portal-inline-player-mini-desktop.scss',
        './portal-inline-player-lock.scss',
        './portal-inline-player-fullscreen-lock.scss',
    ],
    imports: [
        ClipboardModule,
        InlinePlayerMiniComponent,
        InlinePlayerMiniDesktopComponent,
        NgTemplateOutlet,
        QuietMoveDirective,
        FullscreenEpisodePanelComponent,
        MatButtonModule,
        MatIconModule,
        MatTooltipModule,
        TranslateModule,
        UpNextRailComponent,
        VodSourcesChipComponent,
        WebPlayerViewComponent,
    ],
    providers: [
        // The fullscreen side panel inside the nested player lists this
        // series' episodes (see the `fullscreenEpisodePanel` template). A
        // movie host gets `null` from `panelTemplate`, so nothing renders —
        // and, being the nearest provider, this also shields the nested view
        // from a page-level channel-list provider (the M3U player's).
        {
            provide: FULLSCREEN_CHANNEL_PANEL,
            useFactory: () => inject(PortalInlinePlayerComponent).episodePanel,
        },
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'portal-inline-player',
        '[attr.data-has-player]': 'hasPlayback()',
        '[class.portal-inline-player--mini]': 'miniLink.mini()',
        '[class.portal-inline-player--mini-desktop]': 'miniLink.desktopMini()',
    },
})
export class PortalInlinePlayerComponent {
    readonly playbackSessionKey = input.required<string>();
    readonly playback = input<ResolvedPortalPlayback | null>(null);
    readonly episodeMetadata = input<SeriesEpisodeMetadata | null>(null);
    readonly seriesNavigation = input<SeriesPlaybackNavigation | null>(null);
    /** Series name for the fullscreen title overlay. Xtream episode playback
     * carries the episode title, so the series name must come from the host. */
    readonly seriesTitle = input<string | null>(null);
    /**
     * The provider's own name for the series when `seriesTitle` is another —
     * the sheet's `h1`, TMDB's title (3R-LECTEUR-TITRE-SERIE): its episodes
     * repeat this one, so it is what comes off their names. Null (Stalker):
     * `seriesTitle` does both.
     */
    readonly seriesProviderName = input<string | null>(null);
    /**
     * A film's summary and year, passed by its sheet for the pause screen
     * (idea 24); `null` and `''` both mean nothing to say.
     */
    readonly overview = input<string | null>(null);
    readonly year = input<string | null>(null);
    /** "Up Next" entries built by the series host; null for movies/live. */
    readonly upNextEpisodes = input<UpNextRailItem[] | null>(null);
    /**
     * Every season of the playing series, keyed like the season container's
     * input, for the fullscreen episode panel; null for movies/live.
     */
    readonly seriesEpisodes = input<Record<
        string,
        readonly FullscreenPanelEpisodeLike[]
    > | null>(null);
    /** Per-episode positions behind the panel's progress bars and check marks. */
    readonly episodePlaybackPositions = input<ReadonlyMap<
        number,
        PlaybackPositionData
    > | null>(null);
    /**
     * Seasons in flight or not yet answered by the portal (Stalker lazy VOD
     * series), keyed by season; absent keys are loaded.
     */
    readonly seasonLoadStates = input<SeasonLoadStates | null>(null);
    /**
     * Per season key, the season's own poster (TMDB season poster or the
     * provider's season cover) for the fullscreen panel's season strip.
     */
    readonly seasonPosters = input<Readonly<Record<string, string>> | null>(
        null
    );
    /**
     * Initial player volume. Only hosts that own a persisted volume pass it
     * (the M3U player shares one across its channels); the portals keep the
     * engines' own default, which is what this default preserves.
     */
    readonly volume = input(1);
    private readonly settingsStore = inject(SettingsStore);
    /**
     * Title row (name, copy-URL, close) visibility: shown on pointer
     * activity over the viewport, hidden again once idle, matching standard
     * video-player control behaviour instead of staying on screen forever.
     */
    protected readonly headerControls = new IdleControlsVisibility();
    /** On a phone (T-TEL-LECTEUR): the whole screen, ‹ and the title on
     * top; on the PC, inactive. */
    protected readonly phone = new InlinePlayerPhone();
    /**
     * T-TEL-MINI-LECTEUR: on a phone, the ‹ makes it small, not closed.
     * 4b-1: on a PC, leaving its page does (the route strategy). Typed: its
     * own `active` reads `onDesktop`, which tsc cannot infer through.
     */
    protected readonly miniLink: InlinePlayerMiniLink =
        new InlinePlayerMiniLink(
            () =>
                (this.phone.active() || this.miniLink.onDesktop) &&
                this.hasPlayback(),
            () => this.streamUrl(),
            () => this.closed.emit(),
            () => !!this.playback()?.isLive
        );
    /** 3R-TEL-LECTEUR-VERROU: the screen lock, only on the big phone player;
     * it falls in the mini, on close and on the error card. */
    protected readonly lock = new InlinePlayerLock(
        () => this.phone.active() && !this.miniLink.mini() && this.hasPlayback()
    );
    private readonly pull = new InlinePlayerPull(this.lock, () =>
        this.onClose()
    );
    private readonly fullscreenLock =
        viewChild<TemplateRef<unknown>>('fullscreenLock');
    private readonly lockAnchor = viewChild('lockAnchor', {
        read: ViewContainerRef,
    });
    /** 3R-TEL-CADENAS-PLEIN-ECRAN-F5: in fullscreen, the lock goes in. */
    protected readonly fullscreen = new InlinePlayerFullscreen({
        stage: () =>
            this.phone.active()
                ? (this.stageViewport()?.nativeElement ?? null)
                : null,
        template: () => this.fullscreenLock(),
        anchor: () => this.lockAnchor(),
    });
    // Strip only live-channel titles — VOD/series titles ("Mission:
    // Impossible - Fallout") must never lose their leading segment.
    readonly title = computed(() =>
        applyChannelNameStrip(
            this.playback()?.title,
            this.playback()?.isLive && this.settingsStore.stripCountryPrefix?.()
        )
    );
    readonly streamUrl = computed(() => this.playback()?.streamUrl ?? '');
    readonly startTime = computed(() => this.playback()?.startTime ?? 0);
    readonly contentInfo = computed<PlayerContentInfo | undefined>(
        () => this.playback()?.contentInfo
    );
    readonly hasPlayback = computed(() => !!this.playback()?.streamUrl);
    /** « Insecure · S01E01 »: never the series nor the code twice. */
    readonly heading = computed(() =>
        inlinePlayerHeading(
            this.title(),
            this.seriesTitle(),
            this.episodeMetadata(),
            this.seriesProviderName()
        )
    );
    readonly playerMediaTitle = computed<PlayerMediaTitle | null>(() => {
        const metadata = this.episodeMetadata();
        const primary = (
            (metadata ? this.seriesTitle() : null) || this.title()
        )?.trim();
        if (!primary) {
            return null;
        }

        return {
            primary,
            secondary: metadata?.label ?? null,
            pause: inlinePauseDetails({
                isLive: !!this.playback()?.isLive,
                seriesTitle: this.seriesTitle(),
                seriesProviderName: this.seriesProviderName(),
                metadata,
                episodeOverview: this.playingEpisodeOverview(),
                overview: this.overview(),
                year: this.year(),
            }),
        };
    });

    private readonly stageViewport =
        viewChild<ElementRef<HTMLElement>>('stageViewport');
    /** Border-box size of the theater stage, written by a ResizeObserver. */
    readonly stageSize = signal<StageSize | null>(null);
    /**
     * The rail docks in only for inline series playback, when
     * the setting (default on) is enabled and the stage is wide enough; on
     * near-16:9 or taller windows the theater/ambient centering remains.
     */
    readonly upNextRailVisible = computed<boolean>(() => {
        const playback = this.playback();
        return (
            this.settingsStore.playerUpNextRail?.() !== false &&
            !!this.upNextEpisodes()?.length &&
            !playback?.isLive &&
            playback?.contentInfo?.contentType === 'episode' &&
            upNextRailAvailableWidth(this.stageSize()) >= UP_NEXT_RAIL_MIN_WIDTH
        );
    });
    readonly upNextRailItems = computed<UpNextRailItem[]>(
        () => this.upNextEpisodes() ?? []
    );
    /** The width the rail always had (`--up-next-rail-width`). */
    readonly upNextRailWidth = computed(() =>
        upNextRailWidth(this.stageSize())
    );
    /** The shape of the image the stage's `<video>` shows (H26-5-4). */
    private readonly videoAspect = signal(DEFAULT_INLINE_PLAYER_ASPECT);
    /** The player box's ratio (`--inline-player-aspect`): the image's own. */
    readonly playerAspect = this.videoAspect.asReadonly();
    /** The rail entry after the playing one, across season boundaries. */
    private readonly upNextRailNext = computed<UpNextRailItem | null>(() => {
        const items = this.upNextEpisodes() ?? [];
        const playing = items.findIndex((item) => item.isPlaying);
        const next = playing >= 0 ? items[playing + 1] : undefined;
        return next && this.playback()?.contentInfo?.contentType === 'episode'
            ? next
            : null;
    });
    /** The episode after the playing one, for the controls' "Up next" card. */
    readonly playerUpNext = computed<PlayerUpNextItem | null>(() => {
        const next = this.upNextRailNext();
        if (!next || this.settingsStore.playerUpNextCard?.() === false) {
            return null;
        }
        const navigation = this.seriesNavigation();
        return {
            label: next.label,
            title: next.name,
            thumbnailUrl: next.thumbnailUrl,
            progressPercent: next.progressPercent,
            showCountdown:
                navigation?.autoplayEnabled === true && navigation.canNext,
        };
    });

    private readonly fullscreenEpisodePanelTemplate = viewChild<
        TemplateRef<FullscreenChannelPanelContext>
    >('fullscreenEpisodePanel');
    /** FULLSCREEN_CHANNEL_PANEL host for the nested view: this series' episodes. */
    readonly episodePanel = createEpisodePanelHost({
        template: this.fullscreenEpisodePanelTemplate,
        panelEnabled: () =>
            this.settingsStore.fullscreenChannelPanel?.() !== false,
        playback: this.playback,
        seriesEpisodes: this.seriesEpisodes,
        playbackPositions: this.episodePlaybackPositions,
        seasonLoadStates: this.seasonLoadStates,
        seasonPosters: this.seasonPosters,
        seriesTitle: this.seriesTitle,
        seriesProviderName: this.seriesProviderName,
        fallbackTitle: this.title,
    });
    /** The playing episode's summary; a string, so a moving position
     * does not rebuild the title. A loop, not `flatMap`: the web app
     * compiles against es2018. */
    private readonly playingEpisodeOverview = computed(() => {
        for (const season of this.episodePanel.seasons()) {
            const playing = season.episodes.find(
                (episode) => episode.isPlaying
            );
            if (playing) {
                return playing.overview ?? '';
            }
        }
        return '';
    });

    /** The now-playing bar's Close button: back to browse, no navigation.
     * Leaving the page is the detail shell's sticky Back, not this bar's. */
    readonly closed = output<void>();
    readonly hearTime = input<HearPlayerTime | null>(null);
    readonly streamUrlCopied = output<void>();
    /** A TV is reachable: « Sur la télé » in the bar (C228 d). */
    readonly castAvailable = input(false);
    /** The TV is being reached: the button waits. */
    readonly castBusy = input(false);
    /** « Sur la télé » pressed: the host sends what plays, from where it is. */
    readonly castRequested = output<void>();
    /** Alternatives offered on the playback-error screen. */
    readonly alternativeSources = input<VodSourceDescriptor[]>([]);
    /** C425 B: the provider sends nothing for it — the error screen says so. */
    readonly providerSilent = input(false);
    /** Every source incl. the playing one — powers the in-player picker. */
    readonly allSources = input<VodSourceDescriptor[]>([]);
    /** Formatted resume timecode shown in the picker header. */
    readonly sourcesResumeLabel = input<string | null>(null);
    /** How the sources were matched — the picker states it, so it must be true. */
    readonly sourcesMatchKind = input<VodSourceMatchKind>('title-year');
    /**
     * Auto-failover is one persisted setting, and this picker is the same
     * picker as the detail page's. Without these two the in-player copy would
     * show the toggle off while it is on, and switching it would change
     * nothing.
     */
    readonly sourcesAutoFailoverEnabled = input(false);
    /** See `VodSourceRowComponent.playbackLive`. */
    readonly sourcesPlaybackLive = input(false);
    readonly sourcesAutoFailoverToggled = output<boolean>();
    readonly sourcePinRequested = output<string>();
    readonly sourceCheckRequested = output<string>();
    readonly alternativeSourceRequested = output<string>();
    /** Relayed playback failure, so hosts can offer/auto-pick a source. */
    readonly playbackFailed = output<PlaybackDiagnosticCode>();
    /**
     * Relayed first picture (3R-EPISODE-ROND-DEMARRAGE-F4): the playback
     * whose time first moved, so a host ends the start it shows on its own
     * row — as Direct does on `app-web-player-view`'s.
     */
    readonly playbackStarted = output<ResolvedPortalPlayback>();
    readonly playbackEnded = output<void>();
    readonly previousEpisodeRequested = output<void>();
    readonly nextEpisodeRequested = output<void>();
    /** An episode picked in the Up Next rail or the fullscreen episode panel. */
    readonly upNextEpisodeSelected = output<UpNextRailItem>();
    /** A season tab picked in the fullscreen episode panel (lazy load hook). */
    readonly episodePanelSeasonSelected = output<string>();
    /** A season there rested on or pressed, before the click. */
    readonly episodePanelSeasonPrefetch = output<string>();

    constructor() {
        effect((onCleanup) => {
            const element = this.stageViewport()?.nativeElement;
            if (!element || typeof ResizeObserver === 'undefined') {
                this.stageSize.set(null);
                return;
            }

            onCleanup(
                observeStageSize(element, (size) => this.stageSize.set(size))
            );
        });
        effect((onCleanup) => {
            const element = this.stageViewport()?.nativeElement;
            if (!element) return;
            onCleanup(
                observeVideoAspect(element, (aspect) =>
                    this.videoAspect.set(aspect)
                )
            );
        });
        effect((onCleanup) => {
            const element = this.stageViewport()?.nativeElement;
            if (element && this.phone.active()) {
                const stopPhone = this.phone.watch(element);
                const stopLock = this.lock.watch(element);
                const stopPull = this.pull.watch(element);
                onCleanup(() => {
                    stopPhone();
                    stopLock();
                    stopPull();
                });
            }
        });
        effect(() => {
            if (!this.lock.available()) {
                this.lock.release();
            }
        });
        // 3R-TEL-CADENAS-BOUTONS-F5: locked, Android's back only shows the
        // round (held by the mini player's own back, `holdBack`).
        effect(() => {
            const locked = this.lock.locked();
            untracked(() =>
                this.miniLink.holdBack(locked ? () => this.lock.touch() : null)
            );
        });
        // Idea 174: on the PC, what plays is its phone's to go on with.
        tellPcFilm(this.playback, this.heading);
        inject(DestroyRef).onDestroy(() => {
            this.headerControls.dispose();
            this.phone.dispose();
            this.lock.dispose();
        });
    }

    /** The round touched: unlocked, the controls shown. */
    protected onUnlock(): void {
        this.lock.unlock(this.stageViewport()?.nativeElement ?? null);
    }

    onClose(): void {
        if (!this.miniLink.shrink()) {
            this.closed.emit();
        }
    }

    /** A function of its own: `appQuietMove` is handed it. */
    readonly onViewportActivity = (): void =>
        this.headerControls.notifyActivity();

    /** A function of its own: the view's `hearTime` is handed it. */
    readonly onTimeUpdate = (event: PlayerTimeUpdate): void => {
        this.hearTime()?.(event);
        this.miniLink.noteTime(event);
    };

    onCopied(): void {
        this.streamUrlCopied.emit();
    }

    onPlaybackEnded(): void {
        this.playbackEnded.emit();
    }

    onPreviousEpisodeRequested(): void {
        this.previousEpisodeRequested.emit();
    }

    onNextEpisodeRequested(): void {
        // Nothing follows the extras (season 0) by itself; the Up next
        // card can still offer the rail's next entry, which only the rail
        // selection path knows how to play.
        const next = this.upNextRailNext();
        if (this.seriesNavigation()?.canNext === false && next) {
            this.upNextEpisodeSelected.emit(next);
            return;
        }
        this.nextEpisodeRequested.emit();
    }

    onUpNextEpisodeSelected(item: UpNextRailItem): void {
        this.upNextEpisodeSelected.emit(item);
    }

    /** Panel pick: same host path as the rail, then the panel slides away. */
    onPanelEpisodeSelected(item: UpNextRailItem, close: () => void): void {
        this.upNextEpisodeSelected.emit(item);
        close();
    }
}
