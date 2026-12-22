import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { injectTranslationTick, type DownloadItem } from '@iptvnator/services';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { DownloadItemAction } from '../download-actions';
import {
    DownloadLibraryComponent,
    type LibraryRescanState,
} from '../download-library.component';
import type {
    DownloadLibraryEntity,
    DownloadSeriesCardViewModel,
} from '../download-library.viewmodel';
import { formatByteAmount } from '../throughput/throughput-format';
import { DownloadLibraryListComponent } from './download-library-list.component';
import {
    filterLibrary,
    libraryGroupOf,
    librarySpace,
    type LibraryGroupKind,
} from './download-library-layout';

/** « 1,2 Go »: the number never parts from its unit. */
const NO_BREAK_SPACE = '\u00a0';

/**
 * Where « Affiches / Liste » is kept between two visits: the Library page's
 * key, kept, so the choice made there stays.
 */
export const LIBRARY_VIEW_STORAGE_KEY = 'aurora-library-view';

type LibraryView = 'posters' | 'list';

/** The posters unless « Liste » was chosen, whatever else is stored. */
function readLibraryView(): LibraryView {
    try {
        return localStorage.getItem(LIBRARY_VIEW_STORAGE_KEY) === 'list'
            ? 'list'
            : 'posters';
    } catch {
        return 'posters';
    }
}

/** The pills of the validated mock-up (Idée 4), in its order. */
export type LibraryKindFilter = 'all' | LibraryGroupKind;

const KIND_ORDER: readonly LibraryKindFilter[] = [
    'all',
    'movies',
    'series',
    'replays',
];

const KIND_KEYS: Readonly<Record<LibraryKindFilter, string>> = {
    all: 'DOWNLOADS.LIBRARY.KIND.ALL',
    movies: 'DOWNLOADS.LIBRARY.KIND.MOVIES',
    series: 'DOWNLOADS.LIBRARY.KIND.SERIES',
    replays: 'DOWNLOADS.LIBRARY.KIND.REPLAYS',
};

export interface LibraryKindPill {
    readonly kind: LibraryKindFilter;
    readonly labelKey: string;
    readonly count: number;
}

/**
 * The pills under the title: « Tout », « Films », « Séries » always, the TV
 * archives only when there is one (the mock-up has none). Each counts what
 * the title filter leaves, like the mock-up's « Tout 7 ».
 */
export function libraryKindPills(
    entities: readonly DownloadLibraryEntity[]
): readonly LibraryKindPill[] {
    const counts = new Map<LibraryKindFilter, number>([['all', 0]]);
    for (const entity of entities) {
        const kind = libraryGroupOf(entity);
        counts.set(kind, (counts.get(kind) ?? 0) + 1);
        counts.set('all', (counts.get('all') ?? 0) + 1);
    }
    return KIND_ORDER.filter(
        (kind) => kind !== 'replays' || (counts.get(kind) ?? 0) > 0
    ).map((kind) => ({
        kind,
        labelKey: KIND_KEYS[kind],
        count: counts.get(kind) ?? 0,
    }));
}

export function filterLibraryKind(
    entities: readonly DownloadLibraryEntity[],
    kind: LibraryKindFilter
): readonly DownloadLibraryEntity[] {
    return kind === 'all'
        ? entities
        : entities.filter((entity) => libraryGroupOf(entity) === kind);
}

/**
 * The « Sur le disque » tab of Téléchargements (C205 b, C215 a, Hugo, 29 Nov
 * 2026 at 20:48: « c'est la bibliothèque qu'on supprime […] garder les options
 * qui nous servira pour l'écran de téléchargement »): the Library page is
 * gone, what it offered is here — the size and the file count of the
 * mock-up (`notes/maquettes-validees/telechargements.html#disque-affiches`),
 * its title filter, its pills, « Affiches / Liste », « Rescanner ». The
 * posters underneath are IPTVnator's library, the same actions and the same
 * dialogs.
 */
@Component({
    selector: 'app-download-disk-tab',
    standalone: true,
    imports: [
        DownloadLibraryComponent,
        DownloadLibraryListComponent,
        MatIconModule,
        TranslatePipe,
    ],
    templateUrl: './download-disk-tab.component.html',
    styleUrl: './download-disk-tab.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DownloadDiskTabComponent {
    readonly entities = input.required<readonly DownloadLibraryEntity[]>();
    /** False until the downloads and the sources have been read once. */
    readonly loaded = input(true);
    readonly pendingIds = input<ReadonlySet<number>>(new Set());
    readonly rescanState = input<LibraryRescanState>('idle');
    readonly itemAction = output<DownloadItemAction>();
    readonly openRequested = output<DownloadItem>();
    readonly episodesOpened = output<DownloadSeriesCardViewModel>();
    readonly rescanRequested = output<void>();
    /** The list's bar: the chosen files to delete from the disk (C66 3 B). */
    readonly removeMany = output<readonly DownloadItem[]>();

    readonly query = signal('');
    readonly kind = signal<LibraryKindFilter>('all');
    /**
     * « Affiches » (IPTVnator's posters) or « Liste » (the mock-up's rows),
     * as chosen at the last visit: leaving the screen no longer brings the
     * posters back (seen on 20 Nov 2026). Kept like the Films and Séries grid
     * or list (`catalog-view-options.ts`); a storage that refuses keeps the
     * choice for this page only.
     */
    readonly view = signal<LibraryView>(readLibraryView());

    private readonly translate = inject(TranslateService);
    private readonly languageChange = injectTranslationTick();
    private readonly language = computed(() => {
        this.languageChange();
        return this.translate.currentLang || this.translate.defaultLang || 'fr';
    });

    /** « 13,3 Go · 14 fichiers »: everything on the disk, whatever is hidden. */
    protected readonly total = computed(() => {
        const space = librarySpace(this.entities());
        return { files: space.files, size: this.sizeText(space.total) };
    });
    private readonly matching = computed(() =>
        filterLibrary(this.entities(), this.query())
    );
    protected readonly pills = computed(() =>
        libraryKindPills(this.matching())
    );
    protected readonly visible = computed(() =>
        filterLibraryKind(this.matching(), this.kind())
    );

    protected setQuery(event: Event): void {
        this.query.set((event.target as HTMLInputElement | null)?.value ?? '');
    }

    protected clearQuery(): void {
        this.query.set('');
    }

    protected chooseView(view: LibraryView): void {
        this.view.set(view);
        try {
            localStorage.setItem(LIBRARY_VIEW_STORAGE_KEY, view);
        } catch {
            // Kept for this page only.
        }
    }

    protected chooseKind(kind: LibraryKindFilter): void {
        this.kind.set(kind);
    }

    protected requestRescan(): void {
        if (this.rescanState() !== 'busy') {
            this.rescanRequested.emit();
        }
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
