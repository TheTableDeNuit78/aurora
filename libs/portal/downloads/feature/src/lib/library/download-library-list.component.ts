import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    model,
    output,
    signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
    formatByteAmount,
    injectTranslationTick,
    type DownloadItem,
} from '@iptvnator/services';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { DownloadItemAction } from '../download-actions';
import {
    libraryArtwork,
    type DownloadLibraryEntity,
    type DownloadSeriesCardViewModel,
} from '../download-library.viewmodel';
import { libraryGroupOf, libraryTitle } from './download-library-layout';
import {
    libraryProgressOf,
    type LibraryPositionIndex,
} from './download-library-progress';
import {
    DEFAULT_LIBRARY_SORT,
    nextLibrarySort,
    sortLibrary,
    type LibrarySort,
    type LibrarySortKey,
} from './download-library-sort';

/** « 1,2 Go »: the number never parts from its unit. */
const NO_BREAK_SPACE = '\u00a0';

const KIND_LABELS: Readonly<Record<DownloadLibraryEntity['kind'], string>> = {
    movie: 'DOWNLOADS.LIBRARY.SORTE.MOVIE',
    series: 'DOWNLOADS.LIBRARY.SORTE.SERIES',
    episode: 'DOWNLOADS.LIBRARY.SORTE.EPISODE',
    catchup: 'DOWNLOADS.LIBRARY.SORTE.REPLAY',
};

interface LibraryListColumn {
    readonly key: LibrarySortKey;
    readonly labelKey: string;
}

const COLUMNS: readonly LibraryListColumn[] = [
    { key: 'title', labelKey: 'DOWNLOADS.LIBRARY.LIST.TITLE' },
    { key: 'kind', labelKey: 'DOWNLOADS.LIBRARY.LIST.KIND' },
    { key: 'size', labelKey: 'DOWNLOADS.LIBRARY.LIST.SIZE' },
];

/** « 1 h 52 », « 38 min »: the mock-up's lengths and what is left. */
function minutesText(minutes: number): string {
    const hours = Math.floor(minutes / 60);
    const rest = Math.round(minutes % 60);
    return hours > 0
        ? `${hours}${NO_BREAK_SPACE}h${NO_BREAK_SPACE}${String(rest).padStart(2, '0')}`
        : `${rest}${NO_BREAK_SPACE}min`;
}

/**
 * « Liste » of the « Bibliothèque » (mock-up Idée 4, `.tab`): one row per
 * film, series or archive — its small poster, its title, its kind, its size,
 * « Où vous en êtes » (C66 2 B: how far it was watched in streaming) — and
 * the headers that sort it, the size first and biggest first. The row's
 * buttons are the posters' own actions: play (a series: its episodes) and
 * remove from the manager.
 */
@Component({
    selector: 'app-download-library-list',
    standalone: true,
    imports: [MatIconModule, MatTooltipModule, TranslatePipe],
    templateUrl: './download-library-list.component.html',
    styleUrl: './download-library-list.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { '[class.has-bar]': 'chosen().length > 0' },
})
export class DownloadLibraryListComponent {
    readonly entities = input.required<readonly DownloadLibraryEntity[]>();
    readonly pendingIds = input<ReadonlySet<number>>(new Set());
    /** What was watched, by source: read once, by the tab. */
    readonly positions = input<ReadonlyMap<string, LibraryPositionIndex>>(
        new Map()
    );
    readonly itemAction = output<DownloadItemAction>();
    readonly openRequested = output<DownloadItem>();
    readonly episodesOpened = output<DownloadSeriesCardViewModel>();
    /**
     * The bar's « Retirer du disque » (C66 3 B): every file of the chosen
     * rows (a series: its episodes), to delete after a confirmation.
     */
    readonly removeMany = output<readonly DownloadItem[]>();
    /** The bar's « Déplacer vers… » (idea 145): the same files. */
    readonly canRelocate = input(false);
    readonly relocateMany = output<readonly DownloadItem[]>();

    readonly sort = signal<LibrarySort>(DEFAULT_LIBRARY_SORT);
    /** The ticked rows, by key; a row filtered out is no longer chosen. */
    readonly selected = model<ReadonlySet<string>>(new Set());
    protected readonly columns = COLUMNS;
    protected readonly kindLabels = KIND_LABELS;
    protected readonly failedArtwork = signal<ReadonlySet<string>>(new Set());

    private readonly translate = inject(TranslateService);
    private readonly languageChange = injectTranslationTick();
    private readonly language = computed(() => {
        this.languageChange();
        return this.translate.currentLang || this.translate.defaultLang || 'fr';
    });

    protected readonly rows = computed(() =>
        sortLibrary(this.entities(), this.sort())
    );
    protected readonly sizes = computed(() => {
        this.language();
        return new Map(
            this.entities().map((entity) => [
                entity.key,
                this.sizeText(entity.trackedBytes),
            ])
        );
    });

    /** « Où vous en êtes », by row key; null leaves the cell empty. */
    protected readonly progress = computed(() => {
        const sources = this.positions();
        return new Map(
            this.entities().map((entity) => [
                entity.key,
                libraryProgressOf(entity, sources),
            ])
        );
    });

    protected readonly chosen = computed(() => {
        const selected = this.selected();
        // In the order on screen: the bar names them as they are read.
        return this.rows().filter((entity) => selected.has(entity.key));
    });
    protected readonly chosenSize = computed(() => {
        this.language();
        return this.sizeText(
            this.chosen().reduce(
                (sum, entity) =>
                    sum +
                    (Number.isFinite(entity.trackedBytes) &&
                    entity.trackedBytes > 0
                        ? entity.trackedBytes
                        : 0),
                0
            )
        );
    });
    /** « Les Cartographes, Canal Saint-Ours (saison 2) », as in the mock-up. */
    protected readonly chosenTitles = computed(() => {
        this.languageChange();
        return this.chosen()
            .map((entity) =>
                entity.kind === 'series' && entity.lastSeason !== undefined
                    ? this.translate.instant(
                          'DOWNLOADS.LIBRARY.CHOSEN_SEASON',
                          { title: entity.title, season: entity.lastSeason }
                      )
                    : libraryTitle(entity)
            )
            .join(', ');
    });

    protected isChosen(entity: DownloadLibraryEntity): boolean {
        return this.selected().has(entity.key);
    }

    protected toggle(entity: DownloadLibraryEntity): void {
        this.selected.update((selected) => {
            const next = new Set(selected);
            if (!next.delete(entity.key)) next.add(entity.key);
            return next;
        });
    }

    protected clearChosen(): void {
        this.selected.set(new Set());
    }

    protected removeChosen(): void {
        const items = this.chosenItems();
        if (items.length > 0) this.removeMany.emit(items);
    }

    protected relocateChosen(): void {
        const items = this.chosenItems();
        if (items.length > 0) this.relocateMany.emit(items);
    }

    /** Every file of the ticked rows. */
    private chosenItems(): DownloadItem[] {
        // No `flatMap`: the app's TypeScript target predates ES2019.
        const items: DownloadItem[] = [];
        for (const entity of this.chosen()) {
            if (entity.kind === 'series') items.push(...entity.members);
            else items.push(entity.item);
        }
        return items;
    }

    protected sortBy(key: LibrarySortKey): void {
        this.sort.update((current) => nextLibrarySort(current, key));
    }

    protected ariaSort(key: LibrarySortKey): string {
        const sort = this.sort();
        if (sort.key !== key) return 'none';
        return sort.direction === 'asc' ? 'ascending' : 'descending';
    }

    protected title(entity: DownloadLibraryEntity): string {
        return libraryTitle(entity);
    }

    protected group(entity: DownloadLibraryEntity): string {
        return libraryGroupOf(entity);
    }

    protected representative(entity: DownloadLibraryEntity): DownloadItem {
        return entity.kind === 'series' ? entity.representative : entity.item;
    }

    protected artwork(entity: DownloadLibraryEntity): string | undefined {
        return libraryArtwork(entity, this.failedArtwork());
    }

    protected markArtworkFailed(url: string): void {
        this.failedArtwork.update((failed) => new Set(failed).add(url));
    }

    /** « 1 h 52 » for a film whose length is known, as in the mock-up. */
    protected duration(entity: DownloadLibraryEntity): string {
        if (entity.kind !== 'movie') return '';
        const minutes = entity.item.metadataSnapshot?.durationMinutes;
        if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return '';
        return minutesText(minutes);
    }

    protected minutes(minutes: number): string {
        return minutesText(minutes);
    }

    protected isPending(entity: DownloadLibraryEntity): boolean {
        return this.pendingIds().has(this.representative(entity).id);
    }

    protected open(entity: DownloadLibraryEntity): void {
        if (this.isPending(entity)) return;
        const item = this.representative(entity);
        if (item.contentType === 'catchup') {
            this.itemAction.emit({ type: 'play', item });
        } else {
            this.openRequested.emit(item);
        }
    }

    protected play(entity: DownloadLibraryEntity): void {
        if (entity.kind === 'series') {
            this.episodesOpened.emit(entity);
        } else if (!this.isPending(entity)) {
            this.itemAction.emit({ type: 'play', item: entity.item });
        }
    }

    protected remove(entity: DownloadLibraryEntity): void {
        if (entity.kind !== 'series' && !this.isPending(entity)) {
            this.itemAction.emit({ type: 'remove', item: entity.item });
        }
    }

    protected episodeCountKey(count: number): string {
        return count === 1
            ? 'DOWNLOADS.EPISODE_COUNT_ONE'
            : 'DOWNLOADS.EPISODE_COUNT_OTHER';
    }

    private sizeText(bytes: number): string {
        const amount = formatByteAmount(bytes, this.language());
        return (
            amount.value +
            NO_BREAK_SPACE +
            this.translate.instant('DOWNLOADS.THROUGHPUT.UNIT.' + amount.unit)
        );
    }
}
