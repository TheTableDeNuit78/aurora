import { DatePipe, NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
    injectDateLocale,
    injectTranslationTick,
    type DownloadItem,
} from '@iptvnator/services';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type {
    DownloadItemAction,
    DownloadItemActionType,
} from './download-actions';
import type {
    DownloadLibraryEntity,
    DownloadSeriesCardViewModel,
} from './download-library.viewmodel';
import { DownloadSourceMenuHeaderComponent } from './download-source-menu-header.component';
import {
    filterLibrary,
    latestSeasonCells,
    libraryGroups,
    librarySpace,
    type EpisodeCells,
    type LibraryGroupKind,
} from './library/download-library-layout';
import { formatByteAmount } from './throughput/throughput-format';

/** « 1,2 Go »: the number never parts from its unit. */
const NO_BREAK_SPACE = ' ';

export type LibraryRescanState = 'idle' | 'busy' | 'done';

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
    /** The language shown, for the dates: DatePipe alone stays in en-US. */
    readonly dateLocale = injectDateLocale();
    readonly entities = input.required<readonly DownloadLibraryEntity[]>();
    readonly pendingIds = input<ReadonlySet<number>>(new Set());
    readonly itemAction = output<DownloadItemAction>();
    readonly openRequested = output<DownloadItem>();
    readonly episodesOpened = output<DownloadSeriesCardViewModel>();
    /**
     * « Rescanner »: the page reloads the list, and the main process checks
     * every file on the disk again. `done` says so once it has finished, so a
     * scan too quick to see does not look like a dead button.
     */
    readonly rescanState = input<LibraryRescanState>('idle');
    readonly rescanRequested = output<void>();
    /**
     * Inside the « Bibliothèque » page, whose own header holds the title,
     * the filter and « Rescanner »: this one shows the space and the posters.
     */
    readonly headless = input(false);
    readonly failedArtwork = signal<ReadonlySet<string>>(new Set());
    /** What the « Filtrer » field holds; only titles are searched. */
    readonly query = signal('');

    private readonly translate = inject(TranslateService);
    private readonly languageChange = injectTranslationTick();
    private readonly language = computed(() => {
        this.languageChange();
        return this.translate.currentLang || this.translate.defaultLang || 'fr';
    });

    protected readonly groupKeys = GROUP_KEYS;
    /** The bar counts everything ready, whatever the filter hides. */
    protected readonly space = computed(() => {
        const space = librarySpace(this.entities());
        return {
            ...space,
            totalText: this.sizeText(space.total),
            parts: space.parts.map((part) => ({
                ...part,
                sizeText: this.sizeText(part.bytes),
            })),
        };
    });
    protected readonly visible = computed(() =>
        filterLibrary(this.entities(), this.query())
    );
    protected readonly groups = computed(() => libraryGroups(this.visible()));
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
                this.visible()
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

    protected setQuery(event: Event): void {
        this.query.set((event.target as HTMLInputElement | null)?.value ?? '');
    }

    protected clearQuery(): void {
        this.query.set('');
    }

    protected requestRescan(): void {
        if (this.rescanState() !== 'busy') {
            this.rescanRequested.emit();
        }
    }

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

    protected representativeOf(entity: DownloadLibraryEntity): DownloadItem {
        return entity.kind === 'series' ? entity.representative : entity.item;
    }

    protected entityTitle(entity: DownloadLibraryEntity): string {
        return entity.kind === 'series' ? entity.title : entity.item.title;
    }

    protected placeholderIcon(entity: DownloadLibraryEntity): string {
        switch (entity.kind) {
            case 'movie':
                return 'movie';
            case 'catchup':
            case 'episode':
                return 'live_tv';
            case 'series':
                return 'tv';
        }
    }

    // A pending series representative blocks navigation but must not lock
    // the overflow menu: "Open downloaded episodes" is a local dialog.
    protected moreDisabled(entity: DownloadLibraryEntity): boolean {
        return entity.kind !== 'series' && this.isPending(entity.item);
    }

    protected artworkUrl(entity: DownloadLibraryEntity): string | undefined {
        const raw =
            entity.kind === 'series' ? entity.posterUrl : entity.item.posterUrl;
        return raw?.trim() && !this.failedArtwork().has(entity.key)
            ? raw
            : undefined;
    }

    protected markArtworkFailed(
        entity: DownloadLibraryEntity,
        event: Event
    ): void {
        if (this.failedArtwork().has(entity.key)) {
            return;
        }
        this.failedArtwork.update((failed) => {
            const next = new Set(failed);
            next.add(entity.key);
            return next;
        });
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
