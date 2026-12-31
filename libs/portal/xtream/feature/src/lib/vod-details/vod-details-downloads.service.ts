import { Injectable, Signal, computed, inject, signal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    createMovieDownloadSnapshot,
    withPlayOnArrival,
} from '@iptvnator/portal/shared/util';
import {
    downloadsOnPhone,
    DownloadsService,
    injectByteSizeText,
    type DownloadStartInput,
} from '@iptvnator/services';
import { PcFilmsService } from '@iptvnator/services/pc-films';
import { DialogService } from '@iptvnator/ui/components';
import { resolveXtreamVodPlaybackSource } from '@iptvnator/portal/xtream/data-access';
import {
    comingFilePath,
    getXtreamVodInfo,
    type LocalFilmCopy,
    type PlaybackPositionData,
    playsInApp,
    XTREAM_CLIENT_USER_AGENT,
    XtreamVodDetails,
    type XtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { resolveXtreamVodPlaybackPresentation } from './vod-details-playback-presentation';
import { serveDownloadOnArrival } from './vod-details-download-on-arrival';
import {
    MOVIE_QUEUE_TOAST_KEYS,
    movieQueueOutcome,
    type MovieQueueOutcome,
} from './vod-details-download-queue';
import { VodDetailsSelectionService } from './vod-details-selection.service';
import { vodFileBytes, vodLengthSeconds } from './vod-chips.util';
import { VodPcDownload } from './vod-pc-download';
import { vodSubtitleDownloads } from './vod-subtitles.util';

function textList(value: string | undefined): string[] | undefined {
    const entries = value
        ?.split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
    return entries?.length ? entries : undefined;
}

function number(value: number | string | undefined): number | undefined {
    if (value === undefined || String(value).trim() === '') {
        return undefined;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
}

function year(value: string | undefined): number | undefined {
    const match = value?.match(/(?:^|\D)((?:19|20)\d{2})(?:\D|$)/);
    return match ? Number(match[1]) : undefined;
}

/**
 * The length the offline sheet shows, read as the online sheet reads it:
 * « Un bon avocat » sends « 121 » (its minutes) as `duration_secs`, which
 * was kept as two minutes (window 5, 22 Nov 2026).
 */
export function durationMinutes(
    info: XtreamVodInfo | null
): number | undefined {
    const seconds = vodLengthSeconds(info);
    return seconds > 0 ? Math.round(seconds / 60) : undefined;
}

/**
 * Offline downloads for the movie on screen.
 *
 * Every read re-touches `downloads()` so the computed tracks the signal the
 * service updates — the per-item helpers are plain lookups and would not
 * otherwise re-run when a download's state changes.
 */
@Injectable()
export class VodDetailsDownloadsService {
    private readonly downloadsService = inject(DownloadsService);
    private readonly pcFilms = inject(PcFilmsService);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly translateService = inject(TranslateService);
    private readonly dialogService = inject(DialogService);
    private readonly selection = inject(VodDetailsSelectionService);
    private readonly snackBar = inject(MatSnackBar);
    private readonly router = inject(Router);

    private routeContentId: Signal<number> = signal(NaN);

    /** Idea 143: on the phone, its PC's downloads in place of these. */
    readonly toPc = new VodPcDownload(() => this.context());

    private readonly adding = signal(false);
    /**
     * The old « Ajout… » (MovieDetailPage.tsx:347-366, :537): the film is on
     * its way to the queue. A second press meanwhile is not sent.
     */
    readonly isAdding = computed(() => this.adding() || this.toPc.isAsking());

    private readonly byteSize = injectByteSizeText();
    /** Idea 133: « 1,4 Go », the copy that would be downloaded. */
    readonly sizeText = computed(() => {
        const item = this.selection.playableVodItem();
        const bytes = item ? vodFileBytes(getXtreamVodInfo(item)) : null;
        return bytes === null ? null : this.byteSize(bytes);
    });

    constructor() {
        // The Films showcase's download round: the page it opens presses
        // this film's download once, as its own button would.
        serveDownloadOnArrival({
            selectedVodId: this.selection.selectedVodId,
            playableVodItem: this.selection.playableVodItem,
            isElectron: this.downloadsService.isAvailable,
            providerOnly: this.selection.providerOnly,
            isDownloaded: this.isDownloaded,
            isDownloading: this.isDownloading,
            downloadVod: (item) => this.start(item),
        });
    }

    bind(bindings: { routeContentId: Signal<number> }): void {
        this.routeContentId = bindings.routeContentId;
    }

    private readonly context = computed(() => {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        // Read so the state below re-derives as downloads progress.
        this.downloadsService.downloads();
        return playlistId ? { playlistId, vodId: this.routeContentId() } : null;
    });

    /** Idea 137: on the phone, this film as its PC has it on the disk. */
    readonly onPc = computed(() =>
        this.pcFilms.find(
            'vod',
            this.routeContentId(),
            this.xtreamStore.currentPlaylist()?.id
        )
    );

    readonly isDownloaded = computed(() => {
        const context = this.context();
        return context
            ? this.downloadsService.isDownloaded(
                  context.vodId,
                  context.playlistId,
                  'vod'
              )
            : false;
    });

    readonly isDownloading = computed(() => {
        const context = this.context();
        return context
            ? this.downloadsService.isDownloading(
                  context.vodId,
                  context.playlistId,
                  'vod'
              )
            : false;
    });

    readonly isPausedDownload = computed(() => {
        const context = this.context();
        return context
            ? this.downloadsService.isPaused(
                  context.vodId,
                  context.playlistId,
                  'vod'
              )
            : false;
    });

    /** The manager's row for this movie, whatever state it is in. */
    readonly activeDownload = computed(() => {
        const context = this.context();
        return context
            ? this.downloadsService.getDownloadByContent(
                  context.vodId,
                  context.playlistId,
                  'vod'
              )
            : undefined;
    });

    /**
     * What its button says. One that failed goes on from where it stopped,
     * here as from the phone: « Réessayer », without the whole film's size.
     */
    readonly startKey = computed(() => {
        if (this.isAdding()) return 'DOWNLOADS.MOVIE_ADDING';
        if (this.toPc.available()) return this.toPc.startKey();
        if (this.activeDownload()?.status === 'failed')
            return 'DOWNLOADS.RETRY';
        return this.sizeText()
            ? 'DOWNLOADS.DOWNLOAD_ABOUT'
            : 'DOWNLOADS.DOWNLOAD';
    });

    /**
     * Waiting its turn, not yet downloading: the old « Dans la file »
     * (MovieDetailPage.tsx:535), where the ring's label said « En cours »;
     * from the click on « Reprendre » too, before the engine has answered.
     */
    readonly isQueued = computed(() => {
        const status = this.activeDownload()?.status;
        return (
            status === 'queued' ||
            (status === 'paused' && !this.isPausedDownload())
        );
    });

    /**
     * Real progress percent, or `null` while the total size is unknown — the
     * button then spins its ring indeterminately instead of faking a number.
     */
    readonly downloadPercent = computed(() => {
        const item = this.activeDownload();
        return item && item.totalBytes
            ? this.downloadsService.getProgressPercent(item)
            : null;
    });

    /** 2πr of the r=15.5 progress-ring circle in its 36×36 viewBox. */
    readonly ringCircumference = 2 * Math.PI * 15.5;

    /**
     * Dash offset that leaves the arc at the real percent — or a fixed
     * quarter arc when the total size is unknown and the ring spins instead.
     */
    readonly ringOffset = computed(() => {
        const percent = this.downloadPercent();
        return percent === null
            ? this.ringCircumference * 0.75
            : this.ringCircumference * (1 - percent / 100);
    });

    /** Cancel whatever download is running or queued for this movie. */
    async cancelActive(): Promise<void> {
        const item = this.activeDownload();
        if (item) {
            await this.downloadsService.cancelDownload(item.id);
        }
    }

    /**
     * A running download is destroyed by one click, so the icon button asks
     * first — there is no label left to warn what the click does.
     */
    promptCancel(): void {
        this.dialogService.openConfirmDialog({
            title: this.translateService.instant(
                'DOWNLOADS.CANCEL_CONFIRM_TITLE'
            ),
            message: this.translateService.instant(
                'DOWNLOADS.CANCEL_CONFIRM_MESSAGE'
            ),
            confirmLabel: this.translateService.instant(
                'DOWNLOADS.CANCEL_CONFIRM_TITLE'
            ),
            // "Cancel" next to "Cancel download" would read as the same action.
            cancelLabel: this.translateService.instant('CLOSE'),
            tone: 'destructive',
            onConfirm: () => void this.cancelActive(),
        });
    }

    /**
     * Open the finished file's location in the system file manager; on the
     * phone, which has none, the films it keeps (6.3).
     */
    async revealDownloaded(): Promise<void> {
        const filePath = this.localFile();
        if (!filePath) return;
        if (downloadsOnPhone()) {
            await this.router.navigate(['/workspace', 'downloads'], {
                queryParams: { view: 'disk' },
            });
            return;
        }
        await this.downloadsService.revealFile(filePath);
    }

    async resumePaused(): Promise<void> {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        if (!playlistId) {
            return;
        }

        const { success } = await this.downloadsService.resumeDownloadByContent(
            this.routeContentId(),
            playlistId,
            'vod'
        );
        // Refused (no network…): « Reprendre » is back, and it is said.
        if (!success)
            this.snackBar.open(
                this.translateService.instant('DOWNLOADS.ACTION_FAILED'),
                undefined,
                { duration: 5000 }
            );
    }

    async start(vodItem: XtreamVodDetails | null): Promise<void> {
        const playlist = this.xtreamStore.currentPlaylist();
        if (!vodItem || !playlist || this.adding()) {
            return;
        }
        // It failed on the PC: it goes on from where it stopped.
        if (this.toPc.row()) return this.toPc.press();

        // A provider can omit the route id entirely (sparse details), and the
        // resolved source is then the only place the stream id exists.
        const source = resolveXtreamVodPlaybackSource(vodItem);
        if (!source) {
            return;
        }
        const url = this.xtreamStore.constructVodStreamUrl(vodItem);
        if (!url) return;

        this.adding.set(true);
        let outcome: MovieQueueOutcome = 'failed';
        try {
            const presentation = resolveXtreamVodPlaybackPresentation(vodItem);
            const info = getXtreamVodInfo(vodItem);
            const routeVodId = this.routeContentId();
            const id =
                Number.isSafeInteger(routeVodId) && routeVodId > 0
                    ? routeVodId
                    : source.streamId;
            // 4-14: the subtitles the provider sends apart, written beside
            // the film once it is complete (the sheet says how many).
            const subtitles = vodSubtitleDownloads(vodItem);

            outcome = await this.queue({
                playlistId: playlist.id,
                xtreamId: id,
                contentType: 'vod',
                title: presentation.title,
                url,
                posterUrl: presentation.posterUrl,
                ...(subtitles.length ? { subtitles } : {}),
                metadataSnapshot: createMovieDownloadSnapshot({
                    language:
                        this.translateService.currentLang ||
                        this.translateService.defaultLang ||
                        'en',
                    title: presentation.title,
                    originalTitle: info?.o_name,
                    plot: info?.description || info?.plot,
                    releaseDate: info?.releasedate,
                    year: year(info?.releasedate),
                    durationMinutes: durationMinutes(info),
                    genres: textList(info?.genre),
                    rating: number(info?.rating_imdb),
                    status: info?.status,
                    posterUrl: presentation.posterUrl,
                    backdropUrl: info?.backdrop_path?.[0],
                    tmdbId: number(info?.tmdb_id),
                    providerCategoryId: vodItem.movie_data?.category_id,
                    cast: info?.tmdb_cast?.length
                        ? info.tmdb_cast.map((person) => ({
                              name: person.name,
                              role: person.character,
                              profileUrl: person.profileUrl ?? undefined,
                              tmdbPersonId: person.tmdbPersonId,
                          }))
                        : textList(info?.actors || info?.cast)?.map((name) => ({
                              name,
                          })),
                    creators: info?.tmdb_directors?.length
                        ? info.tmdb_directors.map((person) => ({
                              name: person.name,
                              role: person.character,
                              profileUrl: person.profileUrl ?? undefined,
                              tmdbPersonId: person.tmdbPersonId,
                          }))
                        : textList(info?.director)?.map((name) => ({
                              name,
                          })),
                }),
                headers: {
                    userAgent:
                        playlist.userAgent?.trim() || XTREAM_CLIENT_USER_AGENT,
                    referer: playlist.referrer,
                    origin: playlist.origin,
                },
            });
        } catch {
            // The queue's own words stay in its log; the toast says the rest.
        } finally {
            this.adding.set(false);
        }
        this.snackBar.open(
            this.translateService.instant(MOVIE_QUEUE_TOAST_KEYS[outcome]),
            undefined,
            { duration: 5000 }
        );
    }

    private async queue(order: DownloadStartInput): Promise<MovieQueueOutcome> {
        return this.toPc.available()
            ? this.toPc.start(order)
            : movieQueueOutcome(
                  await this.downloadsService.startDownload(order)
              );
    }

    /** The finished file in the system's player. */
    async playLocal(): Promise<void> {
        const filePath = this.localFile();
        if (filePath) {
            await this.downloadsService.playDownload(filePath);
        }
    }

    /**
     * Idea 130: the finished file for this sheet's own player; `null` when
     * it is gone, or of a format that player does not read. Idea 131: still
     * downloading, it plays as it comes once it is there up to `at`. Idea
     * 137: the phone has no disk of its own, it plays its PC's.
     */
    async openLocal(
        at: PlaybackPositionData | null = null
    ): Promise<LocalFilmCopy | null> {
        const localFile =
            this.localFile() ?? comingFilePath(this.activeDownload(), at);
        if (!localFile) {
            const film = this.onPc();
            return film ? this.pcFilms.open(film) : null;
        }
        const { url } = await this.downloadsService.openDownloadHere(localFile);
        return url ? { localFile, streamUrl: url } : null;
    }

    /**
     * Its offline sheet, which plays it with nothing from the provider: for
     * a sheet whose detail did not come (no internet).
     */
    async openOfflineSheet(): Promise<boolean> {
        const row = this.activeDownload();
        if (!row || !playsInApp(this.localFile())) return false;
        return this.router.navigate(
            ['/workspace', 'downloads', String(row.id)],
            { state: withPlayOnArrival({ returnUrl: this.router.url }) }
        );
    }

    private localFile(): string | undefined {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        return playlistId
            ? this.downloadsService.getDownloadedFilePath(
                  this.routeContentId(),
                  playlistId,
                  'vod'
              )
            : undefined;
    }
}
