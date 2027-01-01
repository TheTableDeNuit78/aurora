import {
    activateXtreamArchiveAction,
    supportsXtreamArchive,
    xtreamArchiveDays,
    type XtreamReplayAhead,
    xtreamReplayStart,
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
import { OnTouchPipe } from '@iptvnator/pipes';
import {
    ChannelContextMenuComponent,
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
    phoneUpright,
    ResizableDirective,
} from '@iptvnator/ui/components';
import {
    GridListComponent,
    InfiniteScrollDirective,
    ChannelListHiddenStateComponent,
    createLiveCatalogShowcase,
    createLiveTilesView,
    injectLiveLanguage,
    LiveListSearchComponent,
    LivePageHeaderComponent,
    type LivePageHeaderChannel,
    LiveShowcaseToolbarComponent,
    PortalEmptyStateComponent,
} from '@iptvnator/portal/shared/ui';
import { registerWorkspaceBack } from '@iptvnator/portal/shared/data-access';
import {
    createLivePanelsController,
    PortalChannelSortMode,
    getPortalChannelSortModeLabelKey,
    getAdjacentChannelItem,
    isTypingInInput,
    LiveEpgPanelState,
    persistLiveEpgPanelState,
    persistPortalChannelSortMode,
    injectListSearchTerm,
    ReplayTries,
    restoreLiveEpgPanelState,
    restorePortalChannelSortMode,
} from '@iptvnator/portal/shared/util';
import {
    findCurrentEpgItem,
    indexLiveVersions,
    isHevcName,
    liveTwinKey,
    liveTwinKeyOf,
    liveTwinsOf,
    liveVersionsOf,
    liveWorkingVersion,
    XtreamUrlService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    EPG_GUIDE_SOURCE,
    EpgGuideComponent,
    EpgGuideKeptDirective,
    EpgGuideNowPlayingComponent,
    EpgArchiveCopyService,
    EpgListViewComponent,
    EpgProgramActivationEvent,
    type EpgProgramPress,
    EpgTimelineComponent,
    getTodayEpgDateKey,
} from '@iptvnator/ui/epg';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import {
    buildCatchupTimelineSegments,
    FULLSCREEN_CHANNEL_PANEL,
    type FullscreenChannelPanelContext,
    type FullscreenChannelPanelHost,
    LivePlayerPhoneChromeComponent,
    LivePlayerPhoneDirective,
    PLAYER_CHANNEL_RECALL,
    PLAYER_CHANNEL_ZAP,
    PLAYER_LIVE_VERSIONS,
    PLAYER_START_OVER,
    PLAYER_START_ROUND,
    type PlayerChannelZapDirection,
    type PlayerChannelZapHost,
    type PlayerChannelZapTarget,
    type PlayerLiveVersionsHost,
    playerPhoneMedia,
    WebPlayerViewComponent,
} from '@iptvnator/ui/playback';
import { LiveEpgPanelSummary } from '@iptvnator/ui/shared-portals';
import { onWallClock } from '@iptvnator/shared/epg';
import {
    channelNameWithoutFrames,
    EpgItem,
    EpgProgram,
    epgProviderClockMs,
    type KeptTabPage,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import {
    PortalChannelsListComponent,
    type XtreamChannelListItem,
} from '../portal-channels-list/portal-channels-list.component';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import {
    EpgPreferencesService,
    EpgSourceSettingsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { injectLiveChannelHiding } from './live-channel-hiding';
import { injectLiveChannelVersions } from './live-channel-versions';
import { LiveStreamAutoOpenStateService } from './live-stream-auto-open-state.service';
import {
    type LiveVersionChoice,
    LiveVersionMenuComponent,
} from './live-version-menu.component';
import {
    createPlaybackSessionKey,
    type PlaybackDiagnosticCode,
} from '@iptvnator/playback/util';
import { AccountFullCheckService } from '../account-full/account-full-check.service';
import { askPlaceAhead } from '../account-full/ask-place-ahead';
import { askListAhead } from './ask-list-ahead';
import { injectHeldAside, keepSelectionThroughAside } from './live-page-return';
import { XtreamStreamFailoverService } from './xtream-stream-failover.service';
import { LiveStartSlowNotice } from './live-start-slow-notice';
import { injectLiveSessionFailures } from './live-session-failures';
import {
    injectSeenQualityText,
    injectSeenQualityWatch,
} from './live-seen-quality';
import { injectXtreamRecentHistory } from '../xtream-recent-history';
import { injectXtreamGridFavorites } from '../xtream-grid-favorites';
import { createXtreamLiveCategoryNames } from '../xtream-catalog-category-names';
import { injectLiveTileEpg } from './live-tile-epg';

import {
    sameXtreamChannelCopy,
    XtreamLiveChannelNavigationService,
    type XtreamLiveChannelItem,
} from './xtream-live-channel-navigation.service';

import { XtreamEpgGuideSourceService } from './xtream-epg-guide-source.service';
import { XtreamLiveGuideService } from './xtream-live-guide.service';
import { sameXtreamLiveOwner, type XtreamLiveOwner } from './xtream-live-owner';
import { scheduleKey } from './xtream-guide-schedules';
import { retainXtreamPlayingSchedule } from './xtream-guide-now-playing';
import { XtreamTuneRequests } from './xtream-tune-requests.service';
import { XtreamLiveChannelRecall } from './xtream-live-channel-recall';
import { XtreamLiveStartOver } from './xtream-live-start-over';
import { toSharedEpgProgram } from '../portal-channels-list/epg-preview-program';
import { injectXtreamLiveFavoriteCount } from './xtream-guide-favorites';

const LIVE_CHANNEL_SORT_STORAGE_KEY = 'xtream-live-channel-sort-mode';
/** C236 a: the versions the bar under a failed channel offers, at most. */
const LIVE_VERSION_CHOICES = 6;
/** 3R-SONDE-ATTENTE-VISIBLE: no tile starts (one set: set again, no change). */
const NO_LIVE_STARTING: ReadonlySet<string> = new Set<string>();

/** See `startAsked`. */
interface LiveStartAsked {
    readonly category: number | null;
    readonly picked: boolean;
}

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
        // The versions of the channel, in the player's settings (idea 44).
        {
            provide: PLAYER_LIVE_VERSIONS,
            useExisting: forwardRef(() => LiveStreamLayoutComponent),
        },
        // C515 C: its start round over the player — the shared one keeps quiet.
        {
            provide: PLAYER_START_ROUND,
            useExisting: forwardRef(() => LiveStreamLayoutComponent),
        },
    ],
    imports: [
        EpgGuideComponent,
        EpgGuideKeptDirective,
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
        LivePlayerPhoneChromeComponent,
        LivePlayerPhoneDirective,
        LiveShowcaseToolbarComponent,
        LiveVersionMenuComponent,
        ChannelContextMenuComponent,
        PortalChannelsListComponent,
        ChannelListHiddenStateComponent,
        PortalEmptyStateComponent,
        ResizableDirective,
        OnTouchPipe,
        TranslatePipe,
        WebPlayerViewComponent,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LiveStreamLayoutComponent
    implements
        OnInit,
        OnDestroy,
        KeptTabPage,
        FullscreenChannelPanelHost,
        PlayerChannelZapHost,
        PlayerLiveVersionsHost
{
    private readonly destroyRef = inject(DestroyRef);
    private readonly hostElement = inject(ElementRef<HTMLElement>);
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    readonly guide = inject(XtreamLiveGuideService);
    private readonly guideSource = inject(XtreamEpgGuideSourceService);
    private readonly epgSources = inject(EpgSourceSettingsService);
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
    private readonly liveAutoOpenState = inject(LiveStreamAutoOpenStateService);

    readonly categories = this.xtreamStore.getCategoriesBySelectedType;
    readonly categoryItemCounts = this.xtreamStore.getCategoryItemCounts;
    readonly epgItems = this.xtreamStore.epgItems;
    readonly isSelectedTypeContentLoading = injectHeldAside(() =>
        this.xtreamStore.selectedTypeContentLoading()
    );
    readonly isLoadingEpg = this.xtreamStore.isLoadingEpg;
    readonly selectedCategoryId = this.xtreamStore.selectedCategoryId;
    readonly channelNavigation = inject(XtreamLiveChannelNavigationService);
    readonly liveChannelSortMode = this.channelNavigation.sortMode;

    private readonly fullscreenChannelPanelTemplate = viewChild<
        TemplateRef<FullscreenChannelPanelContext>
    >('fullscreenChannelPanel');
    /** 3R-TEL-LECTEUR-DIRECT-F5: the player's phone side, while one plays. */
    private readonly livePlayerPhone = viewChild(LivePlayerPhoneDirective);
    /** 3R-TEL-MINI-DIRECT-F5: the channel plays small, over the tiles. */
    readonly playerMini = computed(
        () => this.livePlayerPhone()?.mini() ?? false
    );
    private readonly playerPhoneMedia = playerPhoneMedia();
    /**
     * 3R-TEL-LECTEUR-DIRECT-F5: a channel plays on the whole phone screen
     * (the directive's own `active`, known before the player is drawn): the
     * tiles stay alive under it, so the mini finds them where they were left.
     */
    readonly phonePlayer = computed(
        () =>
            this.playerPhoneMedia() &&
            !!this.activeStreamUrl() &&
            !this.guide.isOpen()
    );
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
    get supportsProviderEpg(): boolean {
        return (
            this.epgPreferences.enabled() && this.runtime.supportsProviderEpg
        );
    }
    /**
     * The word typed over the list: read in the address, it held back for
     * 0.3 s a word erased or replaced (5-DIRECT-MOT-EFFACE-ATTEND-F3).
     */
    readonly workspaceSearchTerm = injectListSearchTerm(this.route);
    // A search from the live root no longer opens the list on the left: the
    // tiles are filtered where they are, as the old Direct did (C70 A). A
    // category keeps the page too, its tiles filtered (C63 A, Hugo 18 Nov
    // 2026 at 12:55): the list and the player only once a channel plays.
    // 3R-TEL-LECTEUR-DIRECT-F5: on a phone, the channel plays on the whole
    // screen over the tiles, and made small (`mini-lecteur.html`, « Direct »)
    // leaves them to the eye again: never the PC's list on the left.
    readonly showLiveChannelSidebar = computed(
        () => !!this.activeStreamUrl() && !this.phonePlayer()
    );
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
    private readonly tilesGrid = viewChild<GridListComponent>('tiles');
    /** Out of the document, kept for its way back (`routeAside`). */
    private aside = false;
    /** Counts the times this very page came back. */
    private readonly backs = signal(0);
    private readonly livePageLead = viewChild('livePageLead', {
        read: ElementRef<HTMLElement>,
    });
    /**
     * The programme on air at the page's clock: kept from the last read of
     * the guide, the one that has ended stayed named in the panel's header
     * (DEFAUT-PANNEAU-EMISSION-FINIE-F2).
     */
    private readonly programmeOnAir = computed(() =>
        findCurrentEpgItem(
            this.epgItems(),
            epgProviderClockMs(this.currentTimeMs(), this.epgOffsetMinutes())
        )
    );
    readonly liveEpgPanelSummary = computed(() =>
        this.toLiveEpgPanelSummary(
            this.activeCatchupProgram() ?? this.programmeOnAir()
        )
    );
    readonly liveEpgPanelSummaryLabelKey = computed(() =>
        this.activeCatchupProgram()
            ? 'EPG.ARCHIVE_PLAYBACK'
            : 'EPG.CURRENT_PROGRAM'
    );
    readonly showReturnToLive = computed(
        () => this.activeCatchupProgram() !== null
    );
    readonly liveChannelSortLabelKey = computed(() =>
        getPortalChannelSortModeLabelKey(this.liveChannelSortMode())
    );
    readonly liveRootItems = injectHeldAside(
        () =>
            this.xtreamStore.getPaginatedContent() as unknown as Record<
                string,
                unknown
            >[]
    );
    /** The star, top right of each tile (C68 A). */
    readonly liveRootFavorites = injectXtreamGridFavorites(() => 'live');
    /** One line per channel: its version, its star, its guide (idea 44). */
    readonly channelVersions = injectLiveChannelVersions(
        this.liveRootFavorites,
        () => this.liveRootItems()
    );
    /** « Masquer cette chaîne », on a tile's right click (C704 A). */
    protected readonly channelHiding = injectLiveChannelHiding();
    /**
     * What the next `playLive` opens on the left, null to leave that list as
     * it is: the category of its line for a version just picked in a menu
     * (`picked`), its own for a channel handed over by another screen,
     * whatever word is still typed.
     */
    private startAsked: LiveStartAsked | null = null;
    /** The programme on air under each tile on screen (C88 A). */
    readonly liveTileEpg = injectLiveTileEpg();
    /** The tiles, or one row per channel (`direct.md` § 6 point 5). */
    readonly liveView = createLiveTilesView();
    /** What the player saw of the channels he started here (C179, C236 a). */
    private readonly liveStarts = injectLiveSessionFailures();
    /** Idea 50: what each channel watched here really sent, on its tile. */
    readonly seenQualityText = injectSeenQualityText();
    /**
     * C179 (Hugo, 29 Nov 2026 at 02:27: « s'il y a déjà une personne dessus,
     * mettre du coup le message. Pour dire qu'il y a quelqu'un sur le
     * compte »): the channel shown was refused while somebody else is on the
     * account — the player names it instead of « Impossible de charger le
     * flux ».
     */
    readonly accountInUse = computed(() => {
        const refused = this.liveStarts.accountInUse();
        return refused !== null && refused === this.activePlayback()?.streamUrl;
    });
    /** The language a channel's country is written in, where it tells (D798). */
    readonly liveLanguage = injectLiveLanguage();
    readonly liveRootItemCount = computed(
        () => this.xtreamStore.selectItemsFromSelectedCategory().length
    );
    /** Aside, the grid asks no more of the films listed meanwhile. */
    readonly liveRootHasMore = computed(
        () =>
            this.xtreamStore.selectedContentType() === 'live' &&
            this.xtreamStore.hasMoreContent()
    );
    /**
     * What the old Direct header counts (T12 D2): the whole account, whatever
     * the category or the search (LivePage.tsx:59-68; C63 A).
     */
    readonly liveRootChannels = computed(
        () =>
            this.xtreamStore.liveRootContent() as readonly LivePageHeaderChannel[]
    );
    readonly liveHeaderChannels = computed(() =>
        this.channelVersions.guided(this.liveRootChannels())
    );
    /** Each channel's category, for the tiles' « 4K » (27 Nov 2026). */
    readonly liveCategoryNames = createXtreamLiveCategoryNames(
        this.xtreamStore
    );
    private readonly liveTilesCategory = injectHeldAside(() =>
        this.selectedCategoryId()
    );
    /** The grid starts over with each category (C63 A), as Films' does. */
    readonly liveRootResetKey = computed(
        () => `live-root:${this.liveTilesCategory() ?? ''}`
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
    /** The header's « · 12 dans tes favoris », read again on each change. */
    readonly liveFavoriteCount = injectXtreamLiveFavoriteCount(() =>
        this.livePlaylistId()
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

    private readonly tuneRequests = inject(XtreamTuneRequests);
    private readonly channelRecall = inject(XtreamLiveChannelRecall);
    private readonly startOver = inject(XtreamLiveStartOver);
    /** What the buttons of a past programme tell as they go down. */
    private readonly replayAhead: XtreamReplayAhead;
    private readonly accountFull = inject(AccountFullCheckService);
    private readonly streamFailover = inject(XtreamStreamFailoverService);
    private readonly inlinePlayer =
        viewChild<WebPlayerViewComponent>('inlinePlayer');
    /** Its element, wherever the phone's mini parks it (3R-LIVE-RECLIC). */
    private readonly inlinePlayerElement = viewChild('inlinePlayer', {
        read: ElementRef<HTMLElement>,
    });
    private readonly activeOwner = signal<XtreamLiveOwner | undefined>(
        undefined
    );
    private readonly panelPlayback = signal<ResolvedPortalPlayback | null>(
        null
    );
    readonly activePlayback = computed(() => {
        const owner = this.activeOwner();
        const current = this.tuneRequests.owner();
        return owner === current || sameXtreamLiveOwner(owner, current)
            ? this.panelPlayback()
            : null;
    });
    /** Idea 50: reads it on the picture of the channel playing. */
    private readonly seenQualityWatch = injectSeenQualityWatch(
        this.inlinePlayerElement,
        this.activePlayback
    );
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
        /**
         * DEFAUT-CHAINE-MUETTE-SANS-RELEVE: those that sent nothing until the
         * player gave up. Known dead only once another version's picture
         * came: all of them silent is a provider down, not dead channels.
         */
        readonly silent: XtreamLiveChannelItem[];
    } | null = null;
    /** 3R-WARN-DES-ECHEC: the last playback whose picture came. */
    private livePictureFor: ResolvedPortalPlayback | null = null;
    /** DEFAUT-REVOIR-DEUX-FLUX-UNE-PLACE-F1: the programme replayed. */
    private readonly replayTries = new ReplayTries({
        playing: () => this.activePlayback()?.streamUrl,
        player: () => this.inlinePlayerElement()?.nativeElement,
        waits: () => this.nothingStartsAlone(),
        play: (streamUrl) =>
            this.panelPlayback.update((now) => now && { ...now, streamUrl }),
    });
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
    private readonly guideChannel = computed(() =>
        this.activePlayback() ? this.activeGuideItem() : null
    );
    private readonly guideArchiveProgram = computed(() =>
        this.activeCatchupProgram()
    );
    readonly guideNowPlayingChannel = computed(
        () => this.activePlayback()?.title ?? ''
    );
    private readonly playingSchedule = retainXtreamPlayingSchedule(() => {
        const playing = this.guideChannel();
        const refreshed = this.guideSource.playingItem();
        const matches =
            playing && refreshed && sameXtreamChannelCopy(playing, refreshed);
        const copy = matches ? refreshed : playing;
        const selected = this.selectedLiveItem();
        return {
            owner: this.tuneRequests.owner(),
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
     * The column leaves it folded alone or with every panel hidden (the bar's
     * button, Ctrl+B); not on a phone, where the categories are a page.
     */
    readonly liveShowcase = createLiveCatalogShowcase({
        shown: computed(
            () =>
                this.liveTilesShown() &&
                !this.livePanels.isCategoriesRailFolded() &&
                (this.phone() || !this.isSidebarCollapsed())
        ),
        lead: this.livePageLead,
    });

    constructor() {
        // The first channel's place, asked before its click — one clicked on
        // the Accueil too, as Direct opens for it; nothing while one plays.
        askPlaceAhead({
            playlist: this.xtreamStore.currentPlaylist,
            startable: signal(true),
            channels: true,
        });
        // The next channel's list, as the button goes down on it; and a past
        // programme's stream, from its own buttons.
        this.replayAhead = askListAhead({
            playback: this.activePlayback,
            channel: this.activeLiveItemId,
            failed: (id) => this.liveStarts.failed(id),
        });
        // S2-3a (Hugo, 28 Nov 2026 at 20:32: « quand je suis dans le
        // direct, je clique sur un direct et que je fais bouton de souris,
        // bah, ça me remet dans le direct et non pas dans Serie ou autre »):
        // while a channel plays in Direct's own player, the mouse's Back
        // button and Alt+← take one step inside Direct — the open guide
        // first, then the channel, back to Direct's grid — before history
        // leaves for the screen before. No pill under the bar.
        registerWorkspaceBack({
            // The phone's mini: the tiles are back, a step leaves Direct as
            // the mini goes on (the route reuse keeps the page aside).
            available: () => !!this.activeStreamUrl() && !this.playerMini(),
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
                this.activePlayback()?.isLive &&
                !this.activeCatchupProgram()
                    ? this.guideChannel()
                    : null,
            programOnAir: () => this.guideNowPlayingProgram(),
            archiveProgram: () => this.activeCatchupProgram(),
            nowMs: () => this.currentTimeMs(),
            offsetMinutes: () => this.epgOffsetMinutes(),
            play: (program, channel) => void this.playCatchup(program, channel),
            ahead: this.replayAhead,
            backToLive: () => this.returnToLivePlayback(),
            alone: () => this.phonePlayer(),
        });
        // Back from Films by the mini: the store's selection is Direct's
        // again, before the tiles look whether they start over.
        keepSelectionThroughAside({
            host: this.hostElement.nativeElement,
            playing: this.guideChannel,
            tiles: this.liveRootItems,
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
        // The tab opens on its first channels, kept or made anew.
        effect(() => {
            if (this.backs() === 0) return;
            untracked(() => {
                // Not sooner: the store was still on the section left.
                this.liveTileEpg.setAside(false);
                this.tilesGrid()?.openAtTop();
            });
        });
        this.guide.bind(computed(() => !!this.activeStreamUrl()));
        this.tuneRequests.bindGuide(this.guideSource, {
            playingLiveChannel: () =>
                this.guideArchiveProgram() ? null : this.guideChannel(),
            selectInlineCopy: (item) => {
                this.selectGuideLiveItem(item);
                this.channelNavigation.replacePlayingCopy(item);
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
            replayAhead: this.replayAhead,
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
            const current = this.tuneRequests.owner();
            if (owner && !sameXtreamLiveOwner(owner, current)) {
                this.tuneRequests.invalidate();
                // 3R-DIRECT-ROND-COMPTE-CHANGE: the start's spinner, its wait
                // for a place and its word (3R-DIRECT-ATTENTE-MOT) go with
                // the player: no picture will ever end them.
                this.dropLiveStarting();
                this.activeOwner.set(undefined);
                this.panelPlayback.set(null);
                this.activeLiveItemId.set(null);
                this.activeGuideItem.set(null);
                this.panelCatchupProgram.set(null);
            }
        });
        effect((onCleanup) => {
            onCleanup(
                onWallClock(30_000, () => this.currentTimeMs.set(Date.now()))
            );
        });
        // 3R-LIVE-RECLIC-RECHARGE-GUIDE-F2: the guide of the channel playing
        // follows its sources — an XMLTV added or removed in the settings
        // while the channel plays on in the mini. Before, only a click on
        // its tile, which also started the stream again, brought it back.
        this.epgSources.changed$
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => this.reloadPlayingGuide());
        // That save comes before the import: a guide still empty is read once
        // more when a source's programmes are in, and the uploaded guide when
        // it goes first (3R-GUIDE-SOURCE-AJOUTEE-CHAINE-QUI-JOUE-F4).
        this.epgSources.imported$
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(() => {
                if (
                    this.epgItems().length === 0 ||
                    this.settingsStore.preferUploadedEpgOverXtream?.()
                )
                    this.reloadPlayingGuide();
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
            .subscribe(() => {
                // Kept aside, what the entry asks for is another page's.
                if (!this.aside)
                    this.liveAutoOpenState.captureFromHistoryState();
            });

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

            this.startAsked = {
                category: this.channelNavigation.categoryOf(item),
                picked: false,
            };
            this.playLive(
                item,
                undefined,
                this.channelNavigation.channelsForAutoOpen(item)
            );
            // Ensure selectedItem is set so EPG loading reflects the
            // channel (constructStreamUrl also does this
            // internally, but an explicit call makes the intent clear and
            // keeps the auto-open path testable in isolation).
            this.xtreamStore.setSelectedItem(
                item as unknown as Record<string, unknown>
            );
            // Idea 57: found on « À la télé », still to come.
            const programme = this.liveAutoOpenState.pendingProgramme();
            if (programme) {
                const request = this.tuneRequests.current();
                this.guide.openAt(
                    {
                        channelId: String(item.xtream_id),
                        channelName: programme.channel,
                        program: programme,
                    },
                    () =>
                        this.activeLiveItemId() === item.xtream_id &&
                        this.tuneRequests.isCurrent(request)
                );
            }
            this.liveAutoOpenState.clearPendingItem();
            this.liveAutoOpenState.clearHistoryState();
        });
        // The remote control left Aurora (3R-TELECOMMANDE-SUPPRIMER-F5): the
        // live view neither listens to it nor tells it what plays.
    }

    ngOnInit() {
        const sortMode = restorePortalChannelSortMode(
            LIVE_CHANNEL_SORT_STORAGE_KEY
        );
        this.liveChannelSortMode.set(sortMode);
        // The grid follows the list's sort (C64 A), from its first frame.
        this.xtreamStore.setLiveSortMode(sortMode);
    }

    /**
     * 3R-SONDE-ATTENTE-VISIBLE: the channel whose start waits on « Compte
     * plein », as the grid reads ids (`String(xtream_id)`):
     * its tile shows a spinner on its logo. Never kept on disk.
     * 3R-CASE-ROND-SONDE: in Direct's own player it stays past « go » until
     * the first picture (or a failure, the stop, another click), and the
     * row of the list beside the player shows it too.
     */
    protected readonly liveStartingIds =
        signal<ReadonlySet<string>>(NO_LIVE_STARTING);
    /**
     * 3R-ROND-LECTEUR: that start's round in the middle of the player (the
     * guide over the player hides it). `PLAYER_START_ROUND` (C515 C): the
     * player's own waiting round keeps quiet meanwhile — never two rounds.
     */
    readonly showsStartRound = computed(
        () => this.liveStartingIds().size > 0 && !this.guide.isOpen()
    );
    /** The request whose start the mark shows (a newer click takes it). */
    private liveStartingFor: unknown = null;
    /**
     * 3R-ROND-ATTENTE-MOT-QUITTE: aborted as that start is dropped (the stop,
     * Direct left, another click), so « Compte plein » opens nothing for it.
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
    protected stopInlinePlayback(): void {
        this.tuneRequests.invalidate();
        this.dropLiveStarting();
        this.liveTwinTries = null;
        this.liveStandIn.set(null);
        this.panelPlayback.set(null);
        this.activeLiveItemId.set(null);
        this.panelCatchupProgram.set(null);
    }

    playLive(
        item: XtreamLiveChannelItem,
        // C514 A: one click starts a channel (no hidden double-click).
        startPlayback = true,
        displayedChannels?: readonly XtreamLiveChannelItem[],
        remote = false,
        onConfirmed?: () => void,
        keepStarting = false
    ): void {
        const asked = this.startAsked;
        this.startAsked = null;
        const request = this.tuneRequests.begin();
        const playlist = this.xtreamStore.currentPlaylist();
        const account = playlist && { ...playlist, _id: playlist.id };
        if (startPlayback && account && !this.accountFull.holds(account)) {
            // « Compte plein »: the first start on this account asks the
            // provider first; a zap while this app reads from it never waits.
            // A newer click while it answers wins (the replay's pattern).
            // Meanwhile the clicked tile shows it starts (3R-SONDE-ATTENTE-
            // VISIBLE): nothing else moves, so he would click again.
            this.liveStartDropped?.abort();
            const dropped = new AbortController();
            this.liveStartDropped = dropped;
            this.liveStartingFor = request;
            this.liveStartingIds.set(new Set([String(item.xtream_id)]));
            // Its word waits while the « Compte plein » sheet may be up.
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
                    this.applyLivePlayback(
                        item,
                        startPlayback,
                        displayedChannels,
                        remote,
                        asked,
                        onConfirmed
                    );
                    this.slowStart.placeGiven();
                    // 3R-CASE-ROND-SONDE (Hugo, 5 Dec 2026 at 02:48: « oui »):
                    // « go » is not the picture: the provider answers later.
                    // In Direct's own player the mark stays until its first picture
                    // (`onInlinePlaybackStarted`), a failure or the stop;
                    // with no stream to play, nothing would ever drop it.
                    if (!this.activePlayback()?.streamUrl)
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
        this.applyLivePlayback(
            item,
            startPlayback,
            displayedChannels,
            remote,
            asked,
            onConfirmed
        );
    }

    private applyLivePlayback(
        item: XtreamLiveChannelItem,
        startPlayback: boolean,
        displayedChannels: readonly XtreamLiveChannelItem[] | undefined,
        remote: boolean,
        asked: LiveStartAsked | null,
        onConfirmed?: () => void
    ): void {
        const streamUrl = this.guide.isOpen()
            ? this.xtreamStore.constructStreamUrl(item, (signal) =>
                  this.readGuideSchedule(item, signal)
              )
            : this.xtreamStore.constructStreamUrl(item);
        const scope =
            displayedChannels ?? this.channelNavigation.displayedChannels();
        const queuePolicy = remote
            ? displayedChannels
                ? 'replace'
                : 'preserve'
            : 'on-channel-change';
        this.channelNavigation.capture(item, scope, queuePolicy);
        const playlist = this.xtreamStore.currentPlaylist();
        // C236 a (Hugo, 30 Nov 2026 at 18:12): a channel that just failed and
        // whose version in its own country plays starts that version, silently,
        // under its own tile, title and guide — as a twin takes over (idea 3).
        // Never in place of the version he just picked himself (idea 44).
        const standIn =
            streamUrl && !asked?.picked
                ? this.workingLiveVersionOf(item)
                : null;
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
        this.liveTwinTries = null;
        if (standIn) this.liveTriesOf(item).tried.add(standIn.xtream_id);
        this.liveStandIn.set(standIn);
        this.panelCatchupProgram.set(null);
        // The PC's list on the left shows the channel's category; a phone
        // has none, and its mini finds the tiles where they were left
        // (3R-TEL-MINI-DIRECT-F5: « Tout » stays « Tout »).
        if (!remote && !this.guide.isOpen() && !this.playerPhoneMedia()) {
            this.selectLiveItemCategory(item, asked?.category);
        }
        this.activeLiveItemId.set(item.xtream_id);
        this.activeGuideItem.set(item);
        this.activeOwner.set(this.tuneRequests.owner());
        this.panelPlayback.set(playback);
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
                this.playbackSessionKey()
            );
        }
        this.confirmInlinePlayback(onConfirmed);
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
        this.replayTries.pictured(playback.streamUrl);
        // Its picture came: it works here (C236 a) — a catch-up programme
        // says nothing of the channel itself.
        const item = this.playingLiveRow();
        const account = this.xtreamStore.currentPlaylist();
        if (!item || !account || this.panelCatchupProgram()) return;
        this.liveStarts.playing(account, item);
        this.seenQualityWatch.started({
            accountId: account.id,
            channelId: item.xtream_id,
            playback,
        });
        // The versions that died, or said nothing, before this one: the next
        // click on the channel starts the one that plays at once, without
        // losing on them the seconds they just took (3R-JUMELLES-MORTES-WARN).
        const tries = this.liveTwinTries;
        if (tries?.item !== this.activeGuideItem()) return;
        for (const row of [...tries.dead.splice(0), ...tries.silent.splice(0)])
            this.liveStarts.failedWithoutPicture(account, row);
    }

    /**
     * The row whose stream plays: the channel's, or the twin's or version's
     * under its tile (C236 a) — what is read goes to the stream it was read
     * on, never to the channel clicked.
     */
    private playingLiveRow(): XtreamLiveChannelItem | null {
        const item = this.activeGuideItem();
        return item ? (this.liveStandIn() ?? item) : null;
    }

    /**
     * C236 a (Hugo, 30 Nov 2026 at 18:12): the stream playing just failed
     * here — no version in the channel's own country is known to play —, so the
     * bar under the player offers its other versions: its own country's first,
     * then the other countries' (those on its guide first), the ones known
     * to play first in each, never one that failed. Another country may be another
     * channel (« LUX - RTL », « DE - RTL »): offered, never played in its
     * place — but France's on the guide of a French-speaking country's
     * channel are that channel (C330 b): offered after its own country's.
     * Each under its own name. None while the player says there is no
     * connection: no version would play either (Hugo, 20 Dec 2026 at 16:19).
     */
    readonly liveVersionChoices = computed(() => {
        const item = this.activeGuideItem();
        const playback = this.activePlayback();
        if (!item || !playback || this.panelCatchupProgram()) return [];
        const played = this.liveStandIn() ?? item;
        if (
            !this.liveStarts.failed(played.xtream_id) ||
            this.liveStarts.noConnection(playback.streamUrl)
        )
            return [];
        const { sameCountry, frenchOnGuide, otherCountries } = liveVersionsOf(
            item,
            this.liveVersions()
        );
        const works = this.liveVersionWorks();
        const offered = (rows: readonly XtreamLiveChannelItem[]) => {
            const open = rows.filter(
                (row) =>
                    row.xtream_id !== played.xtream_id &&
                    !this.liveStarts.failed(row.xtream_id)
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

    /**
     * Another version, from a line's menu: kept for its channel, played. The
     * one already playing goes on, as under a click on its tile
     * (`onLiveTileClick`): the provider is not asked again. A copy of one
     * very same name that took over is that version too; one of another name
     * starts as itself: its line then says it. `queue`: picked in the
     * player, what ⏮ ⏭ go on with; the list open meanwhile stays. `listed`:
     * the list it was picked in, over the picture, as he saw it: the line of
     * the channel playing says its old version until this one starts, and ⏭
     * went back to that one (DEFAUT-SUIVANTE-APRES-VERSION-PLEIN-ECRAN, 25
     * Dec 2026).
     */
    chooseLiveVersion(
        choice: LiveVersionChoice,
        queue?: readonly XtreamLiveChannelItem[],
        listed?: readonly XtreamLiveChannelItem[]
    ): void {
        const row = choice.row as XtreamLiveChannelItem;
        const line = choice.line as XtreamLiveChannelItem;
        // Read before this choice is kept: the line may show another one's.
        const category = this.channelNavigation.categoryToOpen(line, row);
        const zapped =
            queue ??
            (listed &&
                this.channelNavigation.queueWithVersion(line, row, listed));
        this.channelVersions.choose(row);
        const playing = this.playingLiveCopy();
        const standIn = this.liveStandIn();
        const plays = standIn
            ? [playing, row].every(
                  (own) => own && liveTwinKeyOf(own) === liveTwinKeyOf(standIn)
              )
            : playing?.xtream_id === row.xtream_id;
        if (
            plays &&
            (this.retryInlinePlayback() || !this.inlinePlayerPaused())
        ) {
            this.tuneRequests.invalidate();
            return;
        }
        this.startAsked = { category, picked: true };
        this.playLive(row, true, zapped, !!queue);
    }

    /** The player's « Version »; none under a programme replayed. */
    readonly playerVersions = computed(() => {
        const item = this.activeGuideItem();
        return item && this.activePlayback() && !this.panelCatchupProgram()
            ? this.channelVersions.playerVersions(
                  item,
                  this.liveStandIn() ?? item
              )
            : [];
    });

    playVersion(id: number): void {
        const line = this.activeGuideItem();
        const playing = this.playingLiveRow();
        if (!line || !playing) return;
        const choice = this.channelVersions.choiceOf(line, playing, id);
        if (!choice) return;
        const row = choice.row as XtreamLiveChannelItem;
        this.chooseLiveVersion(
            choice,
            this.channelNavigation.queueWithVersion(line, row)
        );
    }

    /**
     * A version from the bar: it plays as itself, under its own tile, and
     * ⏮ ⏭ go on from the place of the channel that failed.
     */
    playLiveVersion(row: XtreamLiveChannelItem): void {
        const line = this.activeGuideItem();
        this.playLive(
            row,
            true,
            line
                ? this.channelNavigation.queueWithVersion(line, row)
                : undefined
        );
    }

    /**
     * Which rows play, as far as the app knows: their picture came in this
     * player these 30 min.
     */
    private liveVersionWorks(): (row: XtreamLiveChannelItem) => boolean {
        return (row) => this.liveStarts.works(row.xtream_id);
    }

    /** C236 a: for a channel that failed, its own country's version that plays. */
    private workingLiveVersionOf(
        item: XtreamLiveChannelItem
    ): XtreamLiveChannelItem | null {
        if (!this.liveStarts.failed(item.xtream_id)) return null;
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
     * guide and title. Each twin once, the ones known to fail left out.
     */
    onInlinePlaybackFailed(code: PlaybackDiagnosticCode): void {
        const playback = this.activePlayback();
        // A programme replayed: the next form of its address took its place.
        if (playback && this.replayTries.failed(playback.streamUrl, code))
            return;
        const item = this.activeGuideItem();
        const account = this.xtreamStore.currentPlaylist();
        if (
            code === 'drm-or-encryption' ||
            !playback?.streamUrl ||
            !item ||
            !account ||
            this.nothingTakesOver()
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
        const noPicture = this.livePictureFor !== playback;
        // 3R-WARN-DES-ECHEC: its server answered, and no picture came — a
        // dead stream, read now, while the failure's answer is fresh.
        const answered =
            noPicture && this.liveStarts.answeredNow(playback.streamUrl);
        // DEFAUT-CHAINE-MUETTE-SANS-RELEVE: nothing came until the player
        // gave up, read now too.
        const silent =
            noPicture && this.liveStarts.silentNow(playback.streamUrl);
        // 3R-JUMELLES-MORTES-WARN (the 5th window, 5 Dec 2026): the versions
        // tried before that died so, each read at its own failure (C236 a),
        // are known dead too once nothing follows: with both versions of a
        // channel dead, each click lost 22 s again.
        const tries =
            this.liveTwinTries?.item === item ? this.liveTwinTries : null;
        const dead = twin
            ? []
            : [...(tries?.dead ?? []), ...(answered ? [played] : [])];
        // Refused at its first request: the account says whose refusal it is
        // (C179). Not while a twin is left: the channel itself may still play.
        if (!twin) this.liveStarts.stopped(account, played, playback.streamUrl);
        void this.streamFailover.moveOn(account, playback.streamUrl).then(
            (moved) => {
                // Known dead at once, unless another address takes over: then
                // what was read on the old one no longer holds.
                if (moved) {
                    tries?.dead.splice(0);
                    tries?.silent.splice(0);
                } else
                    for (const row of dead)
                        this.liveStarts.failedWithoutPicture(account, row);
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
                    // 3R-JUMELLES-MORTES-WARN: known dead later, once
                    // the last try failed or another version played.
                    const kept = this.liveTriesOf(item);
                    if (answered) kept.dead.push(played);
                    else if (silent) kept.silent.push(played);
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

    /** The tries of this start of the channel, begun at its first one. */
    private liveTriesOf(item: XtreamLiveChannelItem) {
        if (this.liveTwinTries?.item !== item)
            this.liveTwinTries = {
                item,
                tried: new Set(),
                dead: [],
                silent: [],
            };
        return this.liveTwinTries;
    }

    /**
     * No other version starts by itself: under a programme replayed, nor
     * with the PC locked or asleep, its window hidden — it would speak on
     * its own (3R-DIRECT-EN-PAUSE-REPART-SEUL-F8) —, nor once somebody else
     * has the account's place: opened without a question, it would cut them
     * (DEFAUT-VERSION-PART-COMPTE-PLEIN). The player waits for that place.
     */
    private nothingTakesOver(): boolean {
        return !!this.panelCatchupProgram() || this.nothingStartsAlone();
    }

    private nothingStartsAlone(): boolean {
        const player = this.inlinePlayer();
        return !!player?.pausedByAurora() || !!player?.accountFull();
    }

    /**
     * DEFAUT-CHAINE-MUETTE-SANS-RELEVE: whether another version would take
     * over from the stream playing. Asked by the player while nothing comes:
     * it waits less for a channel that has one. Always the same function.
     */
    readonly anotherVersion = (): boolean => {
        const item = this.activePlayback() && this.activeGuideItem();
        return !!item && !this.nothingTakesOver() && !!this.nextLiveTwin(item);
    };

    /**
     * The channel's next twin to try: not tried yet, not known to fail — its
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
            !this.liveStarts.failed(row.xtream_id) &&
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
        this.liveTriesOf(item).tried.add(twin.xtream_id);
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
     * No stream is opened here (one connection: a probe would open a second).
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

    /** The button goes down on a card of the ribbon that its click replays. */
    onProgramPressed({ event, program }: EpgProgramPress): void {
        const item = this.selectedLiveItem();
        if (item?.xtream_id) this.replayAhead(event, program, item);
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
        this.onLiveTileClick(
            item as XtreamLiveChannelItem,
            this.liveRootItems() as unknown as XtreamLiveChannelItem[]
        );
    }

    /**
     * 3R-LIVE-RECLIC-RECHARGE-GUIDE-F2 (la 2, 14 Dec 2026; chosen at night,
     * B): a tile's click on the very copy Direct's player plays live does
     * what the guide's click on it does (`XtreamTuneRequests.bindGuide`):
     * nothing starts again — a start still waiting is dropped, a failed
     * player tries again (`retryFailedPlayback`). Before, as in IPTVnator,
     * the stream reopened at the provider, the guide emptied (its skeleton,
     * then back on « now ») and the history noted one more pass; that click
     * was also the only way to see a guide source added or removed in the
     * settings: the guide now follows them by itself (`reloadPlayingGuide`).
     * The list on the left still follows the channel's category, as before.
     * Paused, it starts again, back to live, as before (the night's choice
     * keeps that gesture; a live stream that ended is tried again, its
     * recovery's `canRetry`). Another channel, another copy
     * of it (another category), a selection elsewhere, a catch-up programme
     * playing, nothing playing: `playLive`, as before.
     */
    onLiveTileClick(
        item: XtreamLiveChannelItem,
        displayedChannels?: readonly XtreamLiveChannelItem[]
    ): void {
        const playing = this.playingLiveCopy();
        if (
            !playing ||
            this.activeLiveItemId() !== item.xtream_id ||
            !sameXtreamChannelCopy(playing, item)
        ) {
            this.playLive(item, true, displayedChannels);
            return;
        }
        // A failed or ended player first (its video stands paused too), as
        // the remote's zap onto it does.
        if (!this.retryInlinePlayback() && this.inlinePlayerPaused()) {
            this.playLive(item, true, displayedChannels);
            return;
        }
        this.tuneRequests.invalidate();
        if (!this.guide.isOpen() && !this.playerPhoneMedia()) {
            this.selectLiveItemCategory(item);
        }
    }

    /**
     * Direct's own player stands paused: none of its videos plays (a relay's
     * second one neither).
     */
    private inlinePlayerPaused(): boolean {
        const host: HTMLElement | undefined =
            this.inlinePlayerElement()?.nativeElement;
        const videos = host ? Array.from(host.querySelectorAll('video')) : [];
        return videos.length > 0 && videos.every((video) => video.paused);
    }

    /**
     * The copy Direct's player plays live, when the store's selection is
     * that copy too (the guide shown is its own); null on a catch-up
     * programme or with nothing playing.
     */
    private playingLiveCopy(): XtreamLiveChannelItem | null {
        const playing = this.activeCatchupProgram()
            ? null
            : this.guideChannel();
        const selected = this.selectedLiveItem();
        return playing && selected && sameXtreamChannelCopy(playing, selected)
            ? playing
            : null;
    }

    /** Its guide read again, the stream left alone (3R-LIVE-RECLIC). */
    private reloadPlayingGuide(): void {
        const playing = this.playingLiveCopy();
        if (!playing) return;
        void this.xtreamStore.loadEpg(
            this.guide.isOpen()
                ? (signal) => this.readGuideSchedule(playing, signal)
                : undefined
        );
    }

    onLiveEpgPanelCollapsedChange(collapsed: boolean): void {
        const state: LiveEpgPanelState = collapsed ? 'collapsed' : 'expanded';
        this.liveEpgPanelState.set(state);
        persistLiveEpgPanelState(state);
    }

    @HostListener('document:keydown', ['$event'])
    handleSidebarShortcut(event: KeyboardEvent): void {
        if (this.aside) return;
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
            if (!event.repeat) this.livePanels.toggleSidebar();
        }
    }

    onLiveEpgSelectedDateChange(selectedDate: string): void {
        this.selectedLiveEpgDate.set(selectedDate);
    }

    returnToLivePlayback(): void {
        const item =
            (this.activeCatchupProgram() && this.activeGuideItem()) ??
            this.selectedLiveItem();
        if (item?.xtream_id) this.playLive(item, true);
    }

    ngOnDestroy(): void {
        this.dropStarts();
    }

    private dropStarts(): void {
        this.replayTries.stop();
        this.tuneRequests.invalidate();
        this.dropLiveStarting();
    }

    /**
     * 5-TEL-ONGLETS-LENTS-F5: on a phone, the router keeps this page as it is
     * left for another tab (`KeptTabPages`), never one where a channel plays,
     * starts or is waited for: that one goes, or is the small player's.
     */
    mayStayAside(): boolean {
        return (
            !this.activeStreamUrl() &&
            this.liveStartingIds().size === 0 &&
            !this.guide.isOpen() &&
            !this.pendingAutoOpenLiveItemId()
        );
    }

    routeAside(): void {
        this.dropStarts();
        this.aside = true;
        this.liveTileEpg.setAside(true);
        this.liveShowcase.leaveFrame();
    }

    /** Shown again as it was; what a page made anew asks, it asks again. */
    routeBack(): void {
        this.aside = false;
        this.liveShowcase.takeFrame();
        const account = this.xtreamStore.currentPlaylist();
        if (account) this.accountFull.askChannelAhead(account);
        this.backs.update((count) => count + 1);
    }

    /**
     * C151 (Hugo, 27 Nov 2026 at 02:12: « passer à la prochaine chaîne »;
     * 02:21: « Quand j'appuie sur le bouton, oui, il doit aller à la chaîne
     * d'avant »): the keyboard's « suivant » tunes the next channel of the
     * list, « précédent » the one before, round at its ends. False on a
     * replay (the keys
     * keep their 15 s there, as in films and series), with fewer than two
     * channels, or none playing in the list: the key then does what it did.
     * `quick`: ⌫ goes back to the channel he watched, not to one walked past.
     */
    zapChannel(direction: PlayerChannelZapDirection, quick = false): boolean {
        if (!this.canZap()) return false;
        this.channelRecall.zapping(quick);
        return this.handleRemoteChannelChange(
            direction === 'next' ? 'down' : 'up'
        );
    }

    /** `zapChannel` has a channel to tune (idea 2). */
    canZap(): boolean {
        if (this.activePlayback()?.isLive === false) return false;
        return (
            this.channelNavigation.remoteChannels().length > 1 &&
            !!this.channelBeside('down')
        );
    }

    /** The channel `zapChannel` would tune, and what is on there (4.25). */
    zapTarget(
        direction: PlayerChannelZapDirection
    ): PlayerChannelZapTarget | null {
        const item = this.canZap()
            ? this.channelBeside(direction === 'next' ? 'down' : 'up')
            : null;
        return item
            ? {
                  name: channelNameWithoutFrames(item.title ?? item.name ?? ''),
                  programme: this.liveTileEpg.onAir({ ...item }),
              }
            : null;
    }

    private channelBeside(
        direction: 'up' | 'down'
    ): XtreamLiveChannelItem | null {
        return getAdjacentChannelItem(
            this.channelNavigation.remoteChannels(),
            this.selectedLiveItem()?.xtream_id,
            direction,
            (item) => item.xtream_id
        );
    }

    /** True when a channel was tuned (or the one playing tried again). */
    private handleRemoteChannelChange(direction: 'up' | 'down'): boolean {
        const activeItem = this.selectedLiveItem();
        if (!activeItem?.xtream_id) {
            return false;
        }

        const nextItem = this.channelBeside(direction);

        if (!nextItem) return false;
        if (
            nextItem.xtream_id === activeItem.xtream_id &&
            !this.activeCatchupProgram()
        ) {
            const playback = this.activePlayback();
            if (
                playback?.isLive &&
                this.activeLiveItemId() === nextItem.xtream_id
            ) {
                if (this.retryInlinePlayback()) this.tuneRequests.invalidate();
                return true;
            }
        }

        this.playLive(nextItem, true, undefined, true);
        return true;
    }

    private getAllLiveStreams(): XtreamLiveChannelItem[] {
        return this.xtreamStore.liveStreams() as unknown as XtreamLiveChannelItem[];
    }

    /**
     * `categoryId`: its line's, for a version just picked, often filed
     * elsewhere (idea 44); clicked again since, it opens the same one. An
     * open category that shows this very row keeps the screen. Null: the list
     * searched, where this channel is not, stays.
     */
    private selectLiveItemCategory(
        item: XtreamLiveChannelItem,
        categoryId = this.channelNavigation.categoryToOpen(item)
    ): void {
        if (!categoryId || !Number.isFinite(categoryId) || categoryId < 0)
            return;
        const open = this.selectedCategoryId();
        const shown: readonly unknown[] =
            open && Number(open) !== categoryId
                ? this.xtreamStore.selectItemsFromSelectedCategory()
                : [];
        if (!shown.includes(item)) {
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

        const start = xtreamReplayStart(
            this.xtreamUrlService,
            playlist,
            program,
            item
        );
        if (!start) {
            return;
        }

        const request = this.tuneRequests.begin();
        const queue = this.channelNavigation.queueFor(
            item,
            displayedChannels ?? this.channelNavigation.displayedChannels(),
            displayedChannels ? 'replace' : 'on-channel-change'
        );
        // Nothing is asked of the provider here: the channel still plays.
        const replay = await start;
        if (!this.tuneRequests.isCurrent(request)) {
            return;
        }

        const playback: ResolvedPortalPlayback = {
            streamUrl: replay.url,
            title: this.getCatchupPlaybackTitle(item, program),
            thumbnail: item.poster_url ?? item.stream_icon ?? null,
            isLive: false,
        };
        if (displayedChannels) {
            this.selectGuideLiveItem(item);
            this.channelNavigation.capture(item, queue, 'replace');
        }
        this.activeLiveItemId.set(item.xtream_id);
        this.activeOwner.set(request.owner);
        this.activeGuideItem.set(item);
        this.panelCatchupProgram.set(program);
        this.panelPlayback.set(playback);
        this.replayTries.begin(replay);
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
