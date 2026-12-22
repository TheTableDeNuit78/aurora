import { NgTemplateOutlet, SlicePipe } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    OnDestroy,
    OnInit,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    AgeRatingChipComponent,
    CastCrewRowComponent,
    DetailActionButtonComponent,
    DetailActionsTemplateDirective,
    DetailCreditsComponent,
    DetailCreditsTemplateDirective,
    DetailIconButtonComponent,
    DetailMetaTemplateDirective,
    DetailTagsTemplateDirective,
    DetailTitleSuffixTemplateDirective,
    MetaChipComponent,
    PortalDetailShellComponent,
    SimilarRailComponent,
    type SimilarRailItem,
    VodDiskActionsService,
    VodMoreMenuComponent,
    scrollToCastCrewRow,
} from '@iptvnator/ui/components';
import {
    clearPlayOnArrival,
    createLogger,
    detailYearLabel,
    OpenedSheetsService,
    readPlayOnArrival,
} from '@iptvnator/portal/shared/util';
import {
    registerContentMetadataBackfill,
    xtreamDetailContentMetadata,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    leaveSheet,
    type PlaybackFallbackRequest,
    PortalInlinePlayerComponent,
} from '@iptvnator/ui/playback';
import {
    DownloadsService,
    SettingsStore,
    type TmdbMatchContext,
} from '@iptvnator/services';
import {
    getXtreamVodInfo,
    normalizeXtreamVod,
    TmdbEnrichedCastMember,
    XtreamVodDetails,
    XtreamVodInfo,
    xtreamVodListTitle,
    type ExternalPlayerName,
} from '@iptvnator/shared/interfaces';
import { SheetCategoryLineComponent } from '../sheet-category-line.component';
import { injectXtreamDetailNavigation } from '../xtream-detail-navigation';
import { VodDetailsPlaybackService } from './vod-details-playback.service';
import { VodDetailsTvCastService } from './vod-details-tv-cast.service';
import { VodDetailsMultiSourceUiService } from './vod-details-multi-source-ui.service';
import { VodDetailsDownloadsService } from './vod-details-downloads.service';
import { VodDetailsWatchedService } from './vod-details-watched.service';
import { VodDetailsHeroPresenter } from './vod-details-hero.presenter';
import { VodDetailsSagaService } from './vod-details-saga.service';
import { VodDetailsMenuService } from './vod-details-menu.service';
import { probeOpenedFilmForMutedList } from './vod-details-muted-probe';
import { injectTitleFailureCheck } from '../xtream-failed-title-check';
import { greyedMenuSections } from './vod-details-preview';
import { createVodDetailRetry } from './vod-details-retry';
import { createSheetFavoriteTeller } from './sheet-favorite-told';
import { VodDetailsSelectionService } from './vod-details-selection.service';
import { VodDetailsSimilarService } from './vod-details-similar.service';
import { VodMultiSourceHostService } from './vod-multi-source-host.service';

@Component({
    templateUrl: './vod-details-route.component.html',
    styleUrls: [
        '../../../../../../ui/components/src/lib/styles/detail-view.scss',
        './vod-details-route.component.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [
        VodDetailsSelectionService,
        VodDetailsPlaybackService,
        VodDetailsTvCastService,
        VodMultiSourceHostService,
        VodDetailsMultiSourceUiService,
        VodDetailsSimilarService,
        VodDetailsSagaService,
        VodDetailsDownloadsService,
        VodDetailsWatchedService,
        VodDetailsHeroPresenter,
        VodDetailsMenuService,
        VodDiskActionsService,
    ],
    imports: [
        DetailActionsTemplateDirective,
        DetailCreditsTemplateDirective,
        DetailMetaTemplateDirective,
        DetailTagsTemplateDirective,
        DetailTitleSuffixTemplateDirective,
        MatIcon,
        NgTemplateOutlet,
        PortalDetailShellComponent,
        SlicePipe,
        TranslateModule,
        PortalInlinePlayerComponent,
        AgeRatingChipComponent,
        CastCrewRowComponent,
        DetailActionButtonComponent,
        DetailCreditsComponent,
        DetailIconButtonComponent,
        MetaChipComponent,
        SheetCategoryLineComponent,
        SimilarRailComponent,
        VodMoreMenuComponent,
    ],
})
export class VodDetailsRouteComponent implements OnInit, OnDestroy {
    private readonly settingsStore = inject(SettingsStore);
    private readonly route = inject(ActivatedRoute);
    private readonly navigation = injectXtreamDetailNavigation('movie');
    private readonly xtreamStore = inject(XtreamStore);
    private readonly favoriteTeller = createSheetFavoriteTeller();
    private readonly downloadsService = inject(DownloadsService);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translateService = inject(TranslateService);
    private readonly playback = inject(VodDetailsPlaybackService);
    /** Alternative sources for this movie in the user's other playlists */
    readonly multiSource = inject(VodMultiSourceHostService);
    private readonly msUi = inject(VodDetailsMultiSourceUiService);
    private readonly similar = inject(VodDetailsSimilarService);
    /** Idea 20: « Saga — … » above « Similaires » on the sheet. */
    readonly saga = inject(VodDetailsSagaService);
    private readonly downloads = inject(VodDetailsDownloadsService);
    private readonly watched = inject(VodDetailsWatchedService);
    private readonly openedSheets = inject(OpenedSheetsService);
    readonly hero = inject(VodDetailsHeroPresenter);
    readonly menu = inject(VodDetailsMenuService);
    /** The movie the route addresses, see {@link VodDetailsSelectionService}. */
    private readonly selection = inject(VodDetailsSelectionService);
    private readonly logger = createLogger('VodDetailsRoute');
    /** `playlistId:vodId` of the last initialized detail view */
    private readonly lastInitKey = signal<string | null>(null);
    /**
     * The home showcase's "Play" (the old Aurora's showcase played the film
     * at once — Hugo's choice C51 A, 17 Nov 2026), read once on arrival: from
     * the navigation under way (a route activation), or from the history
     * entry it left (a collection opening this detail afterwards).
     */
    private playOnArrival = readPlayOnArrival(
        inject(Router, { optional: true })?.currentNavigation?.()?.extras
            .state ?? window.history.state
    );
    readonly inlinePlayback = this.playback.inlinePlayback;
    /** C425 B: a failure asks the provider; its silence is told, its ⚠ kept. */
    private readonly titleFailure = injectTitleFailureCheck(
        this.inlinePlayback
    );
    readonly providerSilent = this.titleFailure.providerSilent;
    readonly vodPlaybackPosition = this.playback.vodPlaybackPosition;
    /** The route copy's own row — what Resume acts on. */
    readonly routePlaybackPosition = this.playback.routePlaybackPosition;

    readonly theme = this.settingsStore.theme;
    readonly isElectron = this.downloadsService.isAvailable;

    readonly isFavorite = this.xtreamStore.isFavorite;
    readonly isWatched = this.watched.isWatched;
    readonly canToggleWatched = this.watched.canToggle;
    readonly selectedVodId = this.selection.selectedVodId;
    readonly playbackSessionKey = this.selection.playbackSessionKey;
    readonly providerOnly = this.selection.providerOnly;
    readonly selectedItem = this.selection.selectedItem;
    readonly certifications = computed(
        () => normalizeXtreamVod(this.selectedItem() ?? {}).certifications
    );
    /**
     * What « Tu regardes » recalls of this film (window 4's idea 24,
     * c938a8c80): the summary and the year its sheet reads — a provider's
     * « N/A » or « 0000-00-00 » says nothing.
     */
    readonly pauseDetails = computed(() => {
        const meta = normalizeXtreamVod(this.selectedItem() ?? {});
        return { overview: meta.description ?? null, year: meta.year ?? null };
    });
    readonly selectedCategory = this.selection.selectedCategory;
    readonly selectedCatalogItem = this.selection.selectedCatalogItem;
    private readonly multiSourceMovie = this.selection.multiSourceMovie;
    readonly selectedVodInfo = this.selection.selectedVodInfo;
    /** C139 a: « Réessayer » on the line of a film sent without its detail. */
    readonly detailRetry = createVodDetailRetry({
        store: this.xtreamStore,
        vodId: this.selectedVodId,
        categoryId: () => this.route.snapshot.params['categoryId'],
    });
    /** C141 a: the detail's info, else the list's head while it is on its way. */
    readonly shownVodInfo = this.selection.shownVodInfo;
    /**
     * The sheet's `h1` and its hint — the list's name (the card's) when the
     * detail's states another year or another title. 3R-LECTEUR-TITRE-ANGLAIS:
     * its player says the same name (`sheetTitle`).
     */
    readonly sheetHeading = computed(() => {
        const info = this.shownVodInfo();
        const listName = this.selectedItem()?.movie_data?.name;
        return info ? this.hero.heading(info.name || listName, listName) : null;
    });
    /**
     * C141 a: « Lire » pressed before the detail arrived — the old sheet's
     * greyed « Ouverture… » (MovieDetailPage.tsx:103-109, 510, 517); the film
     * starts with the detail, through `playOnArrival`.
     */
    private readonly playRequested = signal(false);
    readonly awaitingDetail = computed(
        () =>
            this.playRequested() &&
            !this.selectedItem() &&
            !this.xtreamStore.detailsError()
    );
    readonly tmdbMatch = computed<TmdbMatchContext | null>(() => {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        const info = getXtreamVodInfo(this.selectedItem());
        if (!playlistId || !this.selectedItem() || !info) return null;
        return {
            identity: {
                provider: 'xtream',
                playlistId,
                mediaType: 'movie',
                itemId: String(this.selectedVodId()),
                // C204 d: the list's name, the card's — every copy's choice.
                title: xtreamVodListTitle(this.selectedItem()),
            },
            title: info.name,
            tmdbId: Number(info.tmdb_id) || null,
        };
    });
    readonly playableVodItem = this.selection.playableVodItem;
    readonly fallbackView = this.selection.fallbackView;
    readonly isLoadingDetails = this.xtreamStore.isLoadingDetails;
    readonly detailsError = this.xtreamStore.detailsError;
    readonly matchedExternalPlayback = this.playback.matchedExternalPlayback;
    readonly externalPrimaryLabel = this.playback.externalPrimaryLabel;
    readonly externalPrimaryIcon = this.playback.externalPrimaryIcon;
    readonly isExternalLaunchPending = this.playback.isExternalLaunchPending;
    readonly startBlocked = this.playback.startBlocked;
    /** C228 d: « Sur la télé », in the desktop app only. */
    private readonly tv = inject(VodDetailsTvCastService);
    readonly tvCast = this.tv.tvCast;
    readonly isExternalStopAction = this.playback.isExternalStopAction;
    readonly externalPrimaryButtonState =
        this.playback.externalPrimaryButtonState;

    readonly hasPlaybackPosition = this.msUi.hasPlaybackPosition;

    private readonly downloadedFromLibrary = this.downloads.isDownloaded;
    readonly isDownloaded = computed(
        () => !this.providerOnly() && this.downloadedFromLibrary()
    );
    readonly isDownloading = this.downloads.isDownloading;
    readonly isPausedDownload = this.downloads.isPausedDownload;
    /** The old « Dans la file » and « Ajout… » (4.3, MovieDetailPage.tsx:534-537). */
    readonly isQueuedDownload = this.downloads.isQueued;
    readonly isAddingDownload = this.downloads.isAdding;
    readonly downloadPercent = this.downloads.downloadPercent;
    readonly isOfflinePrimary = computed(
        () =>
            this.isDownloaded() && this.externalPrimaryButtonState() === 'idle'
    );

    readonly downloadRingCircumference = this.downloads.ringCircumference;
    readonly downloadRingOffset = this.downloads.ringOffset;

    /** Drives the heart's brief scale pulse when favoriting toggles. */
    readonly favoritePulse = signal(false);
    private favoritePulseTimer: ReturnType<typeof setTimeout> | null = null;

    /** C141 a: the « ⋯ » rows, all greyed while the detail is on its way. */
    readonly menuSections = computed(() =>
        this.selectedItem()
            ? this.menu.sections()
            : greyedMenuSections(this.menu.sections())
    );
    readonly trailerEmbedUrl = this.hero.trailerEmbedUrl;
    readonly contentKey = this.selection.contentKey;
    readonly trailerBackdropUrl = this.hero.trailerBackdropUrl;
    readonly scrollToCast = scrollToCastCrewRow;
    /** The year beside the title, « (1999) » even from « 31-03-1999 ». */
    readonly yearLabel = detailYearLabel;

    readonly similarItems = this.similar.similarItems;
    readonly similarInPortals = this.similar.similarInPortals;

    /**
     * The alternative the player is on, in playback's terms — null while the
     * route's own source is playing, which the matcher already recognises.
     */

    constructor() {
        probeOpenedFilmForMutedList(this.selection);
        this.downloads.bind({ routeContentId: this.selectedVodId });

        this.similar.bind({
            vodInfo: this.selectedVodInfo,
            routeContentId: this.selectedVodId,
            leaveOut: this.saga.shownInRow,
        });
        this.saga.bind({
            vodInfo: this.selectedVodInfo,
            routeContentId: this.selectedVodId,
            openSimilar: (item) => this.navigation.openSimilar(item),
            openSimilarInPortals: (item) =>
                this.navigation.openSimilarInPortals(item),
        });

        this.msUi.bind({
            routeContentId: this.selectedVodId,
            movieTitle: computed(() => this.multiSourceMovie()?.title ?? ''),
        });

        this.playback.bind({
            vodId: this.selectedVodId,
            vodInfo: this.selectedVodInfo,
            activeSource: this.msUi.activeAlternativeSource,
            supersedePendingSwitch: () =>
                this.multiSource.supersedePendingSwitch(),
            resetTarget: this.msUi.primaryTarget,
            sheetTitle: computed(() => this.sheetHeading()?.title),
            reportExternalLaunchFailure: (error) => {
                this.logger.error('External launch failed', error);
                this.snackBar.open(
                    this.translateService.instant('PORTALS.PLAYBACK_ERROR'),
                    undefined,
                    { duration: 3000 }
                );
            },
        });

        effect(() => {
            const position = this.playback.vodPlaybackPosition();
            if (!position) {
                return;
            }

            if (this.inlinePlayback()) {
                // Seeding only: the inline player reports the live timecode
                // itself, and this stored value lags it by up to the save
                // throttle — applying it would rewind the switch. Before the
                // first timeupdate there is nothing to protect, so a switch
                // made straight off the Resume button still resumes.
                this.multiSource.seedResumePosition(position.positionSeconds);
                return;
            }

            // MPV and VLC have no timeupdate to report; this polled position
            // IS their live one, so a source switch after an hour in an
            // external player must not rewind to where it started.
            this.multiSource.reportPosition(position.positionSeconds);
        });
        this.multiSource.bind({
            // Route every switch through the same inline-vs-external fork a
            // normal Play uses, so the two paths cannot drift apart.
            startPlayback: async (playback, isCurrent, player) => {
                const started = await this.playback.startResolvedPlayback(
                    playback,
                    isCurrent,
                    player
                );
                if (started) {
                    // A switch mounts a DIFFERENT stream in the same host, so
                    // evidence from the previous one says nothing about it.
                    this.msUi.reset();
                }
                return started;
            },
            movie: this.multiSourceMovie,
            playbackLive: this.playbackLive,
            playbackStartBlocked: this.playback.startBlocked,
        });

        // Initializes on first render and RE-initializes when the route
        // params change while the component is reused (Similar rail).
        effect(() => {
            const playlistId = this.xtreamStore.currentPlaylist()?.id;
            const vodId = this.selectedVodId();
            if (!playlistId || !Number.isFinite(vodId) || vodId <= 0) return;

            const initKey = `${playlistId}:${vodId}`;
            if (this.lastInitKey() === initKey) return;
            // The request was for the film the page opened on, never for one
            // a Similar card opens in its place.
            if (this.lastInitKey() !== null) this.playOnArrival = false;
            this.lastInitKey.set(initKey);
            this.playRequested.set(false);

            // Closing, not just clearing: the film being replaced keeps where
            // it was left, even within the writer's 15s throttle.
            untracked(() => this.playback.closeInlinePlayer());
            // Both, or the primary button keeps the previous movie's Resume
            // label until the new lookup lands — and starts the new stream
            // there. `loadPosition` is guarded on the same key, so an older
            // lookup cannot repopulate either one.
            this.vodPlaybackPosition.set(null);
            this.playback.routePlaybackPosition.set(null);
            this.msUi.reset();
            this.initializeVodDetails(playlistId, vodId);
        });

        // …served once, when the primary button could be pressed: through
        // that button's own path (resume, pinned or downloaded copy, the
        // chosen player), never a second way to start a film. Not before the
        // saved position is read: a started film resumes where it was left,
        // as the old Aurora's "Lire" did, never from the start.
        effect(() => {
            const item = this.playableVodItem();
            if (
                !this.playOnArrival ||
                !item ||
                !this.playback.positionLoaded() ||
                this.startBlocked() ||
                this.externalPrimaryButtonState() !== 'idle'
            ) {
                return;
            }
            this.playOnArrival = false;
            clearPlayOnArrival();
            untracked(() => void this.onPrimaryAction(item));
        });

        this.watched.bind(this.selectedVodId);
        this.hero.bind({
            // C141 a: the list's head while the detail is on its way.
            info: this.shownVodInfo,
            // The copy the button starts, so the progress bar and the
            // remaining time describe that copy, not the route's row.
            position: this.msUi.primaryPosition,
            hasPlaybackPosition: this.hasPlaybackPosition,
            isOfflinePrimary: this.isOfflinePrimary,
            externalLabel: this.externalPrimaryLabel,
            externalIcon: this.externalPrimaryIcon,
            externalState: this.externalPrimaryButtonState,
            formatPosition: () => this.formatPosition(),
            similarItems: this.similarItems,
            similarInPortals: this.similarInPortals,
            openSimilar: (item) => this.navigation.openSimilar(item),
            openSimilarInPortals: (item) =>
                this.navigation.openSimilarInPortals(item),
            categoryName: this.selection.selectedCategoryName,
            details: this.selectedItem,
        });
        this.menu.bind({
            item: this.playableVodItem,
            vodId: this.selectedVodId,
            category: this.selectedCategory,
            restart: () => this.restartVod(this.playableVodItem()),
            openExternal: (player) =>
                this.openInExternalPlayer(this.playableVodItem(), player),
            providerOnly: this.providerOnly,
        });

        registerContentMetadataBackfill({
            store: this.xtreamStore,
            contentType: 'movie',
            playlistId: () => this.xtreamStore.currentPlaylist()?.id,
            xtreamId: () => this.selectedVodId(),
            info: () => this.selectedVodInfo(),
        });
    }

    ngOnInit(): void {
        // Initialization is handled by the params-driven effect in the
        // constructor; the hook remains for interface compatibility.
        if (!this.xtreamStore.currentPlaylist()?.id) {
            this.logger.warn('Deferring VOD details init: playlist not ready');
        }
    }

    openSimilarRailItem(item: SimilarRailItem): void {
        this.hero.openSimilarRailItem(item);
    }

    openTrailer(): void {
        this.hero.openTrailer();
    }

    openActor(member: TmdbEnrichedCastMember): void {
        // A5: the actor page keeps this film behind it (« D'où tu viens »).
        this.navigation.openActor(member, this.tmdbMatch()?.tmdbId);
    }

    ngOnDestroy(): void {
        if (this.favoritePulseTimer) {
            clearTimeout(this.favoritePulseTimer);
        }
        this.xtreamStore.cancelDetailsRequest();
        this.playback.closeInlinePlayer();
        this.xtreamStore.setSelectedItem(null);
    }

    async playVod(
        vodItem: XtreamVodDetails | null,
        player?: ExternalPlayerName
    ): Promise<boolean> {
        this.multiSource.supersedePendingSwitch();
        const started = await this.playback.playVod(vodItem, player);
        if (!started) {
            return false;
        }

        // Restart means from the beginning. The controller still holds the
        // position this page was seeded with, and a failure before the first
        // timeupdate would otherwise resolve the next source back at it.
        this.multiSource.reportPosition(0);
        this.multiSource.markRouteSourceActive();
        this.msUi.beginPlayback();
        return true;
    }

    /**
     * Restart from the beginning — of whatever the primary button acts on.
     *
     * When a pin points at another copy, Resume honours it, so Restart sitting
     * beside it must too; calling `playVod` there would quietly switch the
     * user to the route's playlist.
     */
    async restartVod(vodItem: XtreamVodDetails | null): Promise<void> {
        if (this.startBlocked()) {
            return;
        }

        if (this.msUi.primaryIsPinnedCopy()) {
            const outcome = await this.multiSource.playPinnedSource(
                async () => Promise.resolve(0),
                { replacePlaying: true }
            );
            if (outcome !== 'unavailable') {
                return;
            }
        }

        await this.playVod(vodItem);
    }

    async resumeVod(
        vodItem: XtreamVodDetails | null,
        player?: ExternalPlayerName
    ): Promise<boolean> {
        this.multiSource.supersedePendingSwitch();
        const started = await this.playback.resumeVod(vodItem, player);
        if (!started) {
            return false;
        }

        // The controller can still hold an ALTERNATIVE's timecode. A failure
        // before the first timeupdate would otherwise resolve the next source
        // at a position that belongs to a different copy.
        this.multiSource.reportPosition(
            this.playback.routePlaybackPosition()?.positionSeconds ?? 0
        );
        this.multiSource.markRouteSourceActive();
        this.msUi.beginPlayback();
        return true;
    }

    /** C228 d: Hugo's click on « Sur la télé » — nothing leaves without it. */
    async sendToTv(vodItem: XtreamVodDetails | null): Promise<void> {
        await this.tv.sendToTv(vodItem);
    }

    /** C141 a: « Lire » before the detail — it starts once the detail is in. */
    playWhenDetailArrives(): void {
        this.playOnArrival = true;
        this.playRequested.set(true);
    }

    async onPrimaryAction(vodItem: XtreamVodDetails | null): Promise<void> {
        // When the button reads Stop, it stops. Consulting the pin first would
        // make the control do the opposite of what it says — launching a
        // second player while the first keeps running.
        if (this.playback.isExternalStopAction()) {
            try {
                await this.playback.stopExternalPlayback();
            } catch {
                // The dock stays visible when process teardown is unconfirmed.
            }
            return;
        }

        if (this.playback.isExternalLaunchPending()) {
            return;
        }

        if (this.isDownloaded()) {
            await this.playFromLocal();
            return;
        }

        await this.playFromProviderSource(vodItem);
    }

    /**
     * The "…" menu's MPV/VLC launch: the copy the primary button acts on,
     * from where it would resume. A pinned copy outranks the route's, as it
     * does for Play and Restart, so the launch and the button never disagree
     * about the source or the position.
     */
    async openInExternalPlayer(
        vodItem: XtreamVodDetails | null,
        player: ExternalPlayerName
    ): Promise<void> {
        if (this.startBlocked()) {
            return;
        }
        if (this.msUi.primaryIsPinnedCopy()) {
            // Also while that copy already plays: the viewer's chosen source
            // is relaunched, never swapped for the route's copy.
            const outcome = await this.multiSource.playPinnedSource(
                this.msUi.resumeSecondsFor,
                { player, replacePlaying: true }
            );
            if (outcome !== 'unavailable') {
                return;
            }
        }
        if (this.playback.hasPlaybackPosition()) {
            await this.resumeVod(vodItem, player);
            return;
        }
        await this.playVod(vodItem, player);
    }

    async playFromProviderSource(
        vodItem: XtreamVodDetails | null
    ): Promise<void> {
        if (
            this.startBlocked() ||
            this.externalPrimaryButtonState() !== 'idle'
        ) {
            return;
        }

        // A pinned source is an explicit "play this movie from here", so it
        // outranks the playlist the route happens to be on. Falls through to
        // the normal path when nothing is pinned or the pin cannot resolve.
        const pinned = await this.multiSource.playPinnedSource(
            this.msUi.resumeSecondsFor
        );
        // Only "no usable pin" falls through. A superseded attempt means a
        // newer action already owns the screen — starting the route source
        // here would override the playback that action just began.
        if (pinned !== 'unavailable') {
            return;
        }

        // Through the route's OWN wrappers, not the service's: they carry the
        // bookkeeping a route start needs — clearing the playback evidence and
        // replacing whatever timecode an alternative left in the controller.
        if (this.playback.hasPlaybackPosition()) {
            await this.resumeVod(vodItem);
            return;
        }

        await this.playVod(vodItem);
    }

    stopExternalPlayback(): Promise<void> {
        return this.playback.stopExternalPlayback();
    }

    formatPosition(): string {
        return this.msUi.formatPosition();
    }

    toggleFavorite(): void {
        const playlist = this.xtreamStore.currentPlaylist();
        if (!playlist) {
            return;
        }

        // H26 4-R10: the Favoris page under the sheet hears it on close.
        this.favoriteTeller.toggled(
            this.xtreamStore.isFavorite(),
            this.xtreamStore.toggleFavorite(
                this.route.snapshot.params['vodId'],
                playlist.id,
                'movie',
                this.selectedVodInfo()?.backdrop_path?.[0],
                xtreamDetailContentMetadata(this.selectedVodInfo()) ?? undefined
            )
        );

        this.favoritePulse.set(true);
        if (this.favoritePulseTimer) {
            clearTimeout(this.favoritePulseTimer);
        }
        this.favoritePulseTimer = setTimeout(
            () => this.favoritePulse.set(false),
            220
        );
    }

    toggleWatched(vodItem: XtreamVodDetails | null): Promise<boolean> {
        return this.watched.toggleWatched(vodItem);
    }

    getBackdropUrl(info: XtreamVodInfo): string | undefined {
        return info.backdrop_path?.[0];
    }

    goBack(): void {
        leaveSheet(this.navigation, this.playback);
    }

    closeInlinePlayer(): void {
        this.playback.closeInlinePlayer();
    }

    readonly multiSourceTitle = this.msUi.multiSourceTitle;
    readonly activeSourceCaption = this.msUi.activeSourceCaption;

    playFromSource(sourceId: string): void {
        this.msUi.playFromSource(sourceId);
    }

    pinSource(sourceId: string): void {
        this.msUi.pinSource(sourceId);
    }

    checkSource(sourceId: string): void {
        this.msUi.checkSource(sourceId);
    }

    readonly autoFailoverSupported = this.msUi.autoFailoverSupported;

    setAutoFailover(enabled: boolean): void {
        this.msUi.setAutoFailover(enabled);
    }

    onPlaybackFailed(): Promise<void> {
        this.titleFailure.failed();
        return this.msUi.onPlaybackFailed();
    }

    readonly playbackLive = this.msUi.playbackLive;

    handleInlineTimeUpdate(event: {
        currentTime: number;
        duration: number;
    }): void {
        this.titleFailure.playing(event);
        this.msUi.handleInlineTimeUpdate(event);
    }

    handleInlinePlaybackEnded(): void {
        this.playback.flushInlinePosition();
    }

    showCopyNotification(): void {
        this.snackBar.open(
            this.translateService.instant('PORTALS.STREAM_URL_COPIED'),
            undefined,
            {
                duration: 2000,
            }
        );
    }

    handleExternalFallbackRequest(request: PlaybackFallbackRequest): void {
        this.playback.handleExternalFallbackRequest(request);
    }

    resumePausedDownload(): Promise<void> {
        return this.downloads.resumePaused();
    }

    promptCancelDownload(): void {
        this.downloads.promptCancel();
    }

    revealDownloadedFile(): Promise<void> {
        return this.downloads.revealDownloaded();
    }

    downloadVod(vodItem: XtreamVodDetails | null): Promise<void> {
        return this.downloads.start(vodItem);
    }

    playFromLocal(): Promise<void> {
        return this.downloads.playLocal();
    }

    private initializeVodDetails(playlistId: string, vodId: number): void {
        const { categoryId } = this.route.snapshot.params;
        this.xtreamStore.fetchVodDetailsWithMetadata({
            vodId: String(vodId),
            categoryId,
        });
        this.xtreamStore.checkFavoriteStatus(vodId, playlistId, 'movie');
        void this.playback.loadPosition(playlistId, vodId);
        // Idée 22, C106 A: its « NOUVEAU » leaves once the sheet is open.
        this.openedSheets.markOpened(playlistId, 'movie', vodId);
    }
}
