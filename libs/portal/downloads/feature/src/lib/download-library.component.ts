import { DatePipe, NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
    downloadsOnPhone,
    FailedUntilBack,
    formatByteAmount,
    injectDateLocale,
    injectTranslationTick,
    type DownloadItem,
} from '@iptvnator/services';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type {
    DownloadItemAction,
    DownloadItemActionType,
} from './download-actions';
import {
    libraryArtwork,
    type DownloadItemCardViewModel,
    type DownloadLibraryEntity,
    type DownloadSeriesCardViewModel,
} from './download-library.viewmodel';
import { DownloadSourceMenuHeaderComponent } from './download-source-menu-header.component';
import {
    latestSeasonCells,
    libraryGroups,
    librarySpace,
    type EpisodeCells,
    type LibraryGroupKind,
} from './library/download-library-layout';

/** « 1,2 Go »: the number never parts from its unit. */
const NO_BREAK_SPACE = ' ';

const GROUP_KEYS: Readonly<Record<LibraryGroupKind, string>> = {
    series: 'DOWNLOADS.LIBRARY.GROUP.SERIES',
    movies: 'DOWNLOADS.LIBRARY.GROUP.MOVIES',
    replays: 'DOWNLOADS.LIBRARY.GROUP.REPLAYS',
};

@Component({
    selector: 'app-download-library',
    standalone: true,
    imports: [
        DatePipe,
        NgTemplateOutlet,
        MatButtonModule,
        MatDividerModule,
        MatIconModule,
        MatMenuModule,
        MatTooltipModule,
        TranslatePipe,
        DownloadSourceMenuHeaderComponent,
    ],
    templateUrl: './download-library.component.html',
    styleUrl: './download-library.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DownloadLibraryComponent {
    /** No folder, no other player, no recycle bin there. */
    protected readonly onPhone = downloadsOnPhone();
    /** The language shown, for the dates: DatePipe alone stays in en-US. */
    readonly dateLocale = injectDateLocale();
    readonly entities = input.required<readonly DownloadLibraryEntity[]>();
    readonly pendingIds = input<ReadonlySet<number>>(new Set());
    readonly itemAction = output<DownloadItemAction>();
    readonly openRequested = output<DownloadItem>();
    readonly episodesOpened = output<DownloadSeriesCardViewModel>();
    /** « Déplacer vers… » in each ⋮ (idea 145): a series, all its files. */
    readonly canRelocate = input(false);
    readonly relocateMany = output<readonly DownloadItem[]>();
    /** The addresses that failed: the next picture is tried. */
    private readonly failedArtwork = new FailedUntilBack();
    private readonly translate = inject(TranslateService);
    private readonly languageChange = injectTranslationTick();
    private readonly language = computed(() => {
        this.languageChange();
        return this.translate.currentLang || this.translate.defaultLang || 'fr';
    });

    protected readonly groupKeys = GROUP_KEYS;
    protected readonly space = computed(() => {
        const { total, parts } = librarySpace(this.entities());
        return {
            total,
            parts: parts.map((part) => ({
                ...part,
                sizeText: this.sizeText(part.bytes),
            })),
        };
    });
    protected readonly groups = computed(() => libraryGroups(this.entities()));
    /** « 2,8 Go » per card, worked out once per list or language. */
    protected readonly sizes = computed(() => {
        this.language();
        return new Map(
            this.entities().map((entity) => [
                entity.key,
                this.sizeText(entity.trackedBytes),
            ])
        );
    });
    protected readonly cells = computed(
        () =>
            new Map(
                this.entities()
                    .filter(
                        (entity): entity is DownloadSeriesCardViewModel =>
                            entity.kind === 'series'
                    )
                    .map((entity) => [
                        entity.key,
                        latestSeasonCells(entity.members),
                    ])
            )
    );

    /** « 1, 4 »: the episodes a row's cells light, for screen readers. */
    protected cellsList(cells: EpisodeCells): string {
        return cells.present.join(', ');
    }

    private sizeText(bytes: number): string {
        const amount = formatByteAmount(bytes, this.language());
        return (
            amount.value +
            NO_BREAK_SPACE +
            this.translate.instant('DOWNLOADS.THROUGHPUT.UNIT.' + amount.unit)
        );
    }

    protected libraryTestId(entity: DownloadLibraryEntity): string {
        switch (entity.kind) {
            case 'catchup':
                return `download-library-catchup-${entity.item.id}`;
            case 'movie':
                return `download-library-movie-${entity.item.id}`;
            case 'episode':
                return `download-library-episode-${entity.item.id}`;
            case 'series':
                return `download-library-series-${entity.representative.playlistId}-${entity.seriesXtreamId}`;
        }
    }

    protected placeholderIcon(entity: DownloadItemCardViewModel): string {
        return entity.kind === 'movie' ? 'movie' : 'live_tv';
    }

    protected artworkUrl(entity: DownloadLibraryEntity): string | undefined {
        return libraryArtwork(entity, this.failedArtwork.now());
    }

    protected markArtworkFailed(url: string, event: Event): void {
        if (this.failedArtwork.has(url)) {
            return;
        }
        this.failedArtwork.add(url);
        (event.target as HTMLImageElement | null)?.removeAttribute('src');
    }

    protected isPending(item: DownloadItem): boolean {
        return this.pendingIds().has(item.id);
    }

    protected emitAction(
        type: DownloadItemActionType,
        item: DownloadItem
    ): void {
        if (!this.isPending(item)) {
            this.itemAction.emit({ type, item });
        }
    }

    protected openDetails(item: DownloadItem): void {
        if (!this.isPending(item)) {
            if (item.contentType === 'catchup')
                this.itemAction.emit({ type: 'play', item });
            else this.openRequested.emit(item);
        }
    }

    protected openEpisodes(group: DownloadSeriesCardViewModel): void {
        this.episodesOpened.emit(group);
    }

    protected episodeCountKey(count: number): string {
        return count === 1
            ? 'DOWNLOADS.EPISODE_COUNT_ONE'
            : 'DOWNLOADS.EPISODE_COUNT_OTHER';
    }
}
