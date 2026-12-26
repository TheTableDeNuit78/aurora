import type { TmdbMatchContext } from '@iptvnator/services';
import {
    Component,
    computed,
    effect,
    inject,
    OnDestroy,
    signal,
    ChangeDetectionStrategy,
    untracked,
    viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MatIcon } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    AgeRatingChipComponent,
    CastCrewRowComponent,
    DetailActionButtonComponent,
    DetailSectionHeaderComponent,
    DetailTagsTemplateDirective,
    DetailTitleSuffixTemplateDirective,
    EpisodeSkeletonComponent,
    MetaChipComponent,
    NextEpisodeLineComponent,
    PortalDetailShellComponent,
    SeasonContainerComponent,
    SeasonContainerPlaybackToggleRequest,
    SeasonContainerSeasonPlaybackToggleRequest,
    SeasonContainerSeriesPlaybackToggleRequest,
    SheetPrefetchDirective,
    SimilarRailComponent,
    VodMoreMenuComponent,
    openingEpisodeViewMode,
} from '@iptvnator/ui/components';
import {
    registerContentMetadataBackfill,
    xtreamSheetIdentity,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { detailYearLabel } from '@iptvnator/portal/shared/util';
import {
    buildUpNextRailItems,
    leaveSheet,
    PortalInlinePlayerComponent,
    type UpNextRailItem,
} from '@iptvnator/ui/playback';
import {
    phoneSaysCopied,
    ResolvedPortalPlayback,
    TmdbEnrichedCastMember,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { PcFilmChipComponent } from '../pc-film-chip.component';
import { askPlaceAhead } from '../account-full/ask-place-ahead';
import { createSheetFavoriteTeller } from '../vod-details/sheet-favorite-told';
import { createSerialDetailRetry } from '../vod-details/vod-details-retry';
import { watchDetailFailure } from '../detail-failure-watch';
import { SheetCategoryLineComponent } from '../sheet-category-line.component';
import { injectXtreamDetailNavigation } from '../xtream-detail-navigation';
import {
    SerialDetailsPlaybackService,
    type XtreamSerieDetailsView,
} from './serial-details-playback.service';
import { SerialDetailsRouteService } from './serial-details-route.service';
import { SerialDetailsSeasonWatchService } from './serial-details-season-watch.service';
import { SerialDetailsTvCastService } from './serial-details-tv-cast.service';
import { SerialDetailsSeasonsService } from './serial-details-seasons.service';
import { SerialDetailsSimilarService } from './serial-details-similar.service';
import { SerialDetailsCreatorService } from './serial-details-creator.service';
import { createSerialPlaybackSessionKey } from './serial-playback-session-key';
import { SerialDetailsHeroPresenter } from './serial-details-hero.presenter';
import { SerialDetailsMenuService } from './serial-details-menu.service';
import { SerialDetailsDownloadAdapterService } from './serial-details-download-adapter.service';
import { injectTitleFailureCheck } from '../xtream-failed-title-check';
import { EPISODE_PLAYER_DISK } from './episode-player-disk';
import { ownSeriesSelection } from './serial-own-selection';
import { createSheetTitleLists } from '../xtream-title-lists';
import { providerEpisodes } from '@iptvnator/shared/tmdb';

const f4 = globalThis as { __f4e?: number; __f4t?: Record<string, number> };
function f4Temps<T>(quoi: string, faire: () => T): T {
    const debut = performance.now();
    const rendu = faire();
    const t = (f4.__f4t ??= {});
    t[quoi] = (t[quoi] ?? 0) + performance.now() - debut;
    return rendu;
}

@Component({
    selector: 'app-serial-details',
    templateUrl: './serial-details.component.html',
    styleUrls: [
        '../../../../../../ui/components/src/lib/styles/detail-view.scss',
        './serial-details.component.scss',
    ],
    providers: [
        SerialDetailsPlaybackService,
        EPISODE_PLAYER_DISK,
        SerialDetailsTvCastService,
        SerialDetailsRouteService,
        SerialDetailsSeasonWatchService,
        SerialDetailsSeasonsService,
        SerialDetailsSimilarService,
        SerialDetailsCreatorService,
        SerialDetailsHeroPresenter,
        SerialDetailsMenuService,
        SerialDetailsDownloadAdapterService,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        AgeRatingChipComponent,
        CastCrewRowComponent,
        DetailActionButtonComponent,
        DetailSectionHeaderComponent,
        DetailTagsTemplateDirective,
        DetailTitleSuffixTemplateDirective,
        EpisodeSkeletonComponent,
        MatIcon,
        MetaChipComponent,
        NextEpisodeLineComponent,
        NgTemplateOutlet,
        PcFilmChipComponent,
        PortalDetailShellComponent,
        PortalInlinePlayerComponent,
        SeasonContainerComponent,
        SheetCategoryLineComponent,
        SheetPrefetchDirective,
        SimilarRailComponent,
        TranslatePipe,
        VodMoreMenuComponent,
    ],
})
export class SerialDetailsComponent implements OnDestroy {
    private readonly route = inject(ActivatedRoute);
    private readonly navigation = injectXtreamDetailNavigation('tv');

    private readonly xtreamStore = inject(XtreamStore);
    private readonly favoriteTeller = createSheetFavoriteTeller();
    private readonly playback = inject(SerialDetailsPlaybackService);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translateService = inject(TranslateService);

    readonly heroPresenter = inject(SerialDetailsHeroPresenter);
    readonly menu = inject(SerialDetailsMenuService);
    readonly seasonContainer =
        viewChild<SeasonContainerComponent>('seasonContainer');
    /** The season key the episode list shows, once it picked one. */
    private readonly shownSeasonKey = computed(
        () => this.seasonContainer()?.selectedSeason() ?? null
    );

    readonly selectedItem = signal<XtreamSerieDetailsView | null>(null);
    readonly tmdbMatch = computed<TmdbMatchContext | null>(() => {
        const item = this.selectedItem();
        const playlistId = this.currentPlaylistId();
        if (!item?.series_id || !playlistId) return null;
        return {
            identity: {
                provider: 'xtream',
                playlistId,
                mediaType: 'tv',
                itemId: String(item.series_id),
                // C204 d: the list's name, the card's — every copy's choice.
                title: item.info.name,
            },
            title: item.info.name,
            tmdbId: item.info.tmdb_id,
        };
    });
    readonly selectedContentType = this.xtreamStore.selectedContentType;
    readonly isFavorite = this.xtreamStore.isFavorite;
    readonly isLoadingDetails = this.xtreamStore.isLoadingDetails;
    /** Idea 9: the provider's furthest episode, for « Prochain épisode ». */
    readonly providerEpisodeState = computed(() =>
        providerEpisodes(this.selectedItem()?.episodes)
    );
    readonly detailsError = this.xtreamStore.detailsError;
    readonly currentPlaylistId = signal('');
    private readonly downloadAdapter = inject(
        SerialDetailsDownloadAdapterService
    );
    readonly episodeDownloadAdapter = this.downloadAdapter.adapter;
    private readonly routeState = inject(SerialDetailsRouteService);
    private readonly routeParams = this.routeState.params;
    /** Idea 122: « Liste ». */
    readonly titleLists = createSheetTitleLists('series', () => ({
        id: this.routeParams()['serialId'],
        names: [this.selectedItem()?.info?.name],
        posters: [this.selectedItem()?.info?.cover],
    }));
    /** C487 C: « Réessayer » of a series whose detail did not come. */
    readonly detailRetry = createSerialDetailRetry({
        store: this.xtreamStore,
        serialId: () => String(this.routeParams()['serialId'] ?? ''),
        categoryId: () => Number(this.routeParams()['categoryId']),
    });
    /**
     * C487 C (3R-FICHE-HORS-LIGNE-F5): why the detail did not come, where
     * the episodes go, and asked again by itself.
     */
    readonly detailFailure = watchDetailFailure(
        this.xtreamStore,
        this.detailRetry
    );
    readonly providerOnly = this.routeState.providerOnly;
    /** C228 d: « Sur la télé » in an episode's « ⋯ » menu, desktop app only. */
    readonly tv = inject(SerialDetailsTvCastService);
    readonly tvCast = this.tv.tvCast;

    // Episode playback state, re-exposed for the template.
    readonly inlinePlayback = this.playback.inlinePlayback;
    /** C425 B: an episode's failure asks the provider; its silence is told. */
    readonly titleFailure = injectTitleFailureCheck(this.inlinePlayback);
    /** 3R-EPISODE-ROND-DEMARRAGE-F4: the episode whose start waits, spinning on its row. */
    readonly startingEpisodeId = this.playback.startingEpisodeId;
    readonly episodePlaybackPositions = this.playback.episodePlaybackPositions;
    readonly episodePositionsRead = this.playback.episodePositionsRead;
    readonly seasonWatchBatchRunning = this.playback.seasonWatchBatchRunning;
    readonly quickStartAction = this.playback.quickStartAction;
    readonly inlineEpisodeMetadata = this.playback.inlineEpisodeMetadata;
    readonly inlineSeriesNavigation = this.playback.inlineSeriesNavigation;
    readonly playbackSessionKey = computed(() =>
        createSerialPlaybackSessionKey(
            this.xtreamStore.currentPlaylist()?.id,
            this.routeParams()['serialId'],
            this.playback.inlinePlaybackSessionEpisodeState()
        )
    );
    /** "Up Next" rail entries for the inline player (series only). */
    readonly upNextEpisodes = computed<UpNextRailItem[]>(() =>
        f4Temps('la colonne À suivre', () => buildUpNextRailItems({
            episodesBySeason: this.selectedItem()?.episodes,
            currentEpisodeId: this.playback.inlineEpisodeState()?.episode.id,
            playbackPositions: this.episodePlaybackPositions(),
            // The sheet's name and the provider's, as the player takes them.
            seriesTitle: this.heroPresenter.hero.title(),
            seriesProviderName: this.selectedItem()?.info?.name,
        }))
    );

    /** The "Similar" rail: catalog matches plus cross-portal matches */
    private readonly similar = inject(SerialDetailsSimilarService);
    /** 3B-SAGA-SERIES: « Du même créateur — {nom} », above it. */
    readonly creator = inject(SerialDetailsCreatorService);

    /**
     * Season descriptions and posters, and the selected season's enrichment.
     * Injected after the other services that register effects: its enrichment
     * effect then runs after theirs and before the constructor's.
     */
    private readonly seasons = inject(SerialDetailsSeasonsService);
    readonly seasonDescriptions = this.seasons.descriptions;
    readonly seasonPosters = this.seasons.posters;
    readonly seasonMetadataLoading = this.seasons.metadataLoading;
    /** Layout of the loading shell's episode placeholders (a list on a phone). */
    readonly savedEpisodeViewMode = openingEpisodeViewMode();

    constructor() {
        this.playback.bind({ selectedItem: this.selectedItem });
        askPlaceAhead({
            playlist: this.xtreamStore.currentPlaylist,
            startable: computed(() => !!this.quickStartAction()),
        });
        this.similar.bind({
            selectedItem: this.selectedItem,
            leaveOut: this.creator.bind({ selectedItem: this.selectedItem }),
        });
        this.seasons.bind({
            selectedItem: this.selectedItem,
            detailSeasonKey: this.shownSeasonKey,
        });
        this.downloadAdapter.bind(this.selectedItem);
        this.heroPresenter.bind({
            selectedItem: this.selectedItem,
            quickStart: this.quickStartAction,
            yearLabel: detailYearLabel,
            similarItems: this.similar.similarItems,
            similarInPortals: this.similar.similarInPortals,
            openSimilar: (item) => this.navigation.openSimilar(item),
            openSimilarInPortals: (item) =>
                this.navigation.openSimilarInPortals(item),
            categoryName: this.menu.categoryName,
            serialId: () => this.routeParams()['serialId'],
        });
        this.menu.bind({
            selectedItem: this.selectedItem,
            quickStart: this.quickStartAction,
            seasonContainer: this.seasonContainer,
            categoryId: computed(() =>
                String(this.routeParams()['categoryId'] ?? '')
            ),
            episodePositions: this.episodePlaybackPositions,
            playbackActive: computed(() => this.inlinePlayback() !== null),
            resetProgress: () => this.resetProgress(),
        });

        effect(() => {
            const serialId = this.routeParams()['serialId'];
            this.selectedItem.set(
                ownSeriesSelection(
                    this.xtreamStore.selectedItem(),
                    untracked(this.selectedItem),
                    serialId
                )
            );
        });

        effect(() => {
            const playlist = this.xtreamStore.currentPlaylist();
            this.currentPlaylistId.set(playlist?.id ?? '');
        });

        // Initializes on first render and RE-initializes when the route
        // params change while the component is reused (Similar rail).
        effect(() => this.routeState.loadAddressedSeries());

        registerContentMetadataBackfill({
            store: this.xtreamStore,
            contentType: 'series',
            playlistId: () => this.currentPlaylistId(),
            xtreamId: () => Number(this.selectedItem()?.series_id ?? 0),
            info: () => this.selectedItem()?.info,
            listTitle: () => this.selectedItem()?.info?.name,
        });
    }

    ngOnDestroy(): void {
        this.xtreamStore.cancelDetailsRequest();
        this.playback.closeInlinePlayer();
        this.xtreamStore.setSelectedItem(null);
    }

    /** Clears every saved episode position of the series. */
    resetProgress(): Promise<void> {
        const request =
            this.seasonContainer()?.watchPresenter.buildResetRequest();
        return request
            ? this.playback.handleWatchToggleRequested(request, 'series')
            : Promise.resolve();
    }

    openActor(member: TmdbEnrichedCastMember): void {
        // A5: the actor page keeps this series behind it (« D'où tu viens »).
        this.navigation.openActor(member, this.tmdbMatch()?.tmdbId);
    }

    prefetchActor(member: TmdbEnrichedCastMember): void {
        this.navigation.prefetchActor(member);
    }

    prefetchSeason(seasonKey: string): void {
        this.seasons.prepare(seasonKey);
    }

    onSeasonSelected(seasonKey: string): void {
        this.seasons.select(seasonKey);
    }

    playEpisode(episode: XtreamSerieEpisode): void {
        this.playback.playEpisode(episode);
    }

    playEpisodeFromStart(episode: XtreamSerieEpisode): void {
        this.playback.playEpisode(episode, true);
    }

    /** Hugo's click on « Sur la télé »: this episode, then the next ones. */
    castEpisode(episode: XtreamSerieEpisode): void {
        void this.tv.castEpisode(episode);
    }

    playQuickStartEpisode(): void {
        this.playback.playQuickStartEpisode();
    }

    playPreviousEpisode(): void {
        this.playback.playPreviousEpisode();
    }

    playNextEpisode(): void {
        this.playback.playNextEpisode();
    }

    playUpNextEpisode(item: UpNextRailItem): void {
        this.playback.playEpisode(item.episode as XtreamSerieEpisode);
    }

    handleInlinePlaybackEnded(): void {
        this.playback.handleInlinePlaybackEnded();
    }

    closeInlinePlayer(): void {
        this.playback.closeInlinePlayer();
    }

    /** A function of its own: the player's `hearTime` is handed it. */
    readonly handleInlineTimeUpdate = (event: {
        currentTime: number;
        duration: number;
    }): void => {
        this.titleFailure.playing(event);
        this.playback.handleInlineTimeUpdate(event);
    };

    /** Its first picture ends the start shown on its row. */
    handleInlinePlaybackStarted(playback: ResolvedPortalPlayback): void {
        this.playback.handleInlinePlaybackStarted(playback);
    }

    /** C425 B asks the provider; a start still shown on its row ends. */
    handleInlinePlaybackFailed(): void {
        this.titleFailure.failed();
        this.playback.handleInlinePlaybackFailed();
    }

    handlePlaybackToggleRequested(
        request: SeasonContainerPlaybackToggleRequest
    ): Promise<void> {
        return this.playback.handlePlaybackToggleRequested(request);
    }

    handleSeasonPlaybackToggleRequested(
        request: SeasonContainerSeasonPlaybackToggleRequest
    ): Promise<void> {
        return this.playback.handleWatchToggleRequested(request, 'season');
    }

    handleSeriesPlaybackToggleRequested(
        request: SeasonContainerSeriesPlaybackToggleRequest
    ): Promise<void> {
        return this.playback.handleWatchToggleRequested(request, 'series');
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
                this.route.snapshot.params['serialId'],
                playlist.id,
                'series',
                this.selectedItem()?.info?.backdrop_path?.[0],
                xtreamSheetIdentity(
                    this.selectedItem()?.info,
                    this.selectedItem()?.info?.name
                )
            )
        );
    }

    goBack(): void {
        leaveSheet(this.navigation, this.playback);
    }

    showCopyNotification(): void {
        if (phoneSaysCopied()) return;
        this.snackBar.open(
            this.translateService.instant('PORTALS.STREAM_URL_COPIED'),
            undefined,
            {
                duration: 2000,
            }
        );
    }
}
