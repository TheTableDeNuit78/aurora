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
    SimilarRailComponent,
    VodMoreMenuComponent,
    openingEpisodeViewMode,
} from '@iptvnator/ui/components';
import {
    registerContentMetadataBackfill,
    xtreamDetailContentMetadata,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { detailYearLabel } from '@iptvnator/portal/shared/util';
import {
    buildUpNextRailItems,
    leaveSheet,
    type PlaybackFallbackRequest,
    PortalInlinePlayerComponent,
    type UpNextRailItem,
} from '@iptvnator/ui/playback';
import {
    TmdbEnrichedCastMember,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { createSheetFavoriteTeller } from '../vod-details/sheet-favorite-told';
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
import { probeOpenedSeriesForMutedList } from './serial-details-muted-probe';
import { injectTitleFailureCheck } from '../xtream-failed-title-check';
import { ownSeriesSelection } from './serial-own-selection';
import { providerEpisodes } from '@iptvnator/shared/tmdb';

@Component({
    selector: 'app-serial-details',
    templateUrl: './serial-details.component.html',
    styleUrls: [
        '../../../../../../ui/components/src/lib/styles/detail-view.scss',
    ],
    styles: [
        `
            :host {
                display: block;
                width: 100%;
                height: 100%;
                min-height: 0;
            }

            /* While the series loads, the rows the real sheet puts above
               its episodes keep their room, empty: the seasons' row (the
               text tabs of season-tabs.component.scss: 8 + 14 × 1.3 + 8)
               and the buttons' row (.season-actions of
               season-container.component.scss: a detail-action-button,
               8 + 21 + 8 and its 1 px borders, 12 px under the seasons and
               14 px above the list). A season's synopsis cannot be known
               before the series: it still pushes the list down. Above
               them, the « Chercher un épisode » field's box (idea 23,
               .episode-search of season-container.component.scss: 39 px —
               8 + 14 × 1.5 + 8 and its 1 px borders —, 8 px above, 24
               below), or every row below it jumps when the field arrives. */
            .episodes-skeleton__search {
                display: block;
                max-width: 320px;
                height: 39px;
                margin: 8px 0 24px;
            }

            .episodes-skeleton__seasons {
                display: block;
                height: calc(16px + 14px * 1.3);
            }

            .episodes-skeleton__actions {
                display: block;
                height: 39px;
                margin: 12px 0 14px;
            }
        `,
    ],
    providers: [
        SerialDetailsPlaybackService,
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
        MetaChipComponent,
        NextEpisodeLineComponent,
        NgTemplateOutlet,
        PortalDetailShellComponent,
        PortalInlinePlayerComponent,
        SeasonContainerComponent,
        SheetCategoryLineComponent,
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
    readonly providerOnly = this.routeState.providerOnly;
    /** C228 d: « Sur la télé » in an episode's « ⋯ » menu, desktop app only. */
    readonly tv = inject(SerialDetailsTvCastService);
    readonly tvCast = this.tv.tvCast;

    // Episode playback state, re-exposed for the template.
    readonly inlinePlayback = this.playback.inlinePlayback;
    /** C425 B: an episode's failure asks the provider; the series' ⚠ follows. */
    readonly titleFailure = injectTitleFailureCheck(this.inlinePlayback);
    readonly episodePlaybackPositions = this.playback.episodePlaybackPositions;
    readonly openingEpisodeId = this.playback.openingEpisodeId;
    readonly seasonWatchBatchRunning = this.playback.seasonWatchBatchRunning;
    readonly activeEpisodeId = this.playback.activeEpisodeId;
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
        buildUpNextRailItems({
            episodesBySeason: this.selectedItem()?.episodes,
            currentEpisodeId: this.playback.inlineEpisodeState()?.episode.id,
            playbackPositions: this.episodePlaybackPositions(),
        })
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
        this.similar.bind({
            selectedItem: this.selectedItem,
            leaveOut: this.creator.bind({ selectedItem: this.selectedItem }),
        });
        this.seasons.bind({
            selectedItem: this.selectedItem,
            detailSeasonKey: this.shownSeasonKey,
        });
        probeOpenedSeriesForMutedList({
            selectedItem: this.selectedItem,
            shownSeason: this.shownSeasonKey,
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
            playbackActive: computed(
                () =>
                    this.inlinePlayback() !== null ||
                    this.playback.forcedLaunchPending() ||
                    this.playback.openingEpisodeId() !== null ||
                    this.playback.activeEpisodeId() !== null
            ),
            startPending: this.playback.forcedLaunchPending,
            pageToken: () => this.playback.pageToken(),
            resetProgress: () => this.resetProgress(),
            openEpisodeExternally: (episode, player) =>
                this.playback.playEpisode(episode, player),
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

    onSeasonSelected(seasonKey: string): void {
        this.seasons.select(seasonKey);
    }

    playEpisode(episode: XtreamSerieEpisode): void {
        this.playback.playEpisode(episode);
    }

    playEpisodeFromStart(episode: XtreamSerieEpisode): void {
        this.playback.playEpisode(episode, undefined, true);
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

    handleInlineTimeUpdate(event: {
        currentTime: number;
        duration: number;
    }): void {
        this.titleFailure.playing(event);
        this.playback.handleInlineTimeUpdate(event);
    }

    handleExternalFallbackRequest(request: PlaybackFallbackRequest): void {
        this.playback.handleExternalFallbackRequest(request);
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
                xtreamDetailContentMetadata(this.selectedItem()?.info) ??
                    undefined
            )
        );
    }

    goBack(): void {
        leaveSheet(this.navigation, this.playback);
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
}
