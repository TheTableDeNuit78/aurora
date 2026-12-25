import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import {
    GridListComponent,
    type GridListItem,
} from '@iptvnator/portal/shared/ui';
import {
    injectEntryNote,
    pcLibraryTitles,
    type PcLibraryTitle,
} from '@iptvnator/portal/shared/util';
import { injectByteSizeText, injectTranslationTick } from '@iptvnator/services';
import {
    PcLibraryService,
    PcLibraryTmdbService,
    pcLibraryTmdbTitle,
    withPcLibraryPoster,
} from '@iptvnator/services/pc-library';
import { phoneUpright, SimilarRailComponent } from '@iptvnator/ui/components';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { fromEvent, startWith } from 'rxjs';
import { foldForSearch } from '../library/download-library-layout';
import {
    runLibraryRescan,
    type LibraryRescanState,
} from '../library/library-rescan';
import { PcLibraryBetterQualityService } from './pc-library-better-quality.service';
import { pcLibraryCard } from './pc-library-cards';
import { injectPcLibrarySagaRows } from './pc-library-saga-rows';

type PcLibraryKind = 'films' | 'sagas' | 'series';

/** What the tab was left on. */
interface PcLibraryLeftOn {
    query: string;
    kind: PcLibraryKind | null;
}

const sameJson = (a: unknown, b: unknown): boolean =>
    JSON.stringify(a) === JSON.stringify(b);

/**
 * « Mes fichiers » (Hugo, 25 Dec 2026 at 16:08), the third tab of
 * « Téléchargements »: the films and series that were already on his disks,
 * drawn as in Films and Séries. On the PC he chooses the folders; its phone
 * shows the same titles, and chooses nothing.
 */
@Component({
    selector: 'app-pc-library-tab',
    imports: [
        GridListComponent,
        MatIconModule,
        MatTooltipModule,
        SimilarRailComponent,
        TranslatePipe,
    ],
    templateUrl: './pc-library-tab.component.html',
    // Its head and its pills are those of « Sur le disque ».
    styleUrls: [
        '../library/download-disk-tab.component.scss',
        './pc-library-tab.component.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcLibraryTabComponent {
    protected readonly library = inject(PcLibraryService);
    private readonly tmdb = inject(PcLibraryTmdbService);
    private readonly betterQuality = inject(PcLibraryBetterQualityService);
    private readonly router = inject(Router);
    private readonly translate = inject(TranslateService);
    private readonly languageTick = injectTranslationTick();
    private readonly sizeText = injectByteSizeText();
    /** Its cards draw no quality: none is looked for. */
    private readonly phone = phoneUpright();

    /** A Back from a sheet finds the same titles, so its place among them. */
    private readonly left: PcLibraryLeftOn | undefined =
        injectEntryNote<PcLibraryLeftOn>('downloadsFiles', () => ({
            kind: this.chosenKind(),
            query: this.query(),
        })).read();
    protected readonly query = signal(this.left?.query ?? '');
    private readonly chosenKind = signal<PcLibraryKind | null>(
        this.left?.kind ?? null
    );
    /** The PC did not answer, or could not read what it keeps. */
    protected readonly failed = signal(false);
    protected readonly adding = signal(false);
    protected readonly rescanState = signal<LibraryRescanState>('idle');

    /**
     * Each part apart: the list is answered again at each reading of the
     * disk, and the grid is only drawn again for files that changed.
     */
    private readonly files = computed(
        () => this.library.contents()?.files ?? [],
        { equal: sameJson }
    );
    protected readonly folders = computed(
        () => this.library.contents()?.folders ?? [],
        { equal: sameJson }
    );
    private readonly titles = computed(() => pcLibraryTitles(this.files()));
    private readonly isNamed = computed(() => {
        const wanted = foldForSearch(this.query());
        return (name: string) =>
            !wanted || foldForSearch(name).includes(wanted);
    });
    private readonly matching = computed(() => {
        const isNamed = this.isNamed();
        const named = <T extends PcLibraryTitle>(titles: readonly T[]) =>
            titles.filter(({ title }) => isNamed(title));
        const { films, series } = this.titles();
        return { films: named(films), series: named(series) };
    });

    protected readonly sagas = injectPcLibrarySagaRows(
        () => this.titles().films
    );
    private readonly hasSagas = computed(
        () => this.sagas.isAvailable() && this.titles().films.length > 0
    );

    /** Films first; the series when the disk has nothing else. */
    protected readonly kind = computed<PcLibraryKind>(() => {
        const { films, series } = this.titles();
        const chosen = this.chosenKind();
        if (chosen && (chosen !== 'sagas' || this.hasSagas())) return chosen;
        return films.length === 0 && series.length > 0 ? 'series' : 'films';
    });
    protected readonly pills = computed(() => [
        {
            count: this.matching().films.length,
            kind: 'films' as const,
            labelKey: 'DOWNLOADS.LIBRARY.KIND.MOVIES',
        },
        // Without a number: counting them asks TMDB for every film.
        ...(this.hasSagas()
            ? [
                  {
                      count: null,
                      kind: 'sagas' as const,
                      labelKey: 'DOWNLOADS.PC_FILES.SAGAS',
                  },
              ]
            : []),
        {
            count: this.matching().series.length,
            kind: 'series' as const,
            labelKey: 'DOWNLOADS.LIBRARY.KIND.SERIES',
        },
    ]);
    protected readonly cards = computed<GridListItem[]>(() => {
        const kind = this.kind();
        const titles: readonly PcLibraryTitle[] =
            kind === 'sagas' ? [] : this.matching()[kind];
        return titles.map((title) => {
            const { posterUrl, year } = title;
            const asked = pcLibraryTmdbTitle(title);
            // All read when the card is drawn: a disk of a thousand films
            // asks for those on the screen, TMDB for those without a picture
            // beside them.
            return withPcLibraryPoster(
                pcLibraryCard(
                    title,
                    () => (posterUrl ? year : this.tmdb.year(asked)),
                    computed(() => this.offeredQuality(title))
                ),
                () => posterUrl ?? this.tmdb.poster(asked)
            );
        });
    });
    /** By the saga's name, or by one of its films'. */
    protected readonly sagaRows = computed(() => {
        const isNamed = this.isNamed();
        return this.sagas
            .all()
            .rows.filter(
                ({ items, name }) =>
                    isNamed(name ?? '') ||
                    items.some(({ title }) => isNamed(title))
            );
    });
    protected readonly total = computed(() => {
        const files = this.files();
        const bytes = files.reduce((sum, file) => sum + file.sizeBytes, 0);
        return { files: files.length, size: this.sizeText(bytes) };
    });

    /** What is said instead of the grid; `null`: there are titles to draw. */
    protected readonly state = computed(() => {
        const contents = this.library.contents();
        if (!contents) return this.failed() ? 'failed' : 'loading';
        if (this.files().length > 0) {
            if (this.kind() === 'sagas') return this.sagasState();
            return this.cards().length > 0 ? null : 'no-match';
        }
        // The folders stay on the PC: its phone is told none.
        if (!this.library.can('pcLibraryAddFolder')) return 'phone-empty';
        if (contents.folders.length === 0) return 'no-folder';
        if (contents.reading) return 'reading';
        return contents.folders.every(({ missing }) => missing)
            ? 'missing'
            : 'nothing';
    });

    /** Said beside the filter, where it moves nothing. */
    protected readonly statusKey = computed(() => {
        const contents = this.library.contents();
        if (this.failed() && contents) return 'DOWNLOADS.PC_FILES.FAILED';
        if (this.adding() && contents?.reading) {
            return 'DOWNLOADS.PC_FILES.READING';
        }
        if (this.rescanState() === 'done') return 'DOWNLOADS.LIBRARY.RESCANNED';
        return this.state() === 'sagas' && this.sagas.all().sorting
            ? 'DOWNLOADS.PC_FILES.SAGAS_SORTING'
            : null;
    });

    constructor() {
        // On opening, and when he comes back from the Explorer.
        fromEvent(window, 'focus')
            .pipe(startWith(null), takeUntilDestroyed())
            .subscribe(() => void this.load());
    }

    protected setQuery(event: Event): void {
        this.query.set((event.target as HTMLInputElement | null)?.value ?? '');
    }

    protected chooseKind(kind: PcLibraryKind): void {
        this.chosenKind.set(kind);
    }

    protected async rescan(): Promise<void> {
        let read = false;
        await runLibraryRescan(this.rescanState, {
            hasAuthoritativeDownloadList: () => read,
            loadDownloads: async () => {
                read = await this.library.rescan();
                this.failed.set(!read);
            },
        });
    }

    /** `false` is also his « Annuler »: nothing to say. */
    protected async addFolder(): Promise<void> {
        if (this.adding()) return;
        this.adding.set(true);
        try {
            if (await this.library.addFolder()) this.failed.set(false);
        } finally {
            this.adding.set(false);
        }
    }

    protected async removeFolder(path: string): Promise<void> {
        this.failed.set(!(await this.library.removeFolder(path)));
    }

    protected open({ id }: GridListItem): void {
        void this.router.navigate(
            ['/workspace', 'downloads', 'files', String(id)],
            { state: { returnUrl: this.router.url } }
        );
    }

    /**
     * « 4K dispo »: « 4K » alone would say it of his file. Looked for by the
     * name TMDB gives the film, so once it has answered.
     */
    private offeredQuality(title: PcLibraryTitle): string | null {
        if (title.kind !== 'film' || this.phone()) return null;
        const asked = pcLibraryTmdbTitle(title);
        if (!title.posterUrl && this.tmdb.waiting(asked)) return null;
        const quality = this.betterQuality.badge(title, this.tmdb.known(asked));
        this.languageTick();
        return (
            quality &&
            this.translate.instant('DOWNLOADS.PC_FILES.BETTER_BADGE', {
                quality,
            })
        );
    }

    private sagasState() {
        if (this.sagaRows().length > 0) return 'sagas';
        if (this.sagas.all().sorting) return 'sagas-sorting';
        return this.query().trim() ? 'no-match' : 'no-saga';
    }

    private async load(): Promise<void> {
        this.failed.set(!(await this.library.load()));
    }
}
