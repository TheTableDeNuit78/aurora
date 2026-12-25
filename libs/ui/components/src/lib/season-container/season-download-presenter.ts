import {
    Injectable,
    type Signal,
    computed,
    inject,
    signal,
} from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import {
    EPISODE_DOWNLOAD_SUBMISSIONS,
    SeasonDownloadCoordinator,
    type EpisodeDownloadCandidate,
    type SeasonDownloadResult,
} from '@iptvnator/portal/shared/data-access';
import {
    batchFileBytes,
    episodeFileBytes,
    isEpisodeDownloadEligible,
} from '@iptvnator/portal/shared/util';
import { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import {
    DownloadsService,
    injectByteSizeText,
    type DownloadItem,
} from '@iptvnator/services';
import type { SeriesDownloadMenuExtras } from '../detail-ui/series-download-menu';
import {
    EPISODE_DOWNLOAD_ACTIONS,
    EPISODE_DOWNLOAD_STATES,
    type EpisodeDownloadPresentation,
} from './episode-download-presentation';
import { SeasonDiskActions } from './season-disk-actions';
import { SeasonPcDownloads } from './season-pc-downloads';
import { SeriesDownload, type SeriesDownloadSources } from './series-download';

export { EPISODE_DOWNLOAD_ACTIONS };
export type { EpisodeDownloadPresentation };

export interface SeasonEpisodeDownloadRow {
    readonly candidate: EpisodeDownloadCandidate | null;
    readonly download: DownloadItem | undefined;
    readonly eligible: boolean;
    readonly episode: XtreamSerieEpisode;
    readonly presentation: EpisodeDownloadPresentation;
}

export interface SeasonDownloadPresenterSources extends SeriesDownloadSources {
    readonly downloadsEnabled: Signal<boolean>;
    readonly isLoading: Signal<boolean>;
    readonly selectedEpisodes: Signal<readonly XtreamSerieEpisode[]>;
    readonly selectedSeason: Signal<string | undefined>;
    /**
     * Idea 23: the episodes a search lists from every season, each with its
     * own season — their rows show beside the selected season's.
     */
    readonly foundEpisodes?: Signal<
        readonly SeasonDownloadFoundEpisode[] | null
    >;
}

export interface SeasonDownloadFoundEpisode {
    readonly episode: XtreamSerieEpisode;
    readonly seasonKey: string;
}

/**
 * The note after queueing a season: « 3 épisode(s) ajouté(s) à la file », as
 * the old sheet said (fiche-serie.md:89), then the skipped and the failed
 * episodes only when there are some.
 */
export function seasonQueueResultKey(result: SeasonDownloadResult): string {
    if (result.failed > 0) {
        return 'DOWNLOADS.SEASON_QUEUE_RESULT_WITH_FAILURES';
    }
    return result.skipped > 0
        ? 'DOWNLOADS.SEASON_QUEUE_RESULT_WITH_SKIPPED'
        : 'DOWNLOADS.SEASON_QUEUE_RESULT';
}

@Injectable()
export class SeasonDownloadPresenter {
    private readonly coordinator = inject(SeasonDownloadCoordinator);
    private readonly downloadsService = inject(DownloadsService);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);
    private readonly sources = signal<SeasonDownloadPresenterSources | null>(
        null
    );
    /** What is being queued. */
    private readonly batch = signal<'season' | 'series' | null>(null);
    private readonly byteSize = injectByteSizeText();

    readonly batchRunning = computed(() => this.batch() !== null);
    readonly presentationVisible = computed(() => {
        const sources = this.sources();
        return Boolean(
            sources &&
            this.downloadsService.isAvailable() &&
            sources.downloadsEnabled() &&
            sources.adapter()
        );
    });

    readonly rows = computed<readonly SeasonEpisodeDownloadRow[]>(() => {
        const sources = this.sources();
        if (!sources) {
            return [];
        }
        const seasonKey = sources.selectedSeason();
        return sources
            .selectedEpisodes()
            .map((episode) => this.buildRow(sources, episode, seasonKey));
    });

    /**
     * The rows a search shows from other seasons (idea 23): each asks its
     * download with its own season. Never counted in the season's summary
     * or its batch, which stay the selected season's (`rows`).
     */
    private readonly foundRows = computed<readonly SeasonEpisodeDownloadRow[]>(
        () => {
            const sources = this.sources();
            const found = sources?.foundEpisodes?.() ?? [];
            return sources
                ? found.map(({ episode, seasonKey }) =>
                      this.buildRow(sources, episode, seasonKey)
                  )
                : [];
        }
    );

    private readonly rowByEpisode = computed(
        () =>
            new Map(
                [...this.foundRows(), ...this.rows()].map(
                    (row) => [row.episode, row] as const
                )
            )
    );

    /** Idea 143: on the phone, these episodes on its PC. */
    readonly pc = new SeasonPcDownloads((episode) =>
        this.sources()?.downloadsEnabled()
            ? (this.rowByEpisode().get(episode)?.candidate ?? null)
            : null
    );

    private buildRow(
        sources: SeasonDownloadPresenterSources,
        episode: XtreamSerieEpisode,
        seasonKey: string | undefined
    ): SeasonEpisodeDownloadRow {
        const adapter = sources.adapter();
        const downloadsAvailable = this.downloadsService.isAvailable();
        const downloadsReady =
            this.downloadsService.hasLoadedDownloads() &&
            this.downloadsService.hasAuthoritativeDownloadList();
        this.downloadsService.downloads();
        const candidate =
            adapter && seasonKey
                ? adapter.createCandidate(episode, seasonKey)
                : null;
        const pending = candidate
            ? this.coordinator.isPending(candidate.identity)
            : false;
        const resolution = candidate
            ? this.coordinator.resolveDownload(candidate.identity)
            : { kind: 'missing' as const };
        const download =
            resolution.kind === 'match' ? resolution.download : undefined;
        const identityConflict = resolution.kind === 'conflict';
        return {
            candidate,
            download,
            eligible: Boolean(
                candidate &&
                downloadsAvailable &&
                downloadsReady &&
                !pending &&
                isEpisodeDownloadEligible(resolution)
            ),
            episode,
            presentation: this.createPresentation(
                candidate,
                download,
                pending,
                downloadsReady,
                identityConflict
            ),
        };
    }

    readonly eligibleEpisodeCount = computed(
        () => this.rows().filter((row) => row.eligible).length
    );

    /**
     * Episodes of the selected season downloaded and playable here — the
     * rows that say "On disk". None while downloads are not shown at all, so
     * the season summary never counts what the rows do not mark.
     */
    readonly onDiskRows = computed<readonly SeasonEpisodeDownloadRow[]>(() =>
        this.presentationVisible()
            ? this.rows().filter(
                  (row) =>
                      row.presentation.action === EPISODE_DOWNLOAD_ACTIONS.Play
              )
            : []
    );

    readonly onDiskEpisodeCount = computed(() => this.onDiskRows().length);

    /** C262: « Retélécharger » / « Supprimer du disque » of those rows. */
    readonly disk = new SeasonDiskActions({
        rows: this.onDiskRows,
        batchRunning: this.batchRunning,
    });

    /** Idea 141: « Toute la série ». */
    readonly series = new SeriesDownload({
        sources: this.sources,
        visible: this.presentationVisible,
        held: computed(
            () =>
                Boolean(this.sources()?.isLoading()) ||
                this.batchRunning() ||
                this.disk.running()
        ),
        queue: (candidates) => this.queue('series', candidates),
    });

    /** Ideas 133 and 141: what « Télécharger ▾ » says beside the season. */
    readonly menuExtras = computed<SeriesDownloadMenuExtras>(() => {
        const offer = this.series.offer();
        const left = this.rows().filter((row) => row.eligible);
        return {
            downloadSize: this.sizeText(
                batchFileBytes(left.map((row) => episodeFileBytes(row.episode)))
            ),
            series: offer && {
                count: offer.count,
                size: this.sizeText(offer.bytes),
                disabled: offer.disabled,
                busy: this.batch() === 'series',
            },
        };
    });

    /** « environ 1,4 Go »; nothing for a size nobody knows. */
    sizeText(bytes: number | null): string | null {
        return bytes === null
            ? null
            : this.translate.instant('DOWNLOADS.ABOUT_SIZE', {
                  size: this.byteSize(bytes),
              });
    }

    readonly seasonDisabled = computed(() => {
        const sources = this.sources();
        return (
            !sources ||
            sources.isLoading() ||
            this.batchRunning() ||
            this.disk.running() ||
            !this.downloadsService.hasLoadedDownloads() ||
            !this.downloadsService.hasAuthoritativeDownloadList() ||
            !sources.selectedSeason() ||
            this.rows().length === 0 ||
            this.eligibleEpisodeCount() === 0
        );
    });

    connect(sources: SeasonDownloadPresenterSources): void {
        if (this.sources()) {
            throw new Error('SeasonDownloadPresenter is already connected');
        }
        this.sources.set(sources);
    }

    rowFor(episode: XtreamSerieEpisode): SeasonEpisodeDownloadRow {
        const row = this.rowByEpisode().get(episode);
        if (!row) {
            throw new Error('Episode is outside the selected-season row model');
        }
        return row;
    }

    runEpisodeAction(event: Event, episode: XtreamSerieEpisode): void {
        event.stopPropagation();
        const row = this.rowByEpisode().get(episode);
        if (!row || row.presentation.disabled) {
            return;
        }

        if (row.presentation.action === EPISODE_DOWNLOAD_ACTIONS.Resume) {
            void this.resume(row);
        } else if (row.presentation.action === EPISODE_DOWNLOAD_ACTIONS.Play) {
            void this.play(row);
        } else {
            // Asks for it, or again for one that failed.
            void this.enqueueOne(episode);
        }
    }

    async enqueueOne(episode: XtreamSerieEpisode): Promise<void> {
        if (!this.presentationVisible()) {
            return;
        }
        const row = this.rowByEpisode().get(episode);
        if (!row?.candidate || !row.eligible) {
            return;
        }

        const result = await this.coordinator.enqueueOne(row.candidate);
        if (result === EPISODE_DOWNLOAD_SUBMISSIONS.Failed) {
            this.notify('DOWNLOADS.EPISODE_DOWNLOAD_FAILED');
        }
    }

    async enqueueSeason(): Promise<void> {
        if (
            this.batchRunning() ||
            this.seasonDisabled() ||
            !this.presentationVisible()
        ) {
            return;
        }

        await this.queue(
            'season',
            this.rows().map((row) => row.candidate)
        );
    }

    private async queue(
        batch: 'season' | 'series',
        candidates: readonly (EpisodeDownloadCandidate | null)[]
    ): Promise<void> {
        // Asked before: another batch may have started since.
        if (this.batchRunning()) return;
        this.batch.set(batch);
        try {
            const result = await this.coordinator.enqueueSeason(candidates);
            this.notify(seasonQueueResultKey(result), result);
        } finally {
            this.batch.set(null);
        }
    }

    private async resume(row: SeasonEpisodeDownloadRow): Promise<void> {
        const download = row.download;
        if (
            download?.status === 'paused' &&
            Number.isSafeInteger(download.id) &&
            download.id > 0
        ) {
            const { success } = await this.downloadsService.resumeDownload(
                download.id
            );
            if (!success) this.notify('DOWNLOADS.ACTION_FAILED');
        }
    }

    private async play(row: SeasonEpisodeDownloadRow): Promise<void> {
        const download = row.download;
        if (
            download?.status === 'completed' &&
            download.fileAvailability === 'available' &&
            download.filePath
        ) {
            const adapter = this.sources()?.adapter();
            if (await adapter?.playHere?.(row.episode, download.filePath)) {
                return;
            }
            await this.downloadsService.playDownload(download.filePath);
        }
    }

    private notify(key: string, params?: object): void {
        this.snackBar.open(this.translate.instant(key, params), undefined, {
            duration: 5000,
        });
    }

    private createPresentation(
        candidate: EpisodeDownloadCandidate | null,
        download: DownloadItem | undefined,
        pending: boolean,
        downloadsReady: boolean,
        identityConflict: boolean
    ): EpisodeDownloadPresentation {
        if (!candidate || !downloadsReady || identityConflict) {
            return EPISODE_DOWNLOAD_STATES.blocked;
        }
        if (
            pending ||
            download?.status === 'queued' ||
            download?.status === 'downloading'
        ) {
            return EPISODE_DOWNLOAD_STATES.pending;
        }
        if (download?.status === 'paused') {
            // Pressed: on its way, before the engine has answered.
            return this.downloadsService.isResuming(download.id)
                ? EPISODE_DOWNLOAD_STATES.pending
                : EPISODE_DOWNLOAD_STATES.resume;
        }
        if (download?.status === 'completed') {
            if (
                download.fileAvailability === 'available' &&
                download.filePath
            ) {
                return EPISODE_DOWNLOAD_STATES.play;
            }
            return download.fileAvailability === 'missing'
                ? EPISODE_DOWNLOAD_STATES.download
                : EPISODE_DOWNLOAD_STATES.blocked;
        }
        return download?.status === 'failed'
            ? EPISODE_DOWNLOAD_STATES.retry
            : EPISODE_DOWNLOAD_STATES.download;
    }
}
