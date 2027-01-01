import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    untracked,
} from '@angular/core';
import {
    type KeptTabPage,
    normalizeDashboardRailOrder,
    normalizeDashboardRailsSettings,
    phoneApp,
    playlistDisplayLabel,
} from '@iptvnator/shared/interfaces';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatIcon } from '@angular/material/icon';
import { Router, RouterLink } from '@angular/router';
import {
    isPortalPlaybackWatched,
    OpenedSheetsService,
} from '@iptvnator/portal/shared/util';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { EmptyStateComponent } from '@iptvnator/playlist/shared/ui';
import {
    WORKSPACE_SHELL_ACTIONS,
    WorkspacePlaylistType,
} from '@iptvnator/workspace/shell/util';
import { DialogService, keepPictures } from '@iptvnator/ui/components';
import { provideWorkspaceSheetPrefetch } from '@iptvnator/portal/xtream/data-access';
import {
    dashboardBrowseMoviesLink,
    isDashboardHomeEmpty,
} from './dashboard-home-empty';
import {
    NetworkStatusService,
    SettingsStore,
    injectTranslationTick,
} from '@iptvnator/services';
import {
    DashboardDataService,
    DashboardFavoriteItem,
    DashboardRecentlyAddedItem,
    buildDashboardPortalLiveEpgKey,
    DashboardRecommendationItem,
    DashboardRecommendationsService,
    DashboardTrendingItem,
    DashboardTrendingService,
    dashboardXtreamFavoriteTarget,
    GlobalRecentItem,
} from '@iptvnator/workspace/dashboard/data-access';
import { dashboardPosterUrl } from './dashboard-image-quality';
import { injectDashboardWideCards } from './dashboard-wide-cards';
import { injectCatalogReadAhead } from './dashboard-catalog-ahead';
import { createDashboardRailSkeletons } from './dashboard-rail-skeletons';
import { injectDashboardRailsBelow } from './dashboard-rails-below';
import {
    injectDashboardCategoryNames,
    injectDashboardTitleCountries,
} from './dashboard-rail-countries';
import {
    dashboardKnownTitleKeys,
    dashboardTitleKey,
    isNewTitle,
} from './dashboard-new-title.utils';
import {
    connectDashboardTmdbRails,
    dashboardTmdbCardCatalog,
    dashboardTmdbCardSubtitle,
} from './dashboard-tmdb-rails';
import { injectDashboardUpcoming } from './dashboard-upcoming';
import { connectDashboardRecentlyAdded } from './dashboard-recently-added-reload';
import { injectNewTitlesLink } from './dashboard-new-titles-link';
import { connectDashboardSeenPositions } from './dashboard-rail-seen';
import { DashboardRailComponent } from './dashboard-rail.component';
import { DashboardRailSkeletonComponent } from './dashboard-rail-skeleton.component';
import type {
    DashboardRailCard,
    DashboardRailActionSelection,
} from './dashboard-rail.component';
import { DashboardPortalLiveEpgPresenter } from './dashboard-portal-live-epg.presenter';
import { DashboardHeroComponent } from './dashboard-hero.component';
import { DashboardPcFilmComponent } from './dashboard-pc-film.component';
import { DashboardProviderNoticeComponent } from './dashboard-provider-notice.component';
import { DashboardOfflineRailComponent } from './dashboard-offline-rail.component';
import {
    injectPcFilmCards,
    injectPcLibraryCards,
    PC_LIBRARY_LINK,
} from './dashboard-pc-film-cards';
import { buildLiveEpgCardsForEnabledRails } from './dashboard-live-epg.utils';
import { DashboardLiveEpgPresenter } from './dashboard-live-epg.presenter';
import { DashboardLiveEpgClock } from './dashboard-live-epg-clock';
import {
    buildDashboardEpisodeBadge,
    buildPlaybackPositionReloadKey,
    dashboardRemainingLabel,
    isContinueWatchingRecentItem,
    playbackProgressPercent,
} from './dashboard-playback.utils';
import {
    buildDashboardCollectionViewState,
    buildDashboardContinueWatchingActions,
    buildDashboardRailSeeAllState,
    CONTINUE_WATCHING_RAIL_LIMIT,
    liveRailTitleKeyForSource,
    RAIL_ITEM_LIMIT,
    recentContentSkeletonRail,
    recentlyAddedSeeAllLink,
    shouldShowLiveFavoritesSkeleton,
    shouldShowRecentContentSkeleton,
} from './dashboard-rail.utils';
import type { DashboardContinueWatchingActionId } from './dashboard-rail.utils';
import {
    DashboardClearedToastComponent,
    type DashboardClearedToastData,
} from './dashboard-cleared-toast.component';

/**
 * How long « Annuler » is offered after « Tout retirer »: the old Aurora's
 * 10 s (`HomePage.tsx:577`, `accueil.md` 602-603).
 */
export const CLEAR_RECENT_UNDO_MS = 10_000;

@Component({
    selector: 'lib-workspace-dashboard-rails',
    imports: [
        DashboardHeroComponent,
        DashboardOfflineRailComponent,
        DashboardPcFilmComponent,
        DashboardProviderNoticeComponent,
        DashboardRailComponent,
        DashboardRailSkeletonComponent,
        EmptyStateComponent,
        MatIcon,
        NgTemplateOutlet,
        RouterLink,
        TranslatePipe,
    ],
    templateUrl: './workspace-dashboard-rails.component.html',
    styleUrl: './workspace-dashboard-rails.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        '[class.rails-page-host--empty]': 'ready() && !hasPlaylists()',
    },
    providers: [
        DashboardLiveEpgClock,
        DashboardLiveEpgPresenter,
        DashboardPortalLiveEpgPresenter,
        // C145 d2: a film's or series' card asks its sheet ahead.
        provideWorkspaceSheetPrefetch(),
    ],
})
export class WorkspaceDashboardRailsComponent implements KeptTabPage {
    readonly data = inject(DashboardDataService);
    /** One facade for both live-EPG sources: uploaded XMLTV and the portal. */
    readonly liveEpg = inject(DashboardLiveEpgPresenter);
    private readonly dialogService = inject(DialogService);
    private readonly router = inject(Router);
    private readonly snackBar = inject(MatSnackBar);
    /** 4-26: without a network, the showcase and the provider's strip go. */
    readonly network = inject(NetworkStatusService);
    /**
     * 4.41: the phone app keeps its showcase without a network. It has no
     * downloads to head the page, and its titles and pictures are kept.
     */
    readonly inPhoneApp = phoneApp() !== null;
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly shellActions = inject(WORKSPACE_SHELL_ACTIONS);
    private readonly settingsStore = inject(SettingsStore);
    readonly trendingService = inject(DashboardTrendingService);
    readonly recommendationsService = inject(DashboardRecommendationsService);
    private readonly openedSheets = inject(OpenedSheetsService);
    /** D798: a film's or a series' account, for its closing country. */
    private readonly titleCountries = injectDashboardTitleCountries(this.data);
    /** D1202: a film's or a series' category, for the language it names. */
    private readonly categoryName = injectDashboardCategoryNames(this.data);

    readonly hasPlaylists = computed(() => this.data.playlists().length > 0);
    readonly ready = this.data.dashboardReady;
    readonly xtreamPlaylistCount = this.data.xtreamPlaylistCount;

    readonly liveRailTitleKeyForSource = liveRailTitleKeyForSource;
    readonly dashboardRails = computed(() =>
        normalizeDashboardRailsSettings(this.settingsStore.dashboardRails?.())
    );
    /** The rows' order, his own once chosen (idea 195). */
    readonly railOrder = computed(() =>
        normalizeDashboardRailOrder(this.settingsStore.dashboardRailOrder?.())
    );
    /** The height kept for the rows under the window, until the first image. */
    protected readonly roomBelow = injectDashboardRailsBelow();

    private readonly continueWatchingShown = computed(() =>
        this.data
            .continueWatchingItems()
            .filter(isContinueWatchingRecentItem)
            .slice(0, CONTINUE_WATCHING_RAIL_LIMIT)
    );
    private readonly wideCardImages = injectDashboardWideCards(
        this.continueWatchingShown
    );

    readonly continueWatchingBaseCards = computed<DashboardRailCard[]>(() => {
        this.languageTick();
        return this.continueWatchingShown().map((item) => ({
            ...this.toRecentCard(item),
            // A 16:9 card: the wide image, framed for it, when the
            // title has one (Hugo, 17 Nov 2026 at 20:30: « bien cadre »).
            ...this.wideCardImages(item),
        }));
    });

    readonly continueWatchingCards = computed<DashboardRailCard[]>(() =>
        this.continueWatchingBaseCards()
    );

    readonly liveFavoriteCards = computed<DashboardRailCard[]>(() => {
        this.languageTick();
        return this.data
            .globalFavoriteLiveItems()
            .slice(0, RAIL_ITEM_LIMIT)
            .map((item) => this.toFavoriteCard(item));
    });

    readonly recentLiveCards = computed<DashboardRailCard[]>(() =>
        this.data
            .globalRecentLiveItems()
            .slice(0, RAIL_ITEM_LIMIT)
            .map((item) => this.toRecentCard(item))
    );

    readonly showLiveFavoritesSkeleton = computed(() =>
        shouldShowLiveFavoritesSkeleton(this.dashboardRails(), {
            globalFavoritesLoading: this.data.globalFavoritesLoading(),
        })
    );

    private readonly recentContentLoading = computed(() => ({
        continueWatchingCount: this.continueWatchingCards().length,
        continueWatchingLoading: !this.data.continueWatchingSettled(),
        globalRecentLoading: this.data.globalRecentLoading(),
        recentLiveCount: this.recentLiveCards().length,
    }));

    readonly showRecentContentSkeleton = computed(() =>
        shouldShowRecentContentSkeleton(
            this.dashboardRails(),
            this.recentContentLoading()
        )
    );

    /** The row that skeleton waits for: it stands in that row's place. */
    readonly recentContentRail = computed(() =>
        recentContentSkeletonRail(
            this.dashboardRails(),
            this.recentContentLoading()
        )
    );

    // The live cards whose rails are enabled; the presenter adds the hero's
    // live candidates and looks the programmes up per XMLTV source scope.
    private readonly enabledLiveCards = computed(() =>
        buildLiveEpgCardsForEnabledRails(
            this.dashboardRails(),
            this.liveFavoriteCards(),
            this.recentLiveCards()
        )
    );

    private readonly playbackPositionReloadKey = computed(() =>
        buildPlaybackPositionReloadKey(this.data.globalRecentVodItems())
    );

    readonly liveFavoriteCardsEnriched = computed<DashboardRailCard[]>(() =>
        this.liveEpg.enrich(this.liveFavoriteCards())
    );

    readonly recentLiveCardsEnriched = computed<DashboardRailCard[]>(() =>
        this.liveEpg.enrich(this.recentLiveCards())
    );

    readonly favoriteMoviesAndSeriesCards = computed<DashboardRailCard[]>(
        () => {
            this.languageTick();
            return this.data
                .globalFavoriteItems()
                .filter(
                    (item) => item.type === 'movie' || item.type === 'series'
                )
                .slice(0, RAIL_ITEM_LIMIT)
                .map((item) => this.toFavoriteCard(item));
        }
    );

    readonly continueWatchingSeeAllState = computed(() =>
        buildDashboardRailSeeAllState(this.continueWatchingBaseCards())
    );

    readonly favoriteMoviesAndSeriesSeeAllState = computed(() =>
        this.buildNonLiveSeeAllState(this.favoriteMoviesAndSeriesCards())
    );

    readonly liveSeeAllState = buildDashboardCollectionViewState('live');

    /**
     * The grey account line under each « Nouveautés » poster, and the room
     * kept for it, only when more than one Xtream account feeds the row: with
     * one, the old Aurora's card held its title alone (Hugo's choice C49 A,
     * 17 Nov 2026).
     */
    readonly recentlyAddedShowsAccount = computed(
        () => this.data.xtreamPlaylistCount() > 1
    );

    private readonly recentlyAddedFacts = computed(() => {
        this.languageTick();
        return {
            known: dashboardKnownTitleKeys(this.data.globalRecentItems()),
            now: Date.now(),
            showAccount: this.recentlyAddedShowsAccount(),
            newLabel: this.translate.instant(
                'WORKSPACE.DASHBOARD.NEW_TITLE_BADGE'
            ),
        };
    });

    /**
     * The old Aurora's two rows (Hugo's choice C48 A, 17 Nov 2026):
     * « Nouveautés », the newest films, then « Nouvelles séries ».
     */
    readonly xtreamRecentMovieCards = computed<DashboardRailCard[]>(() =>
        this.toRecentlyAddedCards(this.data.xtreamRecentlyAddedMovies())
    );

    readonly xtreamRecentSeriesCards = computed<DashboardRailCard[]>(() =>
        this.toRecentlyAddedCards(this.data.xtreamRecentlyAddedSeries())
    );

    /** Both rows' cards: one skeleton gate covers the pair. */
    readonly xtreamRecentlyAddedCards = computed<DashboardRailCard[]>(() => [
        ...this.xtreamRecentMovieCards(),
        ...this.xtreamRecentSeriesCards(),
    ]);

    /** « Tout voir › »: Films, or Séries, of the account of the newest title. */
    readonly xtreamRecentMoviesSeeAllLink = computed(() =>
        recentlyAddedSeeAllLink(this.data.xtreamRecentlyAddedMovies(), 'vod')
    );

    /** « Nouveautés › » on both rows while a list is kept (3R-NOUVEAUTES-ECRAN). */
    readonly newTitlesLink = injectNewTitlesLink();

    /** Idea 137: on the phone, what is downloaded on its PC. */
    readonly pcFilmCards = injectPcFilmCards();

    /** « Mes fichiers »: on the phone, the films of its PC's disks. */
    readonly pcLibraryCards = injectPcLibraryCards();
    readonly pcLibraryLink = PC_LIBRARY_LINK;

    readonly xtreamRecentSeriesSeeAllLink = computed(() =>
        recentlyAddedSeeAllLink(this.data.xtreamRecentlyAddedSeries(), 'series')
    );

    readonly trendingCards = computed<DashboardRailCard[]>(() => {
        this.languageTick();
        // isAvailable reads the TMDB settings signal — flipping the
        // opt-in off mid-session hides the rail immediately
        if (!this.trendingService.isAvailable) {
            return [];
        }
        return this.trendingService
            .items()
            .map((item) => this.toTrendingCard(item));
    });

    readonly recommendationCards = computed<DashboardRailCard[]>(() => {
        if (!this.recommendationsService.isAvailable) {
            return [];
        }
        return this.recommendationsService
            .items()
            .map((item) => this.toRecommendationCard(item));
    });

    readonly recommendationsRailLabel = computed<string>(() => {
        this.languageTick();
        const seeds = this.recommendationsService.seedTitles();
        // A single contributing seed earns the honest Netflix-style header;
        // a mixed rail falls back to the generic one.
        return seeds.length === 1
            ? this.translate.instant(
                  'WORKSPACE.DASHBOARD.TMDB_RECOMMENDED_BECAUSE',
                  { title: seeds[0] }
              )
            : this.t('WORKSPACE.DASHBOARD.TMDB_RECOMMENDED');
    });

    /** Idea 77: « Cette semaine dans tes séries »; see injectDashboardUpcoming. */
    readonly upcoming = injectDashboardUpcoming({
        rails: this.dashboardRails,
        data: this.data,
        languageTick: this.languageTick,
        seriesCard: (series) =>
            series.from === 'recent'
                ? this.toRecentCard(series.item)
                : this.toFavoriteCard(series.item),
    });

    /** Per-rail skeleton gates; see createDashboardRailSkeletons. */
    readonly railSkeletons = createDashboardRailSkeletons(this);

    /** The old « nothing »: see isDashboardHomeEmpty. */
    readonly homeIsEmpty = computed(() => {
        const rails = this.dashboardRails();
        return isDashboardHomeEmpty({
            ready: this.ready(),
            hasPlaylists: this.hasPlaylists(),
            // Each as its block in the template decides it.
            railsShown: [
                () => this.pcFilmCards().length > 0,
                () => this.pcLibraryCards().length > 0,
                () =>
                    rails.continueWatching &&
                    this.continueWatchingCards().length > 0,
                () =>
                    rails.recentlyWatchedLive &&
                    this.recentLiveCardsEnriched().length > 0,
                () => this.upcoming.cards().length > 0,
                () =>
                    rails.liveFavorites &&
                    this.liveFavoriteCardsEnriched().length > 0,
                () =>
                    rails.favoriteMoviesAndSeries &&
                    this.favoriteMoviesAndSeriesCards().length > 0,
                () =>
                    rails.xtreamRecentlyAdded &&
                    this.xtreamRecentlyAddedCards().length > 0,
                () =>
                    rails.tmdbRecommendations &&
                    this.recommendationCards().length > 0,
                () => rails.tmdbTrending && this.trendingCards().length > 0,
            ],
            skeletonsShown: Object.values(this.railSkeletons),
            heroCanFeature: () =>
                rails.hero &&
                this.data
                    .globalRecentItems()
                    .some(
                        (item) =>
                            item.type === 'movie' || item.type === 'series'
                    ),
        });
    });

    readonly browseMoviesLink = computed(() =>
        dashboardBrowseMoviesLink(this.data.recentPlaylists())
    );

    constructor() {
        // 5-FILMS-F3: the lists of the next click, read while the page rests.
        injectCatalogReadAhead(this.ready);
        // Re-entering the dashboard should pick up any DB-backed recent/favorite
        // changes made while viewing details, including newly backfilled
        // backdrops that do not change recency ordering.
        this.readHistory();

        // Its pictures stay loaded once he leaves: back here, they draw in
        // the first frame (3R-ACCUEIL-SERIES-LENTEUR-HORS-VITRINE-F2).
        keepPictures(() => 'home');

        this.liveEpg.connect(this.enabledLiveCards);

        // The newest titles: on a new provider, and on "Show French content
        // only" (see connectDashboardRecentlyAdded).
        connectDashboardRecentlyAdded(this, RAIL_ITEM_LIMIT);

        // Reload playback positions when the VOD/series recent set changes.
        // The primitive key keeps live-only recent churn out of the IPC path.
        effect(() => {
            this.playbackPositionReloadKey();
            untracked(() => void this.data.reloadPlaybackPositions());
        });

        // 4-8: the film posters' « VU » reads their accounts' positions.
        connectDashboardSeenPositions(this, () => [
            this.favoriteMoviesAndSeriesCards(),
            this.xtreamRecentMovieCards(),
            this.trendingCards(),
            this.recommendationCards(),
        ]);

        // Trending and recommendations: after the favorites and Continue
        // Watching, so their title match never holds the DB worker while
        // the playback positions wait (see connectDashboardTmdbRails).
        connectDashboardTmdbRails({
            dashboardRails: this.dashboardRails,
            languageTick: this.languageTick,
            data: this.data,
            trendingService: this.trendingService,
            recommendationsService: this.recommendationsService,
        });
    }

    /**
     * 5-TEL-ONGLETS-LENTS-F5: a phone keeps this page as it is left
     * (`KeptTabPages`); back on it, what a page made anew asks.
     */
    routeBack(): void {
        this.readHistory();
        void this.data.reloadPlaybackPositions();
    }

    private readHistory(): void {
        void this.data.reloadGlobalRecentItems();
        void this.data.reloadGlobalFavorites();
    }

    onAddPlaylist(type?: WorkspacePlaylistType): void {
        this.shellActions.openAddPlaylistDialog(type);
    }

    onContinueWatchingActionSelected(
        selection: DashboardRailActionSelection
    ): void {
        const item = this.data
            .globalRecentVodItems()
            .find(
                (candidate) =>
                    this.recentCardId(candidate) === selection.card.id
            );

        if (!item) {
            return;
        }

        switch (selection.action.id as DashboardContinueWatchingActionId) {
            case 'resume':
                this.resumeRecentItem(item);
                break;
            case 'mark-watched':
                this.runContinueWatchingMutation(() =>
                    this.data.markRecentItemWatched(item)
                );
                break;
            case 'remove-from-history':
                // Out of « Reprendre », still a seed of « Parce que vous
                // avez regardé… » (Hugo, 18 Nov 2026 at 02:23).
                this.recommendationsService.keepAsSeeds([item]);
                this.removeRecentCard(item);
                break;
        }
    }

    /** The ⋮ of a card in « En direct »: its one action, removal. */
    onRecentLiveActionSelected(selection: DashboardRailActionSelection): void {
        if (selection.action.id !== 'remove-from-history') {
            return;
        }
        const item = this.data
            .globalRecentLiveItems()
            .find(
                (candidate) =>
                    this.recentCardId(candidate) === selection.card.id
            );
        if (!item) {
            return;
        }
        this.removeRecentCard(item);
    }

    /**
     * One title's ⋮: its card leaves at once, as « Tout retirer » empties
     * the row (5-ACCUEIL-RETIRER-UNE-CARTE-AU-CLIC-F4) — it waited for the
     * write, then for the whole history read again. A removal that cannot be
     * written gives it back, and says so.
     */
    private removeRecentCard(item: GlobalRecentItem): void {
        this.data.holdGlobalRecentItems([item]);
        this.runContinueWatchingMutation(() =>
            this.data
                .removeGlobalRecentItem(item)
                .finally(() => this.data.releaseGlobalRecentItems([item]))
        );
    }

    /**
     * 4-7: a poster's star, written as the showcase's star writes
     * (`toggleXtreamFavorite`: the toast on a failure, every open view
     * told); the favorites read again light it, and a title taken off
     * leaves the favourites' row, as the old one did.
     */
    onRailFavoriteToggled(card: DashboardRailCard): void {
        if (card.favorite) {
            void this.data.toggleXtreamFavorite(card.favorite.item);
        }
    }

    /**
     * « Tout retirer » of « Reprendre » (every film and series it holds,
     * beyond the cards shown) or of « En direct » (every channel watched
     * last). Asks first, as the old Aurora's « Vider » did; the titles leave
     * the Home page only, the History keeps them (C137 b, Hugo, 25 Nov 2026
     * at 15:52), and every position stays (17 Nov 2026 at 21:34: « NE jamais
     * sup la progression »).
     */
    confirmClearRecentRail(rail: 'continue-watching' | 'live'): void {
        const items = this.recentRailItems(rail);
        if (items.length === 0) {
            return;
        }
        const isLive = rail === 'live';
        this.dialogService.openConfirmDialog({
            title: this.translate.instant(
                isLive
                    ? 'WORKSPACE.DASHBOARD.CLEAR_LIVE_TITLE'
                    : 'WORKSPACE.DASHBOARD.CLEAR_CONTINUE_WATCHING_TITLE'
            ),
            // One and many, as the old question said them (accueil.md 597-601).
            message: this.translate.instant(
                `${
                    isLive
                        ? 'WORKSPACE.DASHBOARD.CLEAR_LIVE_MESSAGE'
                        : 'WORKSPACE.DASHBOARD.CLEAR_CONTINUE_WATCHING_MESSAGE'
                }_${items.length === 1 ? 'ONE' : 'OTHER'}`,
                { count: items.length }
            ),
            // The old question's « Retirer ».
            confirmLabel: this.translate.instant(
                'WORKSPACE.DASHBOARD.CLEAR_ROW_CONFIRM'
            ),
            tone: 'destructive',
            onConfirm: () =>
                this.clearRecentRail(
                    items,
                    this.data.languageHiddenRecentRailItems(rail),
                    isLive
                ),
        });
    }

    private recentRailItems(
        rail: 'continue-watching' | 'live'
    ): GlobalRecentItem[] {
        if (rail === 'live') {
            return this.data.globalRecentLiveItems();
        }
        // The same entries the row's ⋮ removes one by one.
        const inRow = new Set(
            this.data
                .continueWatchingItems()
                .filter(isContinueWatchingRecentItem)
                .map((item) => this.recentCardId(item))
        );
        return this.data
            .globalRecentVodItems()
            .filter((item) => inRow.has(this.recentCardId(item)));
    }

    /**
     * The old Aurora's « Vider » (`accueil.md` 602-603; Hugo, 24 Nov 2026 at
     * 13:31: « il n'y a pas de bouton « Annuler » comme dans l'ancienne
     * app »): the row empties at once, « Retiré de l'Accueil » says how many
     * with « Annuler » for 10 s. C346 a (Hugo, 4 Dec 2026 at 02:54:
     * « Instantané + Annuler »): the titles are hidden at once
     * (`hideHeldGlobalRecentItems`) — the other device's Home follows within
     * seconds, no more after the 10 s —, until watched again; « Annuler »
     * gives them back, there too (`undoHiddenGlobalRecentItems`), and their
     * seeds. A mark that cannot be saved gives them back, and says so.
     * C426 A: the row's titles "Show French content only" hides here
     * (`languageHidden`) go with it — the other device shows them —, the
     * toast still counts what the row showed.
     */
    private clearRecentRail(
        items: readonly GlobalRecentItem[],
        languageHidden: readonly GlobalRecentItem[],
        isLive: boolean
    ): void {
        const marked =
            languageHidden.length === 0 ? items : [...items, ...languageHidden];
        // Out of « Reprendre », still seeds of « Parce que tu as regardé… »
        // (Hugo, 18 Nov 2026 at 02:23), before the row loses them.
        const giveSeedsBack = isLive
            ? null
            : this.recommendationsService.keepAsSeeds(marked);
        this.data.holdGlobalRecentItems(marked);
        const hidden = this.data.hideHeldGlobalRecentItems(marked);
        const failed = () =>
            this.snackBar.open(
                this.t('WORKSPACE.DASHBOARD.ACTION_FAILED'),
                undefined,
                { duration: 5000 }
            );
        const count = items.length;
        const detailKey = isLive
            ? 'WORKSPACE.DASHBOARD.CLEARED_CHANNELS'
            : 'WORKSPACE.DASHBOARD.CLEARED_TITLES';
        this.snackBar
            .openFromComponent<
                DashboardClearedToastComponent,
                DashboardClearedToastData
            >(DashboardClearedToastComponent, {
                data: {
                    message: this.t('WORKSPACE.DASHBOARD.CLEARED_TITLE'),
                    detail: this.translate.instant(
                        `${detailKey}_${count === 1 ? 'ONE' : 'OTHER'}`,
                        { count }
                    ),
                    undoLabel: this.t('PORTALS.MULTI_SOURCE.UNDO'),
                    closeLabel: this.t('CLOSE'),
                },
                duration: CLEAR_RECENT_UNDO_MS,
                panelClass: ['app-toast', 'app-toast--success'],
            })
            // At the click: once the toast had left, the row was 0.1 s late
            // (5-ACCUEIL-ANNULER-ATTEND-LE-MESSAGE-F1).
            .onAction()
            .subscribe(() => {
                giveSeedsBack?.();
                // Waits for the marks if « Annuler » came first; none
                // written (they failed): the titles are back already.
                hidden
                    .then(
                        (undo) => this.data.undoHiddenGlobalRecentItems(undo),
                        () => undefined
                    )
                    .catch(failed);
            });
        // After the toast is open: the failure's message takes its place,
        // and « Annuler » with it.
        hidden.catch(failed);
    }

    private resumeRecentItem(item: GlobalRecentItem): void {
        const navigation = this.data.getRecentItemResumeNavigation(item);
        if (!navigation) {
            return;
        }
        void this.router.navigate(navigation.link, {
            state: navigation.state,
        });
    }

    /**
     * A rejected persistence write leaves the card unchanged, so tell the
     * user instead of failing silently with an unhandled rejection.
     */
    private runContinueWatchingMutation(
        mutation: () => Promise<unknown>
    ): void {
        mutation().catch(() => {
            this.snackBar.open(
                this.t('WORKSPACE.DASHBOARD.ACTION_FAILED'),
                undefined,
                { duration: 5000 }
            );
        });
    }

    private buildNonLiveSeeAllState(
        cards: readonly DashboardRailCard[]
    ): Record<string, unknown> {
        return buildDashboardCollectionViewState(
            cards.some((card) => card.contentType === 'movie')
                ? 'movie'
                : 'series'
        );
    }

    private toRecentCard(item: GlobalRecentItem): DashboardRailCard {
        const position = this.data.getPlaybackPositionForItem(item);
        const watchProgress = playbackProgressPercent(position);
        const episodeBadge = buildDashboardEpisodeBadge(
            item,
            position,
            (key, params) => this.translate.instant(key, params)
        );
        return {
            id: this.recentCardId(item),
            catalogStatus: item.catalogStatus,
            title: item.title,
            // Idea 76, where a new title says « NOUVEAU ».
            posterBadge: this.data.hasNewEpisode(item)
                ? this.translate.instant(
                      'WORKSPACE.DASHBOARD.NEW_EPISODE_BADGE'
                  )
                : null,
            imageUrl: dashboardPosterUrl(item.poster_url),
            icon: this.typeIcon(item.type),
            contentType: item.type,
            titleCountries: this.titleCountries(item.playlist_id, item.type),
            categoryName: this.categoryName(item),
            epgLookupKey: item.epg_lookup_key,
            epgPlaylistId: item.playlist_id,
            liveEpgSourceKey: buildDashboardPortalLiveEpgKey(item),
            link: this.data.getRecentItemLink(item),
            // Default click is detail-only for every card — an in-progress
            // series no longer auto-plays on click (issue #1441); resuming
            // moved to the ⋮ menu below. The hero CTA keeps the resume state.
            state: this.data.getRecentItemDetailNavigationState(item),
            watchProgress,
            episodeBadge,
            // What still separates one card from the next: where in the
            // show, and how much is left — not which provider it came from.
            remainingLabel: dashboardRemainingLabel(position),
            ...(item.type === 'movie' || item.type === 'series'
                ? {
                      actions: buildDashboardContinueWatchingActions({
                          canResume:
                              this.data.getRecentItemResumeNavigation(item) !==
                              null,
                          canMarkWatched:
                              !!position?.durationSeconds &&
                              position.durationSeconds > 0 &&
                              !isPortalPlaybackWatched(position),
                      }),
                  }
                : // A channel watched last: only « Retirer de l'historique »
                  // (Hugo, 17 Nov 2026 at 21:31: « pareil pour direct »).
                  {
                      actions: buildDashboardContinueWatchingActions({
                          canResume: false,
                          canMarkWatched: false,
                      }),
                  }),
        };
    }

    private recentCardId(item: GlobalRecentItem): string {
        return `recent-${item.id}-${item.playlist_id}-${item.viewed_at}`;
    }

    private toFavoriteCard(item: DashboardFavoriteItem): DashboardRailCard {
        return {
            id: `fav-${item.id}-${item.playlist_id}-${item.added_at}`,
            catalogStatus: item.catalogStatus,
            subtitle:
                item.catalogStatus && item.catalogStatus !== 'present'
                    ? this.translate.instant(
                          item.catalogStatus === 'missing'
                              ? 'WORKSPACE.GLOBAL_FAVORITES.CATALOG_MISSING'
                              : 'WORKSPACE.GLOBAL_FAVORITES.CATALOG_UNKNOWN'
                      )
                    : undefined,
            title: item.title,
            imageUrl: dashboardPosterUrl(item.poster_url),
            icon: this.typeIcon(item.type),
            contentType: item.type,
            titleCountries: this.titleCountries(item.playlist_id, item.type),
            categoryName: this.categoryName(item),
            epgLookupKey: item.epg_lookup_key,
            epgPlaylistId: item.playlist_id,
            liveEpgSourceKey: buildDashboardPortalLiveEpgKey(item),
            link: this.data.getGlobalFavoriteLink(item),
            state: this.data.getGlobalFavoriteNavigationState(item),
            favorite: dashboardXtreamFavoriteTarget(item),
        };
    }

    private toRecentlyAddedCards(
        items: DashboardRecentlyAddedItem[]
    ): DashboardRailCard[] {
        const facts = this.recentlyAddedFacts();
        return items
            .slice(0, RAIL_ITEM_LIMIT)
            .map((item) => this.toRecentlyAddedCard(item, facts));
    }

    private toRecentlyAddedCard(
        item: DashboardRecentlyAddedItem,
        facts: {
            known: ReadonlySet<string>;
            now: number;
            showAccount: boolean;
            newLabel: string;
        }
    ): DashboardRailCard {
        return {
            id: `added-${item.id}-${item.playlist_id}-${item.added_at}`,
            title: item.title,
            // "Where was it added" is the one fact that varies per card here,
            // once there is more than one account to tell apart.
            subtitle: facts.showAccount
                ? playlistDisplayLabel(item.playlist_name)
                : undefined,
            posterBadge:
                isNewTitle(item.added_at, facts.now) &&
                !facts.known.has(dashboardTitleKey(item)) &&
                !this.sheetOpened(item)
                    ? facts.newLabel
                    : null,
            imageUrl: dashboardPosterUrl(item.poster_url),
            icon: this.typeIcon(item.type),
            contentType: item.type,
            titleCountries: this.titleCountries(item.playlist_id, item.type),
            categoryName: this.categoryName(item),
            link: this.data.getRecentlyAddedLink(item),
            state: this.data.getRecentlyAddedNavigationState(item),
            favorite: dashboardXtreamFavoriteTarget(item),
        };
    }

    /**
     * Idée 22, C106 A: a film or a series whose sheet was opened on its
     * account is no longer new (`OpenedSheetsService`, as Films and Series).
     */
    private sheetOpened(item: DashboardRecentlyAddedItem): boolean {
        return (
            (item.type === 'movie' || item.type === 'series') &&
            this.openedSheets
                .openedIds(item.playlist_id, item.type)
                .has(String(item.xtream_id))
        );
    }

    /** Every trending card is a library title (C486 B): its sheet opens. */
    private toTrendingCard(item: DashboardTrendingItem): DashboardRailCard {
        return this.toTmdbCard(
            `trending-${item.mediaType}-${item.tmdbId}`,
            item
        );
    }

    private toRecommendationCard(
        item: DashboardRecommendationItem
    ): DashboardRailCard {
        return this.toTmdbCard(`rec-${item.mediaType}-${item.tmdbId}`, item);
    }

    /** A TMDB title found in the library, opening its sheet there. */
    private toTmdbCard(
        id: string,
        item: DashboardTrendingItem | DashboardRecommendationItem
    ): DashboardRailCard {
        return {
            id,
            ...dashboardTmdbCardCatalog(item.title, item.match, {
                titleCountries: this.titleCountries,
                categoryName: this.categoryName,
            }),
            subtitle: dashboardTmdbCardSubtitle(
                item.match.playlistName,
                this.recentlyAddedShowsAccount()
            ),
            imageUrl: item.posterUrl ?? undefined,
            icon: item.mediaType === 'movie' ? 'movie' : 'video_library',
            contentType: item.mediaType === 'movie' ? 'movie' : 'series',
            link: [
                '/workspace/xtreams',
                item.match.playlistId,
                item.match.type === 'movie' ? 'vod' : 'series',
                String(item.match.categoryId),
                String(item.match.xtreamId),
            ],
            // 4-7: the library title its card opens, starred as itself.
            favorite: dashboardXtreamFavoriteTarget({
                id: item.match.xtreamId,
                title: item.match.catalogTitle ?? item.title,
                type: item.match.type,
                playlist_id: item.match.playlistId,
                playlist_name: item.match.playlistName,
                category_id: item.match.categoryId,
                xtream_id: item.match.xtreamId,
                poster_url: item.posterUrl ?? undefined,
                source: 'xtream',
            }),
        };
    }

    private typeIcon(type: 'live' | 'movie' | 'series'): string {
        if (type === 'live') return 'live_tv';
        if (type === 'movie') return 'movie';
        return 'video_library';
    }

    private t(key: string): string {
        return this.translate.instant(key);
    }
}
