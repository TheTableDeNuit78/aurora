import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    untracked,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    normalizeSeriesStatus,
    playsInApp,
    seriesStatusLabelKey,
} from '@iptvnator/shared/interfaces';
import {
    DownloadsService,
    FailedUntilBack,
    injectByteSizeText,
    keptImage,
    SettingsStore,
    downloadsOnPhone,
} from '@iptvnator/services';
import { provideWorkspaceSheetPrefetch } from '@iptvnator/portal/xtream/data-access';
import {
    CastCrewRowComponent,
    DetailActionButtonComponent,
    DetailActionsTemplateDirective,
    DetailCreditsComponent,
    DetailMetaTemplateDirective,
    DetailTagsTemplateDirective,
    MetaChipComponent,
    PortalDetailShellComponent,
    scrollToCastCrewRow,
    SheetPrefetchDirective,
    VodMoreMenuComponent,
} from '@iptvnator/ui/components';
import { PortalInlinePlayerComponent } from '@iptvnator/ui/playback';
import type { DownloadFileActionType } from '../download-actions';
import { DownloadLibraryNavigationService } from '../download-library-navigation.service';
import { DownloadManagerActionsService } from '../download-manager-actions.service';
import { PcLibraryBetterButtonComponent } from '../pc-library/pc-library-better-button.component';
import { PcLibrarySagaRowComponent } from '../pc-library/pc-library-saga-row.component';
import {
    buildDownloadOfflineDetail,
    type DownloadOfflineEpisode,
    type DownloadOfflineSeason,
} from './download-offline-detail.viewmodel';
import {
    boundedOfflinePeople,
    offlineDetailRepresentative,
    offlineDurationLabel,
    offlineEpisodeCoordinate,
    offlineEpisodeCount,
    offlineEpisodeName,
    offlineEpisodePlot,
    offlineFileByteCount,
    offlineMetadataResolutionKey,
    offlineMovieMenu,
    offlinePeopleAsCast,
    offlinePositiveFinite,
    offlineRatingLabel,
    offlineSeasonTestId,
    offlineStillNumber,
    type OfflineDetailItem,
} from './download-offline-detail.presentation';
import { DownloadOfflineMetadataResolutionService } from './download-offline-metadata-resolution.service';
import { DownloadOfflineRouteNavigationService } from './download-offline-route-navigation.service';
import { DownloadOfflineFileCoordinatorService } from './download-offline-file-coordinator.service';
import {
    DownloadOfflinePlaybackService,
    playOfflineOnArrival,
} from './download-offline-playback.service';
import { DownloadOfflineProviderCoordinatorService } from './download-offline-provider-coordinator.service';
import { createDownloadOfflineRouteContext } from './download-offline-route-context';
import { DownloadOfflineSeasonSelectionService } from './download-offline-season-selection.service';
import { injectOfflineHeading } from './offline-heading';
import { injectOfflineQuality } from './offline-quality';

@Component({
    selector: 'app-download-offline-detail',
    imports: [
        CastCrewRowComponent,
        DetailActionButtonComponent,
        DetailActionsTemplateDirective,
        DetailCreditsComponent,
        DetailMetaTemplateDirective,
        DetailTagsTemplateDirective,
        MetaChipComponent,
        MatIconModule,
        MatMenuModule,
        MatTooltipModule,
        PcLibraryBetterButtonComponent,
        PcLibrarySagaRowComponent,
        PortalDetailShellComponent,
        PortalInlinePlayerComponent,
        SheetPrefetchDirective,
        TranslatePipe,
        VodMoreMenuComponent,
    ],
    templateUrl: './download-offline-detail.component.html',
    styleUrls: [
        '../../../../../../ui/components/src/lib/styles/detail-view.scss',
        './download-offline-detail.component.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [
        DownloadLibraryNavigationService,
        DownloadManagerActionsService,
        DownloadOfflineFileCoordinatorService,
        DownloadOfflineMetadataResolutionService,
        DownloadOfflinePlaybackService,
        DownloadOfflineProviderCoordinatorService,
        DownloadOfflineRouteNavigationService,
        DownloadOfflineSeasonSelectionService,
        provideWorkspaceSheetPrefetch(),
    ],
})
export class DownloadOfflineDetailComponent {
    private readonly route = inject(ActivatedRoute);
    private readonly downloadsService = inject(DownloadsService);
    private readonly settings = inject(SettingsStore);
    private readonly actions = inject(DownloadManagerActionsService);
    private readonly metadataResolution = inject(
        DownloadOfflineMetadataResolutionService
    );
    private readonly routeNavigation = inject(
        DownloadOfflineRouteNavigationService
    );
    private readonly fileCoordinator = inject(
        DownloadOfflineFileCoordinatorService
    );
    private readonly providerCoordinator = inject(
        DownloadOfflineProviderCoordinatorService
    );
    private readonly seasonSelection = inject(
        DownloadOfflineSeasonSelectionService
    );

    /** Idea 130: its file in the app's own player, in the sheet itself. */
    readonly player = inject(DownloadOfflinePlaybackService);
    private readonly sizeText = injectByteSizeText();

    readonly pendingIds = this.actions.pendingIds;
    readonly routeContext = createDownloadOfflineRouteContext(this.route);
    readonly downloadId = computed(() => this.routeContext().downloadId);
    readonly detail = computed(() => {
        const downloadId = this.downloadId();
        return downloadId === undefined
            ? undefined
            : buildDownloadOfflineDetail({
                  downloadId,
                  downloads: this.downloadsService.downloads(),
              });
    });
    readonly metadataResolutionKey = computed(() =>
        offlineMetadataResolutionKey(
            this.detail(),
            this.downloadId(),
            this.settings.language()
        )
    );
    readonly currentItem = computed(() =>
        offlineDetailRepresentative(this.detail())
    );
    readonly providerItem = computed(() => {
        const item = this.currentItem();
        const snapshot = this.detail()?.snapshot;
        return item && snapshot
            ? { ...item, metadataSnapshot: snapshot }
            : item;
    });
    readonly selectedRow = computed(() =>
        this.downloadsService
            .downloads()
            .find(({ id }) => id === this.downloadId())
    );
    /** What its account and TMDB say of it, once both have answered. */
    private readonly resolvedMetadata = computed(() => {
        const { key, snapshot } = this.metadataResolution.resolution();
        return key === this.metadataResolutionKey() ? snapshot : undefined;
    });
    readonly metadata = computed(() => {
        const detail = this.detail();
        return detail && (this.resolvedMetadata() ?? detail.snapshot);
    });
    /** The title and its language, written as on the title's own sheet. */
    readonly heading = injectOfflineHeading(
        this.metadata,
        this.currentItem,
        computed(() => this.detail()?.kind)
    );
    readonly title = computed(() => this.heading().title ?? '');
    /** « Terminée »; a word Aurora does not know is not shown, as there. */
    readonly statusKey = computed(() => {
        const status = normalizeSeriesStatus(this.metadata()?.status);
        return status && seriesStatusLabelKey(status);
    });
    readonly description = computed(() => this.metadata()?.plot?.trim());
    readonly posterUrl = computed(() =>
        this.keptOr(
            this.metadata()?.posterUrl?.trim() ||
                this.currentItem()?.posterUrl?.trim()
        )
    );
    readonly backdropUrl = computed(() =>
        this.keptOr(this.metadata()?.backdropUrl?.trim())
    );
    readonly genres = computed(() =>
        (this.metadata()?.genres ?? [])
            .map((genre) => genre.trim())
            .filter(Boolean)
            .slice(0, 5)
    );
    readonly cast = computed(() => boundedOfflinePeople(this.metadata()?.cast));
    readonly creators = computed(() =>
        boundedOfflinePeople(this.metadata()?.creators)
    );
    readonly castMembers = computed(() => offlinePeopleAsCast(this.cast()));
    readonly creatorMembers = computed(() =>
        offlinePeopleAsCast(this.creators())
    );
    readonly castNames = computed(() =>
        this.cast().map((person) => person.name)
    );
    readonly creatorNames = computed(() =>
        this.creators().map((person) => person.name)
    );
    /** The hero decides its layout once per download, not per title: two downloads can share one. */
    readonly heroKey = computed(() => {
        const downloadId = this.downloadId();
        return downloadId === undefined ? null : `download:${downloadId}`;
    });
    readonly providerState = this.providerCoordinator.state;
    readonly canOpenInPortal = computed(
        () => this.providerState().status === 'available'
    );
    readonly providerLoading = computed(
        () => this.providerState().status === 'loading'
    );
    readonly providerPending = computed(
        () => this.providerState().status === 'opening'
    );
    readonly providerUnavailable = computed(
        () => this.providerState().status === 'unavailable'
    );
    readonly showLoading = computed(
        () =>
            !this.detail() &&
            (!this.downloadsService.hasLoadedDownloads() ||
                this.downloadsService.isLoadingDownloads())
    );
    readonly showNotFound = computed(
        () =>
            !this.detail() &&
            !this.showLoading() &&
            (!this.selectedRow() || this.selectedRow()?.status !== 'completed')
    );
    readonly redirectFailed = computed(() =>
        this.fileCoordinator.isRedirectFailed(this.routeContext())
    );
    readonly seasons = computed(() => {
        const detail = this.detail();
        return detail?.kind === 'series' ? detail.seasons : [];
    });
    readonly selectedSeason = computed(() =>
        this.seasonSelection.selected(this.routeContext(), this.seasons())
    );
    readonly count = computed(() => offlineEpisodeCount(this.selectedSeason()));
    readonly filmQuality = injectOfflineQuality(
        this.detail,
        this.resolvedMetadata
    );
    readonly movieFileSize = computed(() => {
        const detail = this.detail();
        return detail?.kind === 'movie'
            ? this.formatItemBytes(detail.item)
            : undefined;
    });
    readonly movieMenu = computed(() => {
        const detail = this.detail();
        return detail?.kind === 'movie'
            ? offlineMovieMenu(detail.item, this.isPending(detail.item))
            : [];
    });
    readonly durationLabel = computed(() =>
        offlineDurationLabel(this.metadata()?.durationMinutes)
    );
    readonly ratingLabel = computed(() =>
        offlineRatingLabel(this.metadata()?.rating)
    );
    readonly playsInApp = playsInApp;
    /** No folder, no other player, no recycle bin there. */
    protected readonly onPhone = downloadsOnPhone();
    readonly seasonTestId = offlineSeasonTestId;
    readonly episodeCoordinate = offlineEpisodeCoordinate;
    readonly episodeName = offlineEpisodeName;
    readonly episodePlot = offlineEpisodePlot;
    readonly stillNumber = offlineStillNumber;
    readonly positiveFinite = offlinePositiveFinite;
    readonly scrollToCast = scrollToCastCrewRow;
    /** Images that failed to load (no Internet): the next one is tried. */
    private readonly failedStills = new FailedUntilBack();

    constructor() {
        void this.downloadsService.loadDownloads();
        this.metadataResolution.connect(
            this.metadataResolutionKey,
            this.detail
        );
        this.providerCoordinator.connect(this.routeContext, this.providerItem);
        this.seasonSelection.connect(this.routeContext, this.seasons);
        this.fileCoordinator.connect({
            detail: this.detail,
            hasLoaded: this.downloadsService.hasLoadedDownloads,
            isLoading: this.downloadsService.isLoadingDownloads,
            route: this.routeContext,
            selectedRow: this.selectedRow,
        });
        this.player.bind({
            posterUrl: this.posterUrl,
            seasons: this.seasons,
            title: this.title,
        });
        effect(() => {
            this.downloadId();
            untracked(() => this.player.close());
        });
        playOfflineOnArrival(
            () => (this.detail() ? this.selectedRow() : null),
            (item) => void this.runFileAction('play', item)
        );
    }

    selectSeason(season: DownloadOfflineSeason): void {
        this.seasonSelection.select(this.routeContext(), season);
    }

    isSelectedSeason(season: DownloadOfflineSeason): boolean {
        return this.selectedSeason() === season;
    }

    /** « 1 épisode téléchargé » / « N épisodes téléchargés », like `episodeCountKey` of the library. */
    downloadedEpisodesKey(count: number): string {
        return count === 1
            ? 'DOWNLOADS.OFFLINE_DETAIL.DOWNLOADED_EPISODES_ONE'
            : 'DOWNLOADS.OFFLINE_DETAIL.DOWNLOADED_EPISODES_OTHER';
    }

    seasonTabId(season: DownloadOfflineSeason): string {
        return this.seasonSelection.tabId(season);
    }

    seasonTabIndex(season: DownloadOfflineSeason): number {
        return this.isSelectedSeason(season) ? 0 : -1;
    }

    onSeasonKeydown(event: KeyboardEvent, index: number): void {
        this.seasonSelection.handleKeydown(
            event,
            index,
            this.routeContext(),
            this.seasons()
        );
    }

    /** The episode's image, else the series' poster, else none: its number. */
    episodeStill(episode: DownloadOfflineEpisode): string | null {
        const failed = this.failedStills.now();
        const still = episode.episodeMetadata?.stillUrl?.trim();
        return (
            [this.keptOr(still), still, this.posterUrl()].find(
                (url): url is string => !!url && !failed.has(url)
            ) ?? null
        );
    }

    /** The picture kept on this PC (idea 138), else its address. */
    private keptOr(url: string | undefined): string | undefined {
        return keptImage(this.downloadsService.downloads(), url) ?? url;
    }

    onStillError(url: string): void {
        this.failedStills.add(url);
    }

    isPending(item: OfflineDetailItem): boolean {
        return this.pendingIds().has(item.id);
    }

    /** « 2 Ko » in French, not IPTVnator's fixed « 2 KB ». */
    formatItemBytes(item: OfflineDetailItem): string | undefined {
        const bytes = offlineFileByteCount(item);
        return bytes === undefined ? undefined : this.sizeText(bytes);
    }

    async runFileAction(
        type: DownloadFileActionType,
        item: OfflineDetailItem
    ): Promise<void> {
        await this.fileCoordinator.runFileAction(type, item, this.routeContext);
    }

    async playEpisode(item: OfflineDetailItem | null): Promise<void> {
        if (item) await this.runFileAction('play', item);
    }

    askPortalAhead(urgent: boolean): void {
        this.providerCoordinator.askAhead(this.providerItem(), urgent);
    }

    async viewInPortal(): Promise<void> {
        const result = await this.providerCoordinator.open(
            this.routeContext(),
            this.providerItem()
        );
        if (result === 'failed') {
            this.actions.showActionError();
        }
    }

    goBack(): void {
        this.routeNavigation.back();
    }

    async retryRedirect(): Promise<void> {
        await this.fileCoordinator.retry(this.routeContext());
    }
}
