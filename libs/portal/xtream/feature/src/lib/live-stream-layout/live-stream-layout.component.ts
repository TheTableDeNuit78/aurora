import {
    activateXtreamArchiveAction,
    getProgramTimestampSeconds,
    supportsXtreamArchive,
    xtreamArchiveDays,
} from './xtream-live-archive-actions';
import { EpgArchiveDownloadService } from '@iptvnator/ui/epg';
import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    HostListener,
    TemplateRef,
    computed,
    effect,
    untracked,
    forwardRef,
    inject,
    OnDestroy,
    OnInit,
    signal,
    viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import {
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
    phoneUpright,
    ResizableDirective,
} from '@iptvnator/ui/components';
import {
    GridListComponent,
    InfiniteScrollDirective,
    ChannelListHiddenStateComponent,
    PortalEmptyStateComponent,
} from '@iptvnator/portal/shared/ui';
import { registerWorkspaceBack } from '@iptvnator/portal/shared/data-access';
import {
    createLivePanelsController,
    PORTAL_PLAYER,
    PortalChannelSortMode,
    getPortalChannelSortModeLabelKey,
    getAdjacentChannelItem,
    getChannelItemByNumber,
    isTypingInInput,
    LiveEpgPanelState,
    persistLiveEpgPanelState,
    persistPortalChannelSortMode,
    queryParamSignal,
    REMOTE_CONTROL_RESET_STATUS,
    restoreLiveEpgPanelState,
    restorePortalChannelSortMode,
} from '@iptvnator/portal/shared/util';
import {
    findCurrentEpgItem,
    indexLiveVersions,
    isHevcName,
    liveTwinKey,
    liveTwinsOf,
    liveVersionsOf,
    liveWorkingVersion,
    XtreamUrlService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    EPG_GUIDE_SOURCE,
    EpgGuideComponent,
    EpgGuideNowPlayingComponent,
    EpgArchiveCopyService,
    EpgDateNavigationDirection,
    EpgListViewComponent,
    EpgProgramActivationEvent,
    EpgTimelineComponent,
    getTodayEpgDateKey,
    shiftEpgDateKey,
} from '@iptvnator/ui/epg';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import {
    buildCatchupTimelineSegments,
    FULLSCREEN_CHANNEL_PANEL,
    type FullscreenChannelPanelContext,
    type FullscreenChannelPanelHost,
    PLAYER_CHANNEL_RECALL,
    PLAYER_CHANNEL_ZAP,
    PLAYER_START_OVER,
    type PlaybackFallbackRequest,
    type PlayerChannelZapDirection,
    type PlayerChannelZapHost,
    WebPlayerViewComponent,
} from '@iptvnator/ui/playback';
import { LiveEpgPanelSummary } from '@iptvnator/ui/shared-portals';
import {
    channelNameWithoutFrames,
    EpgItem,
    EpgProgram,
    epgProviderClockMs,
    ResolvedPortalPlayback,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import {
    PortalChannelsListComponent,
    type XtreamChannelListItem,
} from '../portal-channels-list/portal-channels-list.component';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import {
    EpgPreferencesService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { LiveStreamAutoOpenStateService } from './live-stream-auto-open-state.service';
import {
    createPlaybackSessionKey,
    type PlaybackDiagnosticCode,
} from '@iptvnator/playback/util';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import { XtreamStreamFailoverService } from './xtream-stream-failover.service';
import { LiveStartSlowNotice } from './live-start-slow-notice';
import { injectLiveMutedChannels } from './live-muted-channels';
import { injectXtreamRecentHistory } from '../xtream-recent-history';
import { injectXtreamGridFavorites } from '../xtream-grid-favorites';
import { createXtreamLiveCategoryNames } from '../xtream-catalog-category-names';
import { injectLiveTileEpg } from './live-tile-epg';
import { createLiveTilesView, injectLiveLanguage } from './live-tiles-view';

import {
    sameXtreamChannelCopy,
    XtreamLiveChannelNavigationService,
    type XtreamLiveChannelItem,
} from './xtream-live-channel-navigation.service';

import { XtreamEpgGuideSourceService } from './xtream-epg-guide-source.service';
import { XtreamLiveGuideService } from './xtream-live-guide.service';
import {
    sameXtreamLiveOwner,
    type XtreamLiveOwner,
} from './xtream-external-live-sessions.service';
import { XtreamGuideExternalPlayback } from './xtream-guide-external-playback.service';
import { scheduleKey } from './xtream-guide-schedules';
import { retainXtreamPlayingSchedule } from './xtream-guide-now-playing';
import { XtreamTuneRequests } from './xtream-tune-requests.service';
import { XtreamLiveChannelRecall } from './xtream-live-channel-recall';
import { XtreamLiveStartOver } from './xtream-live-start-over';
import { toSharedEpgProgram } from '../portal-channels-list/epg-preview-program';
import {
    LivePageHeaderComponent,
    type LivePageHeaderChannel,
} from './live-page-header.component';
import { createLiveCatalogShowcase } from './live-catalog-showcase';
import { LiveShowcaseToolbarComponent } from './live-showcase-toolbar.component';
import { LiveListSearchComponent } from './live-list-search.component';

const LIVE_CHANNEL_SORT_STORAGE_KEY = 'xtream-live-channel-sort-mode';
/** C236 a: the versions the bar under a ⚠ channel offers, at most. */
const LIVE_VERSION_CHOICES = 6;
/** 3R-SONDE-ATTENTE-VISIBLE: no tile starts (one set: set again, no change). */
const NO_LIVE_STARTING: ReadonlySet<string> = new Set<string>();

@Component({
    selector: 'app-live-stream-layout',
    templateUrl: './live-stream-layout.component.html',
    // Two sheets: the build's per-sheet budget; the phone's last.
    styleUrls: [
        './live-stream-layout.component.scss',
        './live-stream-layout-phone.scss',
    ],
    host: { '(document:fullscreenchange)': 'guide.closeOnFullscreen()' },
    providers: [
        XtreamEpgGuideSourceService,
        XtreamLiveGuideService,
        XtreamGuideExternalPlayback,
        XtreamTuneRequests,
        { provide: EPG_GUIDE_SOURCE, useExisting: XtreamEpgGuideSourceService },
        LiveStreamAutoOpenStateService,
        XtreamLiveChannelNavigationService,
        // The fullscreen channel panel inside the player renders this
        // category's channel list (see the `fullscreenChannelPanel` template).
        {
            provide: FULLSCREEN_CHANNEL_PANEL,
            useExisting: forwardRef(() => LiveStreamLayoutComponent),
        },
        // The keyboard's « suivant » / « précédent » zap along that list (C151).
        {
            provide: PLAYER_CHANNEL_ZAP,
            useExisting: forwardRef(() => LiveStreamLayoutComponent),
        },
        // The player's « previous channel » button (idea 34).
        XtreamLiveChannelRecall,
        {
            provide: PLAYER_CHANNEL_RECALL,
            useExisting: XtreamLiveChannelRecall,
        },
        // Its « Revoir depuis le début » (idea 17).
        XtreamLiveStartOver,
        { provide: PLAYER_START_OVER, useExisting: XtreamLiveStartOver },
    ],
    imports: [
        EpgGuideComponent,
        EpgGuideNowPlayingComponent,
        EpgListViewComponent,
        EpgTimelineComponent,
        MatButtonModule,
        MatIcon,
        MatMenuModule,
        MatProgressSpinnerModule,
        MatTooltipModule,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        NgTemplateOutlet,
        GridListComponent,
        InfiniteScrollDirective,
        LiveListSearchComponent,
        LivePageHeaderComponent,
        LiveShowcaseToolbarComponent,
        PortalChannelsListComponent,
        ChannelListHiddenStateComponent,
        PortalEmptyStateComponent,
        ResizableDirective,
        TranslatePipe,
        WebPlayerViewComponent,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LiveStreamLayoutComponent
    implements
        OnInit,
        OnDestroy,
        FullscreenChannelPanelHost,
        PlayerChannelZapHost
{
    private readonly destroyRef = inject(DestroyRef);
    private readonly hostElement = inject(ElementRef<HTMLElement>);
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    readonly guide = inject(XtreamLiveGuideService);
    private readonly guideSource = inject(XtreamEpgGuideSourceService);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly recordRecentItem = injectXtreamRecentHistory();
    readonly archiveContextKey = computed(() =>
        JSON.stringify([
            this.xtreamStore.currentPlaylist()?.id,
            this.xtreamStore.currentPlaylist()?.serverUrl,
            this.selectedLiveItem()?.xtream_id,
        ])
    );
    private readonly archiveDownloads = inject(EpgArchiveDownloadService);
    readonly archiveDownloadsAvailable = computed(
        () => this.runtime.supportsDownloads && this.archivePlaybackAvailable()
    );
    private readonly archiveCopy = inject(EpgArchiveCopyService);
    private readonly xtreamUrlService = inject(XtreamUrlService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly portalPlayer = inject(PORTAL_PLAYER);
    private readonly liveAutoOpenState = inject(LiveStreamAutoOpenStateService);

    readonly categories = this.xtreamStore.getCategoriesBySelectedType;
    readonly categoryItemCounts = this.xtreamStore.getCategoryItemCounts;
    readonly epgItems = this.xtreamStore.epgItems;
    readonly currentEpgItem = this.xtreamStore.currentEpgItem;
    readonly isSelectedTypeContentLoading =
        this.xtreamStore.selectedTypeContentLoading;
    readonly isLoadingEpg = this.xtreamStore.isLoadingEpg;
    readonly selectedCategoryId = this.xtreamStore.selectedCategoryId;
    readonly channelNavigation = inject(XtreamLiveChannelNavigationService);
    readonly liveChannelSortMode = this.channelNavigation.sortMode;

    private readonly fullscreenChannelPanelTemplate = viewChild<
        TemplateRef<FullscreenChannelPanelContext>
    >('fullscreenChannelPanel');
    /** FULLSCREEN_CHANNEL_PANEL: the current category's list, unless opted out. */
    readonly panelTemplate = computed(() =>
        this.settingsStore.fullscreenChannelPanel?.() === false
            ? null
            : (this.fullscreenChannelPanelTemplate() ?? null)
    );
    readonly panelTitle = computed(
        () => this.selectedCategoryInfo()?.name ?? ''
    );
    /**
     * The sidebar's rows, handed to the panel's list instance as an override
     * so that instance never re-applies the route category on init.
     */
    readonly fullscreenPanelChannels = computed(
        () =>
            this.xtreamStore.selectItemsFromSelectedCategory() as XtreamChannelListItem[]
    );
    readonly isElectron = this.runtime.isElectron;
    get supportsProviderEpg(): boolean {
        return (
            this.epgPreferences.enabled() && this.runtime.supportsProviderEpg
        );
    }
    readonly workspaceSearchTerm = queryParamSignal(this.route, 'q', (value) =>
        (value ?? '').trim()
    );
    // A search from the live root no longer opens the list on the left: the
    // tiles are filtered where they are, as the old Direct did (C70 A). A
    // category keeps the page too, its tiles filtered (C63 A, Hugo 18 Nov
    // 2026 at 12:55): the list and the player only once a channel plays.
    readonly showLiveChannelSidebar = computed(() => !!this.activeStreamUrl());
    private readonly pendingAutoOpenLiveItemId =
        this.liveAutoOpenState.pendingItemId;
    readonly selectedLiveItem = computed<XtreamLiveChannelItem | null>(() => {
        if (this.xtreamStore.selectedContentType() !== 'live') {
            return null;
        }

        const selectedItem = this.xtreamStore.selectedItem();
        if (!selectedItem || typeof selectedItem !== 'object') {
            return null;
        }

        const item = selectedItem as XtreamLiveChannelItem;
        return item.xtream_id ? item : null;
    });
    readonly controlledEpgPrograms = computed<EpgProgram[]>(() =>
        this.epgItems().map(toSharedEpgProgram)
    );
    private readonly currentTimeMs = signal(Date.now());
    private readonly panelCatchupProgram = signal<EpgProgram | null>(null);
    readonly activeCatchupProgram = computed(() =>
        this.activePlayback() ? this.panelCatchupProgram() : null
    );
    /** The archive window's programmes as seek-bar segments; null live. */
    readonly catchupTimelineSegments = computed(() =>
        buildCatchupTimelineSegments(
            this.controlledEpgPrograms(),
            this.activeCatchupProgram()
        )
    );
    readonly controlledArchiveDays = computed(() =>
        xtreamArchiveDays(this.selectedLiveItem())
    );
    readonly archivePlaybackAvailable = computed(
        () =>
            this.runtime.supportsProviderCatchUp &&
            supportsXtreamArchive(this.selectedLiveItem())
    );
    readonly hasPastPrograms = computed(() => {
        const now = this.currentTimeMs();
        return this.controlledEpgPrograms().some((program) => {
            const stop = this.getProgramTimestampMilliseconds(
                program.stop,
                program.stopTimestamp
            );
            return stop !== null && stop < now;
        });
    });
    readonly showArchiveUnavailableNotice = computed(
        () =>
            this.controlledEpgPrograms().length > 0 &&
            this.hasPastPrograms() &&
            !this.archivePlaybackAvailable()
    );
    readonly liveEpgPanelState = signal<LiveEpgPanelState>(
        restoreLiveEpgPanelState()
    );
    readonly selectedLiveEpgDate = signal(getTodayEpgDateKey());
    readonly isLiveEpgPanelCollapsed = computed(
        () => this.liveEpgPanelState() === 'collapsed'
    );
    /** Live EPG panel layout chosen in settings; hosts swap timeline ↔ list. */
    readonly epgViewMode = this.settingsStore.resolvedEpgViewMode;
    readonly epgOffsetMinutes = this.settingsStore.resolvedEpgOffsetMinutes;
    // `viewChild()` must be a direct field initializer for the compiler to
    // register the query, so the refs live here and feed the controller.
    private readonly showCategoriesButton = viewChild('showCategoriesButton', {
        read: ElementRef<HTMLElement>,
    });
    private readonly categoryDropdownButton = viewChild('categoryDropdown', {
        read: ElementRef<HTMLElement>,
    });
    // The way back from the all-items view, which has no channels header.
    private readonly allItemsShowButton = viewChild('allItemsShowButton', {
        read: ElementRef<HTMLElement>,
    });
    private readonly restoreButton = viewChild('restoreButton', {
        read: ElementRef<HTMLElement>,
    });
    // Nested panel levels, category dropdown bridge and focus handoff; the
    // template binds to it directly.
    readonly livePanels = createLivePanelsController({
        surface: 'portal',
        showCategoriesButton: computed(
            () => this.showCategoriesButton() ?? this.allItemsShowButton()
        ),
        categoryDropdownButton: this.categoryDropdownButton,
        restoreButton: this.restoreButton,
    });
    readonly isSidebarCollapsed = this.livePanels.isSidebarCollapsed;
    /** A phone held upright: Direct's head scrolls inside the grid. */
    readonly phone = phoneUpright();
    private readonly livePageLead = viewChild('livePageLead', {
        read: ElementRef<HTMLElement>,
    });
    readonly liveEpgPanelSummary = computed(() =>
        this.toLiveEpgPanelSummary(
            this.activeCatchupProgram() ?? this.currentEpgItem()
        )
    );
    readonly liveEpgPanelSummaryLabelKey = computed(() =>
        this.activeCatchupProgram()
            ? 'EPG.ARCHIVE_PLAYBACK'
            : 'EPG.CURRENT_PROGRAM'
    );
    readonly showReturnToLive = computed(
        () =>
            this.activeCatchupProgram() !== null || !!this.archiveReturnSource()
    );
    readonly liveChannelSortLabelKey = computed(() =>
        getPortalChannelSortModeLabelKey(this.liveChannelSortMode())
    );
    readonly liveRootItems = computed(
        () =>
            this.xtreamStore.getPaginatedContent() as unknown as Record<
                string,
                unknown
            >[]
    );
    /** The star, top right of each tile (C68 A). */
    readonly liveRootFavorites = injectXtreamGridFavorites(() => 'live');
    /** The programme on air under each tile on screen (C88 A). */
    readonly liveTileEpg = injectLiveTileEpg();
    /** The tiles, or one row per channel (`direct.md` § 6 point 5). */
    readonly liveView = createLiveTilesView();
    /** The channels that answer without a byte, and their switch (C103 A). */
    readonly liveMuted = injectLiveMutedChannels(() =>
        this.liveRootFavorites.ids()
    );
    /**
     * C179 (Hugo, 29 Nov 2026 at 02:27: « s'il y a déjà une personne dessus,
     * mettre du coup le message. Pour dire qu'il y a quelqu'un sur le
     * compte »): the channel shown was refused while somebody else is on the
     * account — the player names it instead of « Impossible de charger le
     * flux ».
     */
    readonly accountInUse = computed(() => {
        const refused = this.liveMuted.accountInUse();
        return refused !== null && refused === this.activePlayback()?.streamUrl;
    });
    /** The language a channel's country is written in, where it tells (D798). */
    readonly liveLanguage = injectLiveLanguage();
    readonly liveRootItemCount = computed(
        () => this.xtreamStore.selectItemsFromSelectedCategory().length
    );
    readonly liveRootHasMore = this.xtreamStore.hasMoreContent;
    /**
     * What the old Direct header counts (T12 D2): the whole account, whatever
     * the category or the search (LivePage.tsx:59-68; C63 A).
     */
    readonly liveRootChannels = computed(
        () =>
            this.xtreamStore.liveRootContent() as readonly LivePageHeaderChannel[]
    );
    /** Each channel's category, for the tiles' « 4K » (27 Nov 2026). */
    readonly liveCategoryNames = createXtreamLiveCategoryNames(
        this.xtreamStore
    );
    /** The grid starts over with each category (C63 A), as Films' does. */
    readonly liveRootResetKey = computed(
        () => `live-root:${this.selectedCategoryId() ?? ''}`
    );
    /**
     * What opens the tiles at their top, as Films' grid (`gridResetKey`): a
     * category, a search, a sort — the grid kept its scroll from one
     * category to the next (20 Nov 2026) — or the view, as the old grid
     * (`CatalogBrowser.tsx:1296-1300`, direct.md:406).
     */
    private readonly liveTilesTopKey = computed(
        () =>
            `${this.liveRootResetKey()}|${this.workspaceSearchTerm()}|${this.liveChannelSortMode()}|${this.liveView.view()}`
    );
    private previousLiveTilesTopKey: string | null = null;
    readonly livePlaylistId = computed(
        () => this.xtreamStore.currentPlaylist()?.id
    );

    readonly selectedCategoryInfo = computed(() => {
        const categoryId = this.selectedCategoryId();
        if (!categoryId) return null;

        const categories = this.categories();
        // Provider categories carry string ids ("101") while the selection
        // is numeric; a strict comparison missed every one and the header
        // fell back to "Channels", which the category dropdown cannot afford.
        const category = categories?.find(
            (c) => String(c.category_id ?? c.id) === String(categoryId)
        );
        const count = this.categoryItemCounts()?.get(categoryId) ?? 0;

        // A null name falls back to a translated label in the template.
        return {
            name: category?.category_name ?? category?.name ?? null,
            count,
        };
    });

    /** Count badge of the channels header; "All Items" has no category entry. */
    readonly sidebarItemCount = computed(
        () => this.selectedCategoryInfo()?.count ?? this.liveRootItemCount()
    );

    private unsubscribeRemoteChannelChange?: () => void;
    private unsubscribeRemoteCommand?: () => void;
    private readonly tuneRequests = inject(XtreamTuneRequests);
    private readonly channelRecall = inject(XtreamLiveChannelRecall);
    private readonly startOver = inject(XtreamLiveStartOver);
    private readonly accountFull = inject(AccountFullCheckService);
    private readonly streamFailover = inject(XtreamStreamFailoverService);
    private readonly inlinePlayer =
        viewChild<WebPlayerViewComponent>('inlinePlayer');
    private readonly activeOwner = signal<XtreamLiveOwner | undefined>(
        undefined
    );
    private archivePreview?: {
        item: XtreamLiveChannelItem;
        queue: readonly XtreamLiveChannelItem[];
    };

    readonly usesEmbeddedPlayer = computed(() =>
        this.portalPlayer.isEmbeddedPlayer()
    );
    private readonly panelPlayback = signal<ResolvedPortalPlayback | null>(
        null
    );
    readonly activePlayback = computed(() => {
        const owner = this.activeOwner();
        const current = this.externalGuide.owner();
        return owner === current || sameXtreamLiveOwner(owner, current)
            ? this.panelPlayback()
            : null;
    });
    private readonly activeLiveItemId = signal<number | null>(null);
    private readonly activeGuideItem = signal<XtreamLiveChannelItem | null>(
        null
    );
    /**
     * Idea 3: the twins already tried for the channel playing, whose own
     * stream stopped; null once another start of a channel begins. C236 a:
     * a version of the channel counts as a twin.
     */
    private liveTwinTries: {
        readonly item: XtreamLiveChannelItem;
        readonly tried: Set<number>;
        /**
         * 3R-JUMELLES-MORTES-WARN: the versions tried that failed after their
         * server answered, with no picture — each one's own verdict, read
         * fresh at its failure, given once nothing takes over.
         */
        readonly dead: XtreamLiveChannelItem[];
    } | null = null;
    /** 3R-WARN-DES-ECHEC: the last playback whose picture came. */
    private livePictureFor: ResolvedPortalPlayback | null = null;
    /**
     * The row whose stream plays under the channel's tile — a twin (idea 3),
     * a version (C236 a) —; null while the channel's own stream plays.
     */
    private readonly liveStandIn = signal<XtreamLiveChannelItem | null>(null);
    /**
     * C235 b: the account's channels by their name brought back (« FR -
     * FRANCE 2 FHD ◉ » → France 2), read once for each list, on the first
     * question only.
     */
    private readonly liveVersions = computed(() =>
        indexLiveVersions(this.getAllLiveStreams())
    );
    /**
     * C96-2 B: the playback whose player's recovery is asking whether its
     * address went down — one question at a time; null once it is answered.
     */
    private failoverCheck: ResolvedPortalPlayback | null = null;
    readonly playbackSessionKey = computed(() => {
        const sourceId = this.activeOwner()?.playlistId;
        const contentId = this.activePlayback()
            ? this.activeLiveItemId()
            : null;
        return sourceId && contentId
            ? createPlaybackSessionKey({ kind: 'live', sourceId, contentId })
            : '';
    });
    readonly activeStreamUrl = computed(
        () => this.activePlayback()?.streamUrl ?? ''
    );
    private readonly externalGuide = inject(XtreamGuideExternalPlayback);
    private readonly archiveReturnSource = computed(() => {
        if (this.usesEmbeddedPlayer()) return undefined;
        const opened = this.externalGuide.unverifiedPlayback()?.source;
        if (opened?.archive) return opened;
        const confirmed = this.externalGuide.confirmed();
        return confirmed?.archive ? confirmed.lockSource : undefined;
    });
    private readonly socketlessRemoteSource = computed(() => {
        const playback = this.externalGuide.unverifiedPlayback();
        return playback?.session.player === 'mpv' &&
            playback.session.mediaObservationUnavailable &&
            !this.externalGuide.confirmed()
            ? playback.source
            : undefined;
    });
    private readonly unverifiedRemoteSource = computed(() => {
        const playback = this.externalGuide.unverifiedPlayback();
        return playback && !this.externalGuide.confirmed()
            ? playback.source
            : undefined;
    });
    private readonly usesSelectionForRemote = computed(
        () =>
            this.usesEmbeddedPlayer() ||
            !this.externalGuide.hasSessionUpdates ||
            (this.settingsStore.player?.() === VideoPlayer.MPV &&
                /(?:^|[\\/])iina(?:-cli)?$/i.test(
                    this.settingsStore.mpvPlayerPath?.()?.trim() ?? ''
                ))
    );
    private readonly remoteLiveItem = computed(() =>
        this.usesSelectionForRemote()
            ? this.selectedLiveItem()
            : (this.externalGuide.confirmed()?.item ??
              this.socketlessRemoteSource()?.channel ??
              null)
    );
    private readonly remoteAnchor = computed(() => {
        if (this.usesSelectionForRemote()) return null;
        const item = (
            this.unverifiedRemoteSource() ??
            this.externalGuide.stoppedTuningSource()
        )?.channel;
        return item &&
            this.channelNavigation
                .remoteChannels()
                .some((channel) => sameXtreamChannelCopy(channel, item))
            ? item
            : null;
    });
    private readonly guideChannel = computed(() =>
        this.usesEmbeddedPlayer()
            ? this.activePlayback()
                ? this.activeGuideItem()
                : null
            : (this.externalGuide.confirmed()?.item ?? null)
    );
    private readonly guideArchiveProgram = computed(() =>
        this.usesEmbeddedPlayer()
            ? this.activeCatchupProgram()
            : (this.externalGuide.confirmed()?.archive ?? null)
    );
    readonly guideNowPlayingChannel = computed(
        () =>
            (this.usesEmbeddedPlayer()
                ? this.activePlayback()?.title
                : this.externalGuide.confirmed()?.session.title) ?? ''
    );
    private readonly playingSchedule = retainXtreamPlayingSchedule(() => {
        const playing = this.guideChannel();
        const refreshed = this.guideSource.playingItem();
        const matches =
            playing && refreshed && sameXtreamChannelCopy(playing, refreshed);
        const copy = matches ? refreshed : playing;
        const selected = this.selectedLiveItem();
        return {
            owner: this.externalGuide.owner(),
            key: copy ? `${copy.category_id}:${scheduleKey(copy)}` : undefined,
            revision: this.guideSource.revision(),
            guide: matches
                ? (this.guideSource.playingScheduleItems() ?? undefined)
                : undefined,
            panel:
                copy &&
                selected &&
                sameXtreamChannelCopy(copy, selected) &&
                scheduleKey(copy) === scheduleKey(selected) &&
                !this.isLoadingEpg()
                    ? this.epgItems()
                    : undefined,
        };
    });
    readonly guideNowPlayingProgram = computed(() => {
        const archive = this.guideArchiveProgram();
        if (archive) return archive;
        const now = epgProviderClockMs(
            this.currentTimeMs(),
            this.epgOffsetMinutes()
        );
        const program = findCurrentEpgItem(this.playingSchedule(), now);
        return program ? toSharedEpgProgram(program) : null;
    });
    /** The playing channel's logo, before its name in the guide's sheet. */
    readonly guideNowPlayingLogo = computed(() => {
        const channel = this.guideChannel();
        return (
            channel?.poster_url?.trim() || channel?.stream_icon?.trim() || ''
        );
    });
    /** Its programmes, from which the sheet names what comes next. */
    readonly guideNowPlayingSchedule = computed(() =>
        this.playingSchedule().map(toSharedEpgProgram)
    );
    /** The tiles show (no channel playing, nothing loading), folded or not. */
    private readonly liveTilesShown = computed(
        () =>
            !this.showLiveChannelSidebar() &&
            !this.isSelectedTypeContentLoading()
    );
    /**
     * The old Direct: the header across, Films' column under it (T12 D3).
     * Last of the fields: it tells the shell as the page is created (V), so
     * all it reads (`activeStreamUrl` among them) must exist by then.
     */
    readonly liveShowcase = createLiveCatalogShowcase({
        shown: computed(
            () =>
                this.liveTilesShown() &&
                !this.livePanels.isCategoriesRailFolded()
        ),
        tiles: this.liveTilesShown,
        lead: this.livePageLead,
    });

    constructor() {
        // S2-3a (Hugo, 28 Nov 2026 at 20:32: « quand je suis dans le
        // direct, je clique sur un direct et que je fais bouton de souris,
        // bah, ça me remet dans le direct et non pas dans Serie ou autre »):
        // while a channel plays in Direct's own player, the mouse's Back
        // button and Alt+← take one step inside Direct — the open guide
        // first, then the channel, back to Direct's grid — before history
        // leaves for the screen before. No pill under the bar.
        registerWorkspaceBack({
            available: () =>
                this.usesEmbeddedPlayer() && !!this.activeStreamUrl(),
            gesturesOnly: true,
            run: () => {
                if (this.guide.isOpen()) this.guide.close();
                else this.stopInlinePlayback();
            },
        });
        // ⌫ and the player's button (idea 34) tune as the remote's zap does.
        this.channelRecall.tuneWith((channel) =>
            this.playLive(channel, true, undefined, true)
        );
        // The player's « Revoir depuis le début » (idea 17): the programme
        // on air, through the programme dialog's own catch-up.
        this.startOver.bind({
            liveChannel: () =>
                this.runtime.supportsProviderCatchUp &&
                this.usesEmbeddedPlayer() &&
                this.activePlayback()?.isLive &&
                !this.activeCatchupProgram()
                    ? this.guideChannel()
                    : null,
            programOnAir: () => this.guideNowPlayingProgram(),
            archiveProgram: () => this.activeCatchupProgram(),
            nowMs: () => this.currentTimeMs(),
            offsetMinutes: () => this.epgOffsetMinutes(),
            play: (program, channel) => void this.playCatchup(program, channel),
            backToLive: () => this.returnToLivePlayback(),
        });
        this.externalGuide.bind({
            enabled: () => !this.usesEmbeddedPlayer(),
            cancelPendingRequest: () => this.tuneRequests.invalidate(),
            dispatchGuard: () => this.tuneRequests.dispatchGuard(),
            current: this.activePlayback,
            currentItem: this.activeGuideItem,
            select: (item) => this.selectGuideLiveItem(item),
            capture: (item, queue) =>
                this.channelNavigation.capture(item, queue, 'replace'),
            restore: ({ item, archive, playback, lockSource }) => {
                this.activeOwner.set(lockSource);
                this.panelPlayback.set(playback);
                this.activeLiveItemId.set(item.xtream_id);
                this.panelCatchupProgram.set(archive);
                this.selectGuideLiveItem(item);
            },
        });
        effect(() => {
            const key = this.liveTilesTopKey();
            if (
                this.previousLiveTilesTopKey !== null &&
                this.previousLiveTilesTopKey !== key
            ) {
                untracked(() => this.scrollLiveTilesToTop());
            }
            this.previousLiveTilesTopKey = key;
        });
        effect(() => {
            if (this.usesEmbeddedPlayer()) return;
            const source =
                this.socketlessRemoteSource() ??
                this.unverifiedRemoteSource() ??
                (!this.externalGuide.confirmed()
                    ? (this.externalGuide.stoppedTuningSource() ??
                      this.externalGuide.remoteTuningSource())
                    : undefined);
            if (!source?.channel) return;
            const { channel, queue } = source;
            untracked(() =>
                this.channelNavigation.capture(
                    channel,
                    queue ?? [channel],
                    'replace'
                )
            );
        });
        this.guide.bind(
            computed(() =>
                this.usesEmbeddedPlayer()
                    ? !!this.activeStreamUrl()
                    : typeof window.electron?.closeExternalPlayerSession ===
                          'function' &&
                      (!!this.externalGuide.confirmed() ||
                          !!this.externalGuide.unverifiedPlayback() ||
                          (this.guide.isOpen() &&
                              (this.externalGuide.launching() ||
                                  !!this.externalGuide.stoppedTuningSource())))
            )
        );
        this.tuneRequests.bindGuide(this.guideSource, {
            usesInlinePlayer: this.usesEmbeddedPlayer,
            playingLiveChannel: () =>
                this.guideArchiveProgram() ? null : this.guideChannel(),
            selectInlineCopy: (item) => {
                this.selectGuideLiveItem(item);
                this.channelNavigation.replacePlayingCopy(item);
            },
            clearPreview: () => {
                this.archivePreview = undefined;
            },
            confirmInline: (onConfirmed) => {
                this.retryInlinePlayback();
                this.confirmInlinePlayback(onConfirmed);
            },
            tune: (item, channels, onConfirmed) =>
                this.playLive(item, true, channels, false, onConfirmed),
            playArchive: (program, item, channels) => {
                void this.playCatchup(program, item, channels);
            },
        });
        effect(() =>
            this.guideSource.setPlayback(
                this.guideChannel(),
                this.guideArchiveProgram() === null
            )
        );
        effect(() => {
            const items = this.guideSource.activePlayingScheduleItems();
            if (!items) return;
            const playing = this.guideSource.playingItem();
            const selected = this.selectedLiveItem();
            if (playing && selected && sameXtreamChannelCopy(playing, selected))
                untracked(() => {
                    if (playing.epg_channel_id !== selected.epg_channel_id)
                        this.xtreamStore.setSelectedItem({
                            ...selected,
                            epg_channel_id: playing.epg_channel_id,
                        });
                    this.xtreamStore.setGuideSchedule(items);
                });
        });

        effect(() => {
            const owner = this.activeOwner();
            const current = this.externalGuide.owner();
            if (owner && !sameXtreamLiveOwner(owner, current)) {
                this.tuneRequests.invalidate();
                // 3R-DIRECT-ROND-COMPTE-CHANGE: the start's spinner, its wait
                // for a place and its word (3R-DIRECT-ATTENTE-MOT) go with
                // the player: no picture will ever end them.
                this.dropLiveStarting();
                this.activeOwner.set(undefined);
                this.archivePreview = undefined;
                this.externalGuide.reset();
                this.panelPlayback.set(null);
                this.activeLiveItemId.set(null);
                this.activeGuideItem.set(null);
                this.panelCatchupProgram.set(null);
                untracked(() => {
                    if (!this.usesEmbeddedPlayer())
                        this.externalGuide.restoreConfirmedPanel();
                });
            }
        });
        effect((onCleanup) => {
            const intervalId = window.setInterval(() => {
                this.currentTimeMs.set(Date.now());
            }, 30_000);

            onCleanup(() => clearInterval(intervalId));
        });

        // Read pending auto-open state once at mount and again on every
        // NavigationEnd. Arriving from another route (a collection's "open in
        // playlist", the dashboard, global search into another portal), the
        // Xtream shell mounts this layout only after its session bootstrap —
        // i.e. AFTER that navigation's NavigationEnd, which a subscription
        // made here can never observe; the history entry still carries the
        // keys, so the mount-time read is what serves those arrivals. The
        // NavigationEnd read covers re-navigation to the same /live route
        // while the component is reused (in-portal search, playlist switch).
        this.liveAutoOpenState.captureFromHistoryState();
        this.router.events
            .pipe(
                filter((e) => e instanceof NavigationEnd),
                takeUntilDestroyed(this.destroyRef)
            )
            .subscribe(() => this.liveAutoOpenState.captureFromHistoryState());

        effect(() => {
            const pendingId = this.pendingAutoOpenLiveItemId();
            if (!pendingId) {
                return;
            }

            // Guard: only process once the live content view is active; otherwise
            // the effect may fire while selectedContentType is still 'vod' and
            // incorrectly conclude the channel isn't found.
            if (this.xtreamStore.selectedContentType() !== 'live') {
                return;
            }

            // The shared store may still serve the PREVIOUS playlist here:
            // NavigationEnd fires before the route session resets it. Stream
            // ids are provider-local, so a colliding id in that catalog would
            // otherwise play the wrong channel and consume the handoff. Wait
            // until the store is the requested playlist's — the effect
            // re-runs when the playlist, catalog or init flag changes.
            const pendingPlaylistId =
                this.liveAutoOpenState.pendingPlaylistId();
            if (
                pendingPlaylistId &&
                this.xtreamStore.currentPlaylist()?.id !== pendingPlaylistId
            ) {
                return;
            }

            // Search across all live streams, not just the category-filtered view,
            // so a channel from a different category can still be auto-opened.
            const allChannels = this.getAllLiveStreams();
            if (!Array.isArray(allChannels) || allChannels.length === 0) {
                return;
            }

            const item = allChannels.find(
                (channel) => Number(channel?.xtream_id) === pendingId
            );
            if (!item) {
                // "Not in the catalog" is a verdict only once this
                // playlist's catalog has finished loading.
                if (this.xtreamStore.isContentInitialized()) {
                    this.liveAutoOpenState.clearPendingItem();
                }
                return;
            }

            this.playLive(
                item,
                undefined,
                this.channelNavigation.channelsForAutoOpen(item)
            );
            // Ensure selectedItem is set so EPG loading and remote-control
            // status reflect the channel (constructStreamUrl also does this
            // internally, but an explicit call makes the intent clear and
            // keeps the auto-open path testable in isolation).
            this.xtreamStore.setSelectedItem(
                item as unknown as Record<string, unknown>
            );
            this.liveAutoOpenState.clearPendingItem();
            this.liveAutoOpenState.clearHistoryState();
        });

        effect(() => {
            const remoteControl = this.remoteControlBridge;
            if (!remoteControl?.updateRemoteControlStatus) {
                return;
            }

            const selectedContentType = this.xtreamStore.selectedContentType();
            const selectedItem = this.remoteLiveItem();
            const channels = this.getVisibleChannels();
            const activeProgram =
                selectedItem && this.supportsProviderEpg
                    ? this.usesSelectionForRemote()
                        ? (this.activeCatchupProgram() ?? this.currentEpgItem())
                        : this.externalGuide.confirmed()
                          ? this.guideNowPlayingProgram()
                          : null
                    : null;

            if (
                selectedContentType !== 'live' ||
                !(
                    selectedItem ||
                    this.remoteAnchor() ||
                    this.externalGuide.remoteTuningSource()
                )
            ) {
                remoteControl.updateRemoteControlStatus({
                    portal: 'xtream',
                    isLiveView: false,
                    supportsVolume: false,
                });
                return;
            }

            const currentIndex = channels.findIndex(
                (item) =>
                    Number(item.xtream_id) === Number(selectedItem?.xtream_id)
            );

            remoteControl.updateRemoteControlStatus({
                portal: 'xtream',
                isLiveView: true,
                channelName: selectedItem?.title ?? selectedItem?.name,
                channelNumber: currentIndex >= 0 ? currentIndex + 1 : undefined,
                epgTitle: activeProgram?.title,
                epgStart: activeProgram?.start,
                epgEnd: this.getProgramStop(activeProgram),
                supportsVolume: false,
            });
        });
    }

    ngOnInit() {
        const remoteControl = this.remoteControlBridge;
        if (remoteControl?.onChannelChange) {
            const unsubscribe = remoteControl.onChannelChange(
                (data: { direction: 'up' | 'down' }) => {
                    this.handleRemoteChannelChange(data.direction);
                }
            );
            if (typeof unsubscribe === 'function') {
                this.unsubscribeRemoteChannelChange = unsubscribe;
            }
        }
        if (remoteControl?.onRemoteControlCommand) {
            const unsubscribe = remoteControl.onRemoteControlCommand(
                (command) => {
                    this.handleRemoteControlCommand(command);
                }
            );
            if (typeof unsubscribe === 'function') {
                this.unsubscribeRemoteCommand = unsubscribe;
            }
        }

        const sortMode = restorePortalChannelSortMode(
            LIVE_CHANNEL_SORT_STORAGE_KEY
        );
        this.liveChannelSortMode.set(sortMode);
        // The grid follows the list's sort (C64 A), from its first frame.
        this.xtreamStore.setLiveSortMode(sortMode);
    }

    /**
     * 3R-SONDE-ATTENTE-VISIBLE: the channel whose start waits on « Compte
     * plein », as the grid reads ids (`String(xtream_id)`, as `liveMuted`):
     * its tile shows a spinner on its logo. Never kept on disk.
     * 3R-CASE-ROND-SONDE: in Direct's own player it stays past « go » until
     * the first picture (or a failure, the stop, another click), and the
     * row of the list beside the player shows it too.
     */
    protected readonly liveStartingIds =
        signal<ReadonlySet<string>>(NO_LIVE_STARTING);
    /** The request whose start the mark shows (a newer click takes it). */
    private liveStartingFor: unknown = null;
    /**
     * 3R-ROND-ATTENTE-MOT-QUITTE: aborted as that start is dropped (the stop,
     * Direct left, another click), so its wait for the provider — and the
     * word saying so — ends at once.
     */
    private liveStartDropped: AbortController | null = null;
    /**
     * 3R-DIRECT-ATTENTE-MOT: the word at the bottom of the screen while a
     * start turns without its picture — past 5 s, and at once as another
     * source is tried in silence. It goes with the mark (`dropLiveStarting`);
     * a zap, which shows no mark, counts its 5 s too.
     */
    private readonly slowStart = new LiveStartSlowNotice(() => {
        const playback = this.activePlayback();
        return (
            this.usesEmbeddedPlayer() &&
            !!playback?.streamUrl &&
            playback !== this.livePictureFor &&
            !this.panelCatchupProgram()
        );
    });

    /**
     * The mark goes: any (a click that asks nothing, the stop), or only
     * `request`'s — an older click's late answer leaves the newer one's.
     * Not `isCurrent`: every `invalidate()` (an account switched, a catch-up
     * begun…) drops a waiting start, and its mark would stay up for good.
     * Written, never read: `playLive` may run inside an effect.
     */
    private dropLiveStarting(request?: unknown): void {
        if (request !== undefined && request !== this.liveStartingFor) return;
        this.liveStartingFor = null;
        this.liveStartingIds.set(NO_LIVE_STARTING);
        this.liveStartDropped?.abort();
        this.liveStartDropped = null;
        this.slowStart.end();
    }

    /**
     * S2-3a: the channel in Direct's own player stops and the grid comes
     * back; a start still waiting (« Compte plein », a twin) is dropped, and
     * the player's session key (`activeLiveItemId`) goes with the channel.
     */
    private stopInlinePlayback(): void {
        this.tuneRequests.invalidate();
        this.dropLiveStarting();
        this.liveTwinTries = null;
        this.liveStandIn.set(null);
        this.archivePreview = undefined;
        this.panelPlayback.set(null);
        this.activeLiveItemId.set(null);
        this.panelCatchupProgram.set(null);
    }

    playLive(
        item: XtreamLiveChannelItem,
        startPlayback = !this.settingsStore.openStreamOnDoubleClick(),
        displayedChannels?: readonly XtreamLiveChannelItem[],
        remote = false,
        onConfirmed?: () => void,
        keepStarting = false
    ): void {
        const request = this.tuneRequests.begin();
        const playlist = this.xtreamStore.currentPlaylist();
        const account = playlist && { ...playlist, _id: playlist.id };
        if (startPlayback && account && !this.accountFull.holds(account)) {
            // « Compte plein »: the first start on this account asks the
            // provider first; a zap while this app reads from it never waits.
            // A newer click while it answers wins (the replay's pattern).
            // Meanwhile the clicked tile shows it starts (3R-SONDE-ATTENTE-
            // VISIBLE): the wait lasts up to 2 min when our own probe holds
            // the place (`OWN_HOLD_WAIT_MAX_MS`), and nothing moved, so he
            // clicked again.
            this.liveStartDropped?.abort();
            const dropped = new AbortController();
            this.liveStartDropped = dropped;
            this.liveStartingFor = request;
            this.liveStartingIds.set(new Set([String(item.xtream_id)]));
            // Its word waits while « Ta place se libère » may be up.
            this.slowStart.begin(true);
            const wanted = {
                still: () => this.tuneRequests.isCurrent(request),
                dropped: dropped.signal,
            };
            void this.accountFull.confirmStart(account, wanted).then(
                (go) => {
                    if (!go || !this.tuneRequests.isCurrent(request)) {
                        this.dropLiveStarting(request);
                        return;
                    }
                    this.tuneLive(request.owner, item, displayedChannels, {
                        startPlayback,
                        remote,
                        onConfirmed,
                    });
                    this.slowStart.placeGiven();
                    // 3R-CASE-ROND-SONDE (Hugo, 5 Dec 2026 at 02:48: « oui »):
                    // « go » is not the picture — the provider may still count
                    // our own probe's connection for ~11 s. In Direct's own
                    // player the mark stays until its first picture
                    // (`onInlinePlaybackStarted`), a failure or the stop;
                    // anywhere else nothing would ever drop it, so it goes.
                    if (
                        !this.usesEmbeddedPlayer() ||
                        !this.activePlayback()?.streamUrl
                    )
                        this.dropLiveStarting(request);
                },
                (error: unknown) => {
                    // Nothing starts, as before; the error is still told.
                    this.dropLiveStarting(request);
                    console.warn('[Direct] « Compte plein » failed', error);
                }
            );
            return;
        }
        // 3R-ROND-JUMELLE: the same start again on the account's address
        // that answers (`keepStarting`) keeps its mark until its picture —
        // the failed player still reads the account, so `holds` is true.
        if (!keepStarting) {
            this.dropLiveStarting();
            // 3R-DIRECT-ATTENTE-MOT: a zap counts its own 5 s.
            if (startPlayback) this.slowStart.begin();
        }
        this.tuneLive(request.owner, item, displayedChannels, {
            startPlayback,
            remote,
            onConfirmed,
        });
    }

    private tuneLive(
        owner: XtreamLiveOwner | undefined,
        item: XtreamLiveChannelItem,
        displayedChannels: readonly XtreamLiveChannelItem[] | undefined,
        {
            startPlayback,
            remote,
            onConfirmed,
        }: { startPlayback: boolean; remote: boolean; onConfirmed?: () => void }
    ): void {
        if (
            startPlayback &&
            owner &&
            !this.usesEmbeddedPlayer() &&
            this.externalGuide.hasSessionUpdates
        ) {
            const keepPanel =
                (remote || this.guide.isOpen()) &&
                !!this.externalGuide.confirmed();
            this.applyLivePlayback(
                item,
                true,
                displayedChannels,
                remote,
                onConfirmed,
                keepPanel
            );
            return;
        }
        this.applyLivePlayback(
            item,
            startPlayback,
            displayedChannels,
            remote,
            onConfirmed
        );
    }

    private applyLivePlayback(
        item: XtreamLiveChannelItem,
        startPlayback: boolean,
        displayedChannels: readonly XtreamLiveChannelItem[] | undefined,
        remote: boolean,
        onConfirmed?: () => void,
        keepPanel = false
    ): void {
        const streamUrl = keepPanel
            ? this.xtreamStore.constructStreamUrl(item, undefined, false)
            : this.guide.isOpen()
              ? this.xtreamStore.constructStreamUrl(item, (signal) =>
                    this.readGuideSchedule(item, signal)
                )
              : this.xtreamStore.constructStreamUrl(item);
        const tracksExternalPlayback =
            !this.usesEmbeddedPlayer() && this.externalGuide.hasSessionUpdates;
        const captureOnSelection = this.usesSelectionForRemote();
        const scope =
            displayedChannels ??
            (captureOnSelection || !remote
                ? this.channelNavigation.displayedChannels()
                : []);
        this.archivePreview =
            tracksExternalPlayback && !startPlayback
                ? { item, queue: scope }
                : undefined;
        const queuePolicy = remote
            ? displayedChannels
                ? 'replace'
                : 'preserve'
            : 'on-channel-change';
        if (captureOnSelection)
            this.channelNavigation.capture(item, scope, queuePolicy);
        const playlist = this.xtreamStore.currentPlaylist();
        // C236 a (Hugo, 30 Nov 2026 at 18:12): a ⚠ channel whose version in
        // its own country plays starts that version, silently, under its own
        // tile, title and guide — as a twin takes over (idea 3).
        const standIn = streamUrl ? this.workingLiveVersionOf(item) : null;
        const playedUrl = standIn
            ? this.xtreamStore.constructStreamUrl(standIn, undefined, false)
            : streamUrl;
        const playback: ResolvedPortalPlayback = {
            streamUrl: playedUrl,
            liveAutoTsUrl: playlist
                ? this.xtreamUrlService.constructAutoLiveTsUrl(
                      playlist,
                      (standIn ?? item).xtream_id
                  )
                : undefined,
            userAgent: playlist?.userAgent,
            referer: playlist?.referrer,
            origin: playlist?.origin,
            // The player writes the name as the tile does, without its
            // frames (idea 7); the history keeps the provider's.
            title: channelNameWithoutFrames(item.title ?? item.name ?? ''),
            thumbnail: item.poster_url ?? item.stream_icon ?? null,
            isLive: true,
        };
        if (!keepPanel) {
            this.liveTwinTries = standIn
                ? { item, tried: new Set([standIn.xtream_id]), dead: [] }
                : null;
            this.liveStandIn.set(standIn);
            this.panelCatchupProgram.set(null);
            if (!remote && !this.guide.isOpen())
                this.selectLiveItemCategory(item);
            this.activeLiveItemId.set(item.xtream_id);
            this.activeGuideItem.set(item);
            this.activeOwner.set(this.externalGuide.owner());
            this.panelPlayback.set(playback);
        }
        const launchId =
            tracksExternalPlayback &&
            this.externalGuide.owner() &&
            playedUrl &&
            startPlayback
                ? crypto.randomUUID()
                : undefined;
        if (startPlayback && playedUrl) {
            this.channelRecall.record(item);
            this.recordRecentItem(
                playedUrl,
                {
                    xtreamId: item.xtream_id,
                    contentType: 'live',
                    playedContent: {
                        title: item.title ?? item.name ?? '',
                        posterUrl: item.poster_url ?? item.stream_icon,
                        categoryId: item.category_id,
                        tmdbId: item.tmdb_id ?? undefined,
                        releaseYear: item.release_year ?? undefined,
                    },
                },
                this.usesEmbeddedPlayer()
                    ? this.playbackSessionKey()
                    : undefined,
                launchId
            );
        }
        if (this.usesEmbeddedPlayer()) {
            this.confirmInlinePlayback(onConfirmed);
            return;
        }
        if (!startPlayback) return;
        this.externalGuide.start(
            playback,
            item,
            null,
            this.channelNavigation.queueFor(item, scope, queuePolicy),
            {
                remote,
                onConfirmed,
                launchId,
                replaceWith:
                    remote || this.guide.isOpen()
                        ? this.settingsStore.player?.()
                        : undefined,
            }
        );
    }

    private confirmInlinePlayback(callback?: () => void): void {
        const player = this.inlinePlayer();
        this.tuneRequests.confirmInlineWhenReady(
            callback,
            !!player &&
                player.playback() === this.activePlayback() &&
                player.hasStartedPlayback()
        );
    }

    private retryInlinePlayback(): boolean {
        const player = this.inlinePlayer();
        return (
            !!player &&
            player.playback() === this.activePlayback() &&
            player.retryFailedPlayback()
        );
    }

    onInlinePlaybackStarted(playback: ResolvedPortalPlayback): void {
        if (playback !== this.activePlayback()) return;
        // Its first picture: the channel started (3R-CASE-ROND-SONDE).
        this.dropLiveStarting();
        this.livePictureFor = playback;
        this.tuneRequests.confirmInline();
        // C103 A: its picture came, so a muted channel leaves the list (a
        // catch-up programme says nothing of the channel itself).
        const item = this.playingLiveRow();
        const account = this.xtreamStore.currentPlaylist();
        if (item && account && !this.panelCatchupProgram())
            this.liveMuted.playing(account, item);
    }

    /**
     * The row whose stream plays: the channel's, or the twin's or version's
     * under its tile (C236 a) — a verdict goes to the stream it was read on,
     * never to the channel clicked.
     */
    private playingLiveRow(): XtreamLiveChannelItem | null {
        const item = this.activeGuideItem();
        return item ? (this.liveStandIn() ?? item) : null;
    }

    /**
     * C236 a (Hugo, 30 Nov 2026 at 18:12): the stream playing is ⚠ — no
     * version in the channel's own country is known to play —, so the bar
     * under the player offers its other versions: its own country's first,
     * then the other countries' (those on its guide first), the ones known
     * to play first in each, never a ⚠ one. Another country may be another
     * channel (« LUX - RTL », « DE - RTL »): offered, never played in its
     * place — but France's on the guide of a French-speaking country's
     * channel are that channel (C330 b): offered after its own country's.
     * Each under its own name.
     */
    readonly liveVersionChoices = computed(() => {
        const item = this.activeGuideItem();
        const muted = this.liveMuted.ids();
        if (
            !item ||
            !muted ||
            !this.activePlayback() ||
            this.panelCatchupProgram()
        )
            return [];
        const played = this.liveStandIn() ?? item;
        if (!muted.has(String(played.xtream_id))) return [];
        const { sameCountry, frenchOnGuide, otherCountries } = liveVersionsOf(
            item,
            this.liveVersions()
        );
        const works = this.liveVersionWorks();
        const offered = (rows: readonly XtreamLiveChannelItem[]) => {
            const open = rows.filter(
                (row) =>
                    row.xtream_id !== played.xtream_id &&
                    !muted.has(String(row.xtream_id))
            );
            return [
                ...open.filter(works),
                ...open.filter((row) => !works(row)),
            ];
        };
        return [
            ...offered(sameCountry),
            ...offered(frenchOnGuide),
            ...offered(otherCountries),
        ]
            .slice(0, LIVE_VERSION_CHOICES)
            .map((row) => ({
                row,
                label: channelNameWithoutFrames(row.title ?? row.name ?? ''),
            }));
    });

    /** A version from the bar: it plays as itself, under its own tile. */
    playLiveVersion(row: XtreamLiveChannelItem): void {
        this.playLive(row, true);
    }

    /**
     * Which rows play, as far as the app knows: not ⚠, and the app's one
     * checker (3R-T1) had a clear answer from them these 30 min. Read through
     * the checker, so the bar follows each of its verdicts.
     */
    private liveVersionWorks(): (row: XtreamLiveChannelItem) => boolean {
        return (row) => this.liveMuted.works(row.xtream_id);
    }

    /** C236 a: for a ⚠ channel, its version in its own country that plays. */
    private workingLiveVersionOf(
        item: XtreamLiveChannelItem
    ): XtreamLiveChannelItem | null {
        if (!this.liveMuted.ids()?.has(String(item.xtream_id))) return null;
        return liveWorkingVersion(
            item,
            this.liveVersions(),
            this.liveVersionWorks()
        );
    }

    /**
     * C96-2 B (Hugo, 20 Nov 2026 at 14:07): a channel that stops may be on an
     * address of the account that went down. Once another of its addresses
     * answers, the same channel starts again there, as a remote zap does
     * (neither the category nor the queue moves). The error code cannot tell
     * a dead server: a stream cut mid-way (`UnrecoverableEarlyEof`) is a
     * network error with no HTTP code, as a network cut is (9b). The account
     * check tells, and costs one request for an account with backups only. A codec or DRM error, which a
     * backup of the same provider serves the same, a catch-up programme or a
     * newer choice keep the player's own error.
     *
     * Idea 3 (Hugo, 22 Nov 2026 at 14:56; the old Direct's D303, which tried
     * it after the account's other addresses): when no other address takes
     * over, the channel's twin does — another stream the provider sends under
     * the same name —, silent as a backup address is, under the same tile,
     * guide and title. Each twin once, the ones known muted left out.
     */
    onInlinePlaybackFailed(code: PlaybackDiagnosticCode): void {
        const playback = this.activePlayback();
        const item = this.activeGuideItem();
        const account = this.xtreamStore.currentPlaylist();
        if (
            code === 'drm-or-encryption' ||
            !playback?.streamUrl ||
            !item ||
            !account ||
            this.panelCatchupProgram()
        ) {
            // Nothing takes over: the spinner kept since « Compte plein »
            // goes (3R-CASE-ROND-SONDE).
            this.dropLiveStarting();
            return;
        }
        // 3R-ROND-JUMELLE (the 5th window, 5 Dec 2026): a twin, a version or
        // another address of the account may still take over in silence —
        // the spinner stays until its first picture, and goes as soon as
        // nothing follows. This start's own mark: a newer click or the stop
        // may take or drop it while the account answers.
        const starting = this.liveStartingFor;
        if (code === 'unsupported-codec') {
            // C235 b: a picture this player cannot decode (an HEVC stream on
            // a PC without its decoder) — another server of the provider
            // serves the same; a version of the channel in another codec may
            // play. Tried silently, under the same tile, as a twin is.
            const version = this.nextLiveTwin(item, true);
            if (version) {
                this.playLiveTwin(item, version, playback);
                // 3R-DIRECT-ATTENTE-MOT: tried in silence, said at once.
                this.slowStart.tryingAnotherSource();
            } else this.dropLiveStarting();
            return;
        }
        const played = this.playingLiveRow() ?? item;
        const twin = this.nextLiveTwin(item);
        // 3R-WARN-DES-ECHEC: its server answered, and no picture came — a
        // dead stream, read now, while the failure's answer is fresh.
        const answered =
            this.livePictureFor !== playback &&
            this.liveMuted.answeredNow(playback.streamUrl);
        // 3R-JUMELLES-MORTES-WARN (the 5th window, 5 Dec 2026): the versions
        // tried before that died so, each read at its own failure (C236 a),
        // take their ⚠ too once nothing follows. The last one's alone left
        // the tile, which shows the first, without one: with both versions
        // of a channel dead, each click lost 22 s again.
        const tries =
            this.liveTwinTries?.item === item ? this.liveTwinTries : null;
        const dead = twin
            ? []
            : [...(tries?.dead ?? []), ...(answered ? [played] : [])];
        // C103 A: the provider asked again, fresh, as the old player did
        // when a stream stopped for good; a codec or DRM error had bytes.
        // Not while a twin is left: the channel itself may still play.
        if (!twin) this.liveMuted.stopped(account, played, playback.streamUrl);
        void this.streamFailover.moveOn(account, playback.streamUrl).then(
            (moved) => {
                // Their ⚠ at once, unless another address takes over: then
                // what was read on the old one no longer holds.
                if (moved) tries?.dead.splice(0);
                else
                    for (const row of dead)
                        this.liveMuted.failedWithoutPicture(account, row);
                // A newer click took the mark, or the stop or Direct left
                // dropped it: that wins — this late answer neither starts
                // the old channel nor touches the mark.
                if (this.liveStartingFor !== starting) return;
                const now = this.activePlayback();
                if (now !== playback) {
                    // Another start took the player and keeps or drops the
                    // mark itself; with no player left, nothing would.
                    if (!now) this.dropLiveStarting(starting);
                    return;
                }
                if (moved)
                    this.playLive(item, true, undefined, true, undefined, true);
                else if (twin) {
                    if (answered) this.keepDeadVersion(item, played);
                    this.playLiveTwin(item, twin, playback);
                } else {
                    this.dropLiveStarting(starting);
                    return;
                }
                // 3R-DIRECT-ATTENTE-MOT: another address or a twin, tried in
                // silence — said at once.
                this.slowStart.tryingAnotherSource();
            },
            // No answer at all (a throw reading the account's addresses):
            // nothing follows, so this start's mark goes.
            () => this.dropLiveStarting(starting)
        );
    }

    /**
     * 3R-JUMELLES-MORTES-WARN: a version whose server answered with no
     * picture while a twin is left — its ⚠ waits for the last try.
     */
    private keepDeadVersion(
        item: XtreamLiveChannelItem,
        row: XtreamLiveChannelItem
    ): void {
        const tries =
            this.liveTwinTries?.item === item
                ? this.liveTwinTries
                : { item, tried: new Set<number>(), dead: [] };
        tries.dead.push(row);
        this.liveTwinTries = tries;
    }

    /**
     * The channel's next twin to try: not tried yet, not known muted — its
     * twins under the very same name first (idea 3), then its versions in
     * its own country (C235 b, C236 a) and, for a French-speaking country's
     * channel, France's on its guide (C330 b), those known to play first. For a
     * codec the player cannot decode (`otherCodec`), the versions under
     * another name only — a twin under the very same name is the same stream
     * again —, an HEVC one last.
     */
    private nextLiveTwin(
        item: XtreamLiveChannelItem,
        otherCodec = false
    ): XtreamLiveChannelItem | undefined {
        const tries = this.liveTwinTries;
        const tried = tries?.item === item ? tries.tried : null;
        const muted = this.liveMuted.ids();
        const index = this.liveVersions();
        const nameOf = (row: XtreamLiveChannelItem) =>
            liveTwinKey(row.title ?? row.name);
        // The names whose stream this player could not decode.
        const failedNames = otherCodec
            ? new Set(
                  [item.xtream_id, ...(tried ?? [])].map((id) => {
                      const row =
                          id === item.xtream_id
                              ? item
                              : index.byId.get(String(id));
                      return row ? nameOf(row) : '';
                  })
              )
            : null;
        const open = (row: XtreamLiveChannelItem) =>
            row.xtream_id !== item.xtream_id &&
            !tried?.has(row.xtream_id) &&
            !muted?.has(String(row.xtream_id)) &&
            !failedNames?.has(nameOf(row));
        if (!otherCodec) {
            const twin = liveTwinsOf(item, this.getAllLiveStreams()).find(open);
            if (twin) return twin;
        }
        const { sameCountry, frenchOnGuide } = liveVersionsOf(item, index);
        const versions = [...sameCountry, ...frenchOnGuide].filter(open);
        if (versions.length === 0) return undefined;
        const works = this.liveVersionWorks();
        const rank = (row: XtreamLiveChannelItem) =>
            (otherCodec && isHevcName(row.title ?? row.name) ? 2 : 0) +
            (works(row) ? 0 : 1);
        return versions.reduce((best, row) =>
            rank(row) < rank(best) ? row : best
        );
    }

    /**
     * The twin's stream in the channel's playback: its title, its guide, its
     * tile and its place in the queue stay the channel's.
     */
    private playLiveTwin(
        item: XtreamLiveChannelItem,
        twin: XtreamLiveChannelItem,
        playback: ResolvedPortalPlayback
    ): void {
        const tries =
            this.liveTwinTries?.item === item
                ? this.liveTwinTries
                : { item, tried: new Set<number>(), dead: [] };
        tries.tried.add(twin.xtream_id);
        this.liveTwinTries = tries;
        this.liveStandIn.set(twin);
        const playlist = this.xtreamStore.currentPlaylist();
        this.panelPlayback.set({
            ...playback,
            streamUrl: this.xtreamStore.constructStreamUrl(
                twin,
                undefined,
                false
            ),
            liveAutoTsUrl: playlist
                ? this.xtreamUrlService.constructAutoLiveTsUrl(
                      playlist,
                      twin.xtream_id
                  )
                : undefined,
        });
    }

    /**
     * C96-2 B, again since H26-5-1b (ef43e7134): a .ts or HLS channel whose
     * provider cuts it starts again on the same address, by the player's own
     * recovery (`mpegts-live-recovery.ts`, `hls-fatal-recovery.ts`), so no
     * failure comes and `onInlinePlaybackFailed` never tries the backups.
     * The recovery says each time it takes over: the account check then
     * tells whether that address went down — one check at a time, asked
     * again at the next try if the address still answered (it may go down
     * later), nothing for an account without backups. Moved: the channel
     * starts on the address that answers. Not moved: the recovery goes on.
     * No stream is opened here (one connection: a muted-channel probe would
     * open a second).
     */
    onInlinePlaybackReconnecting(): void {
        const playback = this.activePlayback();
        const item = this.activeGuideItem();
        const account = this.xtreamStore.currentPlaylist();
        if (
            !playback?.streamUrl ||
            !item ||
            !account ||
            this.panelCatchupProgram() ||
            this.failoverCheck === playback
        )
            return;
        this.failoverCheck = playback;
        // 3R-ROND-JUMELLE: a first start cut before its picture moves to the
        // address that answers with its spinner, if no newer click took it.
        const starting = this.liveStartingFor;
        void this.streamFailover
            .moveOn(account, playback.streamUrl)
            .then((moved) => {
                if (this.failoverCheck === playback) this.failoverCheck = null;
                if (moved && this.activePlayback() === playback) {
                    this.playLive(
                        item,
                        true,
                        undefined,
                        true,
                        undefined,
                        starting !== null && this.liveStartingFor === starting
                    );
                    // 3R-DIRECT-ATTENTE-MOT: before its first picture, another
                    // address tried in silence — said at once.
                    if (playback !== this.livePictureFor)
                        this.slowStart.tryingAnotherSource();
                }
            });
    }

    async onProgramActivated(event: EpgProgramActivationEvent): Promise<void> {
        const selectedItem = this.selectedLiveItem();
        if (!selectedItem?.xtream_id) {
            return;
        }

        if (
            event.type === 'download-catchup' ||
            event.type === 'copy-catchup-url'
        ) {
            await activateXtreamArchiveAction(
                event,
                this.xtreamStore.currentPlaylist(),
                selectedItem,
                this.archiveDownloadsAvailable(),
                {
                    copy: this.archiveCopy,
                    downloads: this.archiveDownloads,
                    urls: this.xtreamUrlService,
                }
            );
            return;
        }
        if (event.type === 'live') {
            this.playLive(selectedItem, true);
            return;
        }

        await this.playCatchup(event.program, selectedItem);
    }

    /** Direct's one sort (C64 A): the toolbar's list and the list's menu. */
    setLiveChannelSortMode(mode: PortalChannelSortMode): void {
        this.liveChannelSortMode.set(mode);
        this.xtreamStore.setLiveSortMode(mode);
        persistPortalChannelSortMode(LIVE_CHANNEL_SORT_STORAGE_KEY, mode);
    }

    onLiveRootLoadMore(): void {
        this.xtreamStore.loadMoreContent();
    }

    /** The tiles back at their top, as Films' `scrollGridToTop`. */
    private scrollLiveTilesToTop(): void {
        (this.hostElement.nativeElement as HTMLElement)
            .querySelector<HTMLElement>('#live-channel-tiles')
            ?.scrollTo?.({ top: 0 });
    }

    onLiveRootItemClick(item: unknown): void {
        this.playLive(
            item as XtreamLiveChannelItem,
            undefined,
            this.liveRootItems() as unknown as XtreamLiveChannelItem[]
        );
    }

    onLiveEpgPanelCollapsedChange(collapsed: boolean): void {
        const state: LiveEpgPanelState = collapsed ? 'collapsed' : 'expanded';
        this.liveEpgPanelState.set(state);
        persistLiveEpgPanelState(state);
    }

    @HostListener('document:keydown', ['$event'])
    handleSidebarShortcut(event: KeyboardEvent): void {
        this.guide.handleKey(event);
        if (event.defaultPrevented || this.guide.isOpen()) return;
        if (this.channelRecall.handleKey(event, this.hostElement.nativeElement))
            return;

        if (
            (event.metaKey || event.ctrlKey) &&
            event.key.toLowerCase() === 'b' &&
            !isTypingInInput(event) &&
            // Behind the workspace's phone context drawer the route content
            // is inert; this document-level listener still fires, so it
            // opts out itself instead of toggling an obscured sidebar.
            !this.hostElement.nativeElement.closest('[inert]')
        ) {
            event.preventDefault();
            this.livePanels.toggleSidebar();
        }
    }

    onLiveEpgDateNavigation(direction: EpgDateNavigationDirection): void {
        this.selectedLiveEpgDate.set(
            shiftEpgDateKey(this.selectedLiveEpgDate(), direction)
        );
    }

    onLiveEpgSelectedDateChange(selectedDate: string): void {
        this.selectedLiveEpgDate.set(selectedDate);
    }

    returnToLivePlayback(): void {
        const source = this.archiveReturnSource();
        const item =
            source?.channel ??
            (this.activeCatchupProgram() && this.activeGuideItem()) ??
            this.selectedLiveItem();
        if (item?.xtream_id) this.playLive(item, true, source?.queue, !!source);
    }

    ngOnDestroy(): void {
        this.tuneRequests.invalidate();
        this.dropLiveStarting();
        this.unsubscribeRemoteChannelChange?.();
        this.unsubscribeRemoteCommand?.();
        // Leaving the live view would otherwise keep the last channel
        // advertised as live on the remote forever.
        this.remoteControlBridge?.updateRemoteControlStatus?.(
            REMOTE_CONTROL_RESET_STATUS
        );
    }

    /**
     * C151 (Hugo, 27 Nov 2026 at 02:12: « passer à la prochaine chaîne »;
     * 02:21: « Quand j'appuie sur le bouton, oui, il doit aller à la chaîne
     * d'avant »): the keyboard's « suivant » tunes the next channel of the
     * list the remote zaps through, « précédent » the one before, round at
     * its ends — the same tune as the remote's. False on a replay (the keys
     * keep their 15 s there, as in films and series), with fewer than two
     * channels, or none playing in the list: the key then does what it did.
     */
    zapChannel(direction: PlayerChannelZapDirection): boolean {
        if (this.activePlayback()?.isLive === false) return false;
        if (this.getVisibleChannels().length < 2) return false;
        return this.handleRemoteChannelChange(
            direction === 'next' ? 'down' : 'up'
        );
    }

    /** True when a channel was tuned (or the one playing tried again). */
    private handleRemoteChannelChange(direction: 'up' | 'down'): boolean {
        const selectionBased = this.usesSelectionForRemote();
        const tuning = selectionBased
            ? undefined
            : this.externalGuide.remoteTuningSource()?.channel;
        const anchor = this.remoteAnchor();
        const activeItem = tuning ?? this.remoteLiveItem() ?? anchor;
        if (!activeItem?.xtream_id) {
            return false;
        }

        const channels = this.getVisibleChannels();
        const nextItem = getAdjacentChannelItem(
            channels,
            activeItem.xtream_id,
            direction,
            (item) => item.xtream_id
        );

        const socketless = this.usesEmbeddedPlayer()
            ? undefined
            : this.socketlessRemoteSource();
        const archive = socketless
            ? socketless.archive
            : selectionBased
              ? this.activeCatchupProgram()
              : this.guideArchiveProgram();
        if (!nextItem) return false;
        if (nextItem.xtream_id === activeItem.xtream_id) {
            if (tuning) return false;
            if (!archive && !anchor) {
                if (!this.usesEmbeddedPlayer()) return false;
                const playback = this.activePlayback();
                if (
                    playback?.isLive &&
                    this.activeLiveItemId() === nextItem.xtream_id
                ) {
                    if (this.retryInlinePlayback())
                        this.tuneRequests.invalidate();
                    return true;
                }
            }
        }

        this.playLive(nextItem, true, undefined, true);
        return true;
    }

    private handleRemoteControlCommand(command: {
        type:
            | 'channel-select-number'
            | 'volume-up'
            | 'volume-down'
            | 'volume-toggle-mute';
        number?: number;
    }): void {
        if (command.type !== 'channel-select-number' || !command.number) {
            return;
        }

        const channels = this.getVisibleChannels();
        const channel = getChannelItemByNumber(channels, command.number);
        if (!channel) {
            return;
        }

        const playing = this.usesSelectionForRemote()
            ? null
            : this.externalGuide.confirmed();
        if (
            playing?.item.xtream_id === channel.xtream_id &&
            !playing.archive &&
            !playing.session.playbackUnverified &&
            !this.externalGuide.isStopping()
        ) {
            this.tuneRequests.invalidate();
            const cancelled = this.externalGuide.cancelPendingSwitch(channel);
            if (cancelled)
                this.tuneRequests.afterCancellation(
                    cancelled,
                    channel.xtream_id,
                    () => this.playLive(channel, true, undefined, true)
                );
            return;
        }
        this.playLive(channel, true, undefined, true);
    }

    handleExternalFallbackRequest(request: PlaybackFallbackRequest): void {
        const launch = this.portalPlayer.openExternalPlayback(
            request.playback,
            request.player
        );
        request.trackLaunch(launch);
        void launch;
    }

    private getAllLiveStreams(): XtreamLiveChannelItem[] {
        return this.xtreamStore.liveStreams() as unknown as XtreamLiveChannelItem[];
    }

    private getVisibleChannels(): XtreamLiveChannelItem[] {
        return [...this.channelNavigation.remoteChannels()];
    }

    private selectLiveItemCategory(item: XtreamLiveChannelItem): void {
        const categoryId = Number(item.category_id);
        if (Number.isFinite(categoryId) && categoryId > 0) {
            this.xtreamStore.setSelectedCategory(categoryId);
        }
    }

    private async playCatchup(
        program: EpgProgram,
        item: XtreamLiveChannelItem,
        displayedChannels?: readonly XtreamLiveChannelItem[]
    ): Promise<void> {
        const playlist = this.xtreamStore.currentPlaylist();
        if (!playlist) {
            return;
        }

        const startTimestamp = getProgramTimestampSeconds(
            program.start,
            program.startTimestamp
        );
        const stopTimestamp = getProgramTimestampSeconds(
            program.stop,
            program.stopTimestamp
        );

        if (!startTimestamp || !stopTimestamp) {
            return;
        }

        const request = this.tuneRequests.begin();
        const preview = this.archivePreview;
        const fromPreview =
            preview &&
            sameXtreamLiveOwner(this.activeOwner(), request.owner) &&
            sameXtreamChannelCopy(preview.item, item);
        const queue = this.channelNavigation.queueFor(
            item,
            displayedChannels ??
                (fromPreview
                    ? preview.queue
                    : this.channelNavigation.displayedChannels()),
            displayedChannels || fromPreview ? 'replace' : 'on-channel-change'
        );
        const catchupUrl = await this.xtreamUrlService.resolveCatchupUrl(
            playlist.id,
            {
                allowedOutputFormats: playlist.allowedOutputFormats,
                serverUrl: playlist.serverUrl,
                username: playlist.username,
                password: playlist.password,
                userAgent: playlist.userAgent?.trim() || undefined,
            },
            item.xtream_id,
            startTimestamp,
            stopTimestamp,
            playlist.serverTimezone
        );
        if (!this.tuneRequests.isCurrent(request)) {
            return;
        }

        const playback: ResolvedPortalPlayback = {
            streamUrl: catchupUrl,
            title: this.getCatchupPlaybackTitle(item, program),
            thumbnail: item.poster_url ?? item.stream_icon ?? null,
            isLive: false,
        };
        const inline = this.usesEmbeddedPlayer();
        if (this.usesSelectionForRemote()) {
            if (displayedChannels) {
                this.selectGuideLiveItem(item);
                this.channelNavigation.capture(item, queue, 'replace');
            }
            this.activeLiveItemId.set(item.xtream_id);
            this.activeOwner.set(request.owner);
            this.activeGuideItem.set(item);
            this.panelCatchupProgram.set(program);
            this.panelPlayback.set(playback);
        }
        if (inline) return;

        this.externalGuide.start(playback, item, program, queue, {
            replaceWith: this.guide.isOpen()
                ? this.settingsStore.player?.()
                : undefined,
        });
    }

    private selectGuideLiveItem(item: XtreamLiveChannelItem): void {
        this.activeGuideItem.set(item);
        this.xtreamStore.setSelectedItem({ ...item });
        void this.xtreamStore.loadEpg((signal) =>
            this.readGuideSchedule(item, signal)
        );
    }

    private async readGuideSchedule(
        item: XtreamLiveChannelItem,
        signal: AbortSignal
    ) {
        const schedule = await this.guideSource.playbackSchedule(item, signal);
        return this.destroyRef.destroyed ? [] : schedule;
    }

    private toLiveEpgPanelSummary(
        program: EpgItem | EpgProgram | null | undefined
    ): LiveEpgPanelSummary | null {
        if (!program) {
            return null;
        }

        return {
            title: program.title,
            start: program.start,
            stop: this.getProgramStop(program),
        };
    }

    private getProgramStop(
        program: EpgItem | EpgProgram | null | undefined
    ): string | undefined {
        if (!program) {
            return undefined;
        }

        return (
            program.stop ??
            ('end' in program ? (program.end ?? undefined) : undefined)
        );
    }

    private get remoteControlBridge(): Window['electron'] | undefined {
        return this.runtime.supportsRemoteControl ? window.electron : undefined;
    }

    private getProgramTimestampMilliseconds(
        dateValue: string,
        unixTimestampValue?: number | string | null
    ): number | null {
        const unixTimestamp = getProgramTimestampSeconds(
            dateValue,
            unixTimestampValue
        );
        return unixTimestamp !== null ? unixTimestamp * 1000 : null;
    }

    private getCatchupPlaybackTitle(
        item: XtreamLiveChannelItem,
        program: EpgProgram
    ): string {
        const channelTitle = item.title ?? item.name ?? '';
        if (!program.title) {
            return channelTitle;
        }

        return channelTitle
            ? `${channelTitle} - ${program.title}`
            : program.title;
    }
}
