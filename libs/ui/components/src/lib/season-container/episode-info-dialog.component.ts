import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
    MAT_DIALOG_DATA,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ratingChipLabel } from '@iptvnator/portal/shared/util';
import { XtreamSerieEpisode } from '@iptvnator/shared/interfaces';
import { episodeOwnName } from '@iptvnator/shared/m3u-utils';
import { DialogShellComponent } from '../dialog-shell/dialog-shell.component';
import { DialogFooterDirective } from '../dialog-shell/dialog-shell.directives';
import {
    episodeTimeLabel,
    formatEpisodeAirDate,
    type EpisodeTimeLabel,
} from './episode-meta.util';

export interface EpisodeInfoDialogData {
    /** e.g. "S01E05" */
    episodeLabel: string;
    /**
     * The episode's own name, under « S01E05 »: without the series nor that
     * code (#27, D821); '' when nothing is left — the heading then says
     * « Épisode 5 ».
     */
    title: string;
    /** The number of « Épisode 5 ». */
    episodeNumber?: number;
    plot?: string;
    /** « 45 min », as on the row. */
    duration?: EpisodeTimeLabel;
    airDate?: string;
    thumbnailUrl?: string;
    /** « 8.1 », as on the sheet; none for a zero or « N/A ». */
    rating?: string;
}

export function buildEpisodeInfoDialogData(
    episode: XtreamSerieEpisode,
    fallbackSeasonKey: string | undefined,
    seriesTitle?: string | null
): EpisodeInfoDialogData {
    const info =
        !episode.info || Array.isArray(episode.info) ? undefined : episode.info;
    const seasonNumber = Number(episode.season || fallbackSeasonKey || 1);
    const episodeNumber = Number(episode.episode_num || 1);
    return {
        episodeLabel: `${episode.seasonUnknown ? '' : `S${String(seasonNumber).padStart(2, '0')}`}E${String(
            episodeNumber
        ).padStart(2, '0')}`,
        title: episodeOwnName(
            episode.title,
            seriesTitle,
            episode.seasonUnknown ? null : seasonNumber,
            episodeNumber
        ),
        episodeNumber,
        plot: info?.plot || undefined,
        duration: episodeTimeLabel(info, undefined) ?? undefined,
        airDate: info?.releasedate || undefined,
        thumbnailUrl: info?.movie_image || undefined,
        rating: ratingChipLabel(info?.rating) ?? undefined,
    };
}

/** Result returned when the user chooses to play from the dialog. */
export const EPISODE_INFO_PLAY = 'play' as const;

/**
 * Lightweight episode details dialog. Cards and list rows clamp the plot to
 * keep fixed heights; the ℹ button opens this dialog with the full text.
 */
@Component({
    selector: 'app-episode-info-dialog',
    standalone: true,
    imports: [
        DialogFooterDirective,
        DialogShellComponent,
        MatButtonModule,
        MatDialogModule,
        TranslateModule,
    ],
    template: `
        @let heading =
            data.title ||
            ('PORTALS.DETAIL.EPISODE_NUMBER'
                | translate: { episode: data.episodeNumber });
        <app-dialog-shell [heading]="heading">
            <!-- Around them: Material takes the top margin off a dialog's first
                 element, and the still cancels the body's padding with it. -->
            <div>
                @if (data.thumbnailUrl) {
                    <img
                        class="episode-info__thumb"
                        [src]="data.thumbnailUrl"
                        [alt]="heading"
                        (error)="thumbError = true"
                        [style.display]="thumbError ? 'none' : ''"
                    />
                }
                <p class="episode-info__facts">
                    <span>{{ data.episodeLabel }}</span>
                    @if (data.duration; as time) {
                        <span>{{ time.key | translate: time.params }}</span>
                    }
                    @if (airDate(); as date) {
                        <span>{{ date }}</span>
                    }
                    @if (data.rating) {
                        <span>★ {{ data.rating }}</span>
                    }
                </p>
                @if (data.plot) {
                    <p class="episode-info__plot">{{ data.plot }}</p>
                }
            </div>
            <div appDialogFooter>
                <button mat-button mat-dialog-close type="button">
                    {{ 'CLOSE' | translate }}
                </button>
                <button
                    mat-flat-button
                    type="button"
                    data-testid="episode-info-play"
                    (click)="play()"
                >
                    {{ 'XTREAM.PLAY' | translate }}
                </button>
            </div>
        </app-dialog-shell>
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './episode-info-dialog.component.scss',
})
export class EpisodeInfoDialogComponent {
    readonly data: EpisodeInfoDialogData = inject(MAT_DIALOG_DATA);
    private readonly dialogRef = inject(
        MatDialogRef<EpisodeInfoDialogComponent>
    );
    private readonly translate = inject(TranslateService);
    thumbError = false;

    /** « 12 mars 2021 », as on the row; nothing for « 0000-00-00 ». */
    protected airDate(): string {
        return formatEpisodeAirDate(
            this.data.airDate,
            this.translate.currentLang || this.translate.defaultLang
        );
    }

    play(): void {
        this.dialogRef.close(EPISODE_INFO_PLAY);
    }
}
