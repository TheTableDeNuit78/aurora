import { inject, signal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import type { EpisodeDownloadCandidate } from '@iptvnator/portal/shared/data-access';
import {
    pcDownloadTextKey,
    PcDownloadsService,
    PcFilmsService,
} from '@iptvnator/services/pc-films';
import type {
    AuroraPcDownload,
    AuroraPcDownloadResult,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';

/** What the episode's « ⋯ » offers, and what its row writes. */
export interface EpisodePcDownload {
    /** `null`: already on the PC, nothing to ask. */
    readonly action: {
        readonly key: string;
        readonly icon: string;
        readonly busy: boolean;
    } | null;
    /** `null`: not on the PC, nor on its way. */
    readonly state: {
        readonly key: string;
        readonly percent: number | null;
    } | null;
}

const ACTIONS: Readonly<
    Record<
        AuroraPcDownload['status'] | 'none',
        { readonly key: string; readonly icon: string }
    >
> = {
    none: { key: 'DOWNLOADS.TO_PC', icon: 'download' },
    queued: { key: 'DOWNLOADS.PAUSE', icon: 'pause' },
    downloading: { key: 'DOWNLOADS.PAUSE', icon: 'pause' },
    // Never « Resume »: next to « Play from the beginning », it reads as the
    // episode's own.
    paused: { key: 'DOWNLOADS.TO_PC', icon: 'download' },
    failed: { key: 'DOWNLOADS.RETRY', icon: 'replay' },
};

/**
 * Idea 143: on the phone, the season's episodes downloaded on its PC. Built
 * by the season's presenter, whose rows know what each episode asks for.
 */
export class SeasonPcDownloads {
    private readonly downloads = inject(PcDownloadsService);
    private readonly films = inject(PcFilmsService);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);
    /** Asked of the PC, not answered yet: a second press is not sent. */
    private readonly asking = signal<ReadonlySet<number>>(new Set());

    constructor(
        private readonly candidateOf: (
            episode: XtreamSerieEpisode
        ) => EpisodeDownloadCandidate | null
    ) {}

    /** `null` on the PC itself, and for a source its server does not hold. */
    of(episode: XtreamSerieEpisode): EpisodePcDownload | null {
        const candidate = this.candidate(episode);
        if (!candidate) return null;
        const { playlistId, xtreamId } = candidate.identity;
        if (this.films.find('episode', xtreamId, playlistId))
            return {
                action: null,
                state: { key: 'DOWNLOADS.ON_PC', percent: null },
            };
        const download = this.rowOf(candidate);
        return {
            action: {
                ...ACTIONS[download?.status ?? 'none'],
                busy: this.asking().has(xtreamId),
            },
            state: download
                ? {
                      key: pcDownloadTextKey(download),
                      percent: download.percent,
                  }
                : null,
        };
    }

    async run(episode: XtreamSerieEpisode): Promise<void> {
        const candidate = this.candidate(episode);
        const id = candidate?.identity.xtreamId;
        if (!candidate || id === undefined || this.asking().has(id)) return;
        this.asking.update((asking) => new Set(asking).add(id));
        const download = this.rowOf(candidate);
        try {
            const result = await this.ask(candidate, download);
            if (!result) this.notify('DOWNLOADS.PC_SILENT');
            // Already in the PC's queue or on its disk: the row says it.
            else if (!result.success && !result.reason) this.refused(download);
        } catch {
            this.refused(download);
        } finally {
            this.asking.update(
                (asking) => new Set([...asking].filter((other) => other !== id))
            );
        }
    }

    private async ask(
        candidate: EpisodeDownloadCandidate,
        download: AuroraPcDownload | undefined
    ): Promise<AuroraPcDownloadResult | null> {
        if (!download) return this.downloads.start(await candidate.prepare());
        return download.status === 'paused' || download.status === 'failed'
            ? this.downloads.resume(download.id)
            : this.downloads.pause(download.id);
    }

    private candidate(
        episode: XtreamSerieEpisode
    ): EpisodeDownloadCandidate | null {
        if (!this.downloads.available()) return null;
        const candidate = this.candidateOf(episode);
        // A Stalker portal's episode: the PC's server has no such account.
        return candidate?.identity.episodeIdentityScope === undefined
            ? candidate
            : null;
    }

    private rowOf(
        candidate: EpisodeDownloadCandidate
    ): AuroraPcDownload | undefined {
        const { playlistId, xtreamId } = candidate.identity;
        return this.downloads.find('episode', xtreamId, playlistId);
    }

    private refused(download: AuroraPcDownload | undefined): void {
        this.notify(
            download
                ? 'DOWNLOADS.ACTION_FAILED'
                : 'DOWNLOADS.EPISODE_DOWNLOAD_FAILED'
        );
    }

    private notify(key: string): void {
        this.snackBar.open(this.translate.instant(key), undefined, {
            duration: 5000,
        });
    }
}
