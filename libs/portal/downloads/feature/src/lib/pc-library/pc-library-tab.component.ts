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
import { injectByteSizeText } from '@iptvnator/services';
import {
    PcLibraryService,
    PcLibraryTmdbService,
    withPcLibraryPoster,
} from '@iptvnator/services/pc-library';
import { TranslatePipe } from '@ngx-translate/core';
import { fromEvent, startWith } from 'rxjs';
import { foldForSearch } from '../library/download-library-layout';
import {
    runLibraryRescan,
    type LibraryRescanState,
} from '../library/library-rescan';
import { pcLibraryCard } from './pc-library-cards';

type PcLibraryKind = 'films' | 'series';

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
    private readonly router = inject(Router);
    private readonly sizeText = injectByteSizeText();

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
    private readonly matching = computed(() => {
        const wanted = foldForSearch(this.query());
        const named = <T extends PcLibraryTitle>(titles: readonly T[]) =>
            wanted
                ? titles.filter(({ title }) =>
                      foldForSearch(title).includes(wanted)
                  )
                : titles;
        const { films, series } = this.titles();
        return { films: named(films), series: named(series) };
    });

    /** Films first; the series when the disk has nothing else. */
    protected readonly kind = computed<PcLibraryKind>(() => {
        const { films, series } = this.titles();
        return (
            this.chosenKind() ??
            (films.length === 0 && series.length > 0 ? 'series' : 'films')
        );
    });
    protected readonly pills = computed(() => [
        {
            count: this.matching().films.length,
            kind: 'films' as const,
            labelKey: 'DOWNLOADS.LIBRARY.KIND.MOVIES',
        },
        {
            count: this.matching().series.length,
            kind: 'series' as const,
            labelKey: 'DOWNLOADS.LIBRARY.KIND.SERIES',
        },
    ]);
    protected readonly cards = computed<GridListItem[]>(() =>
        this.matching()[this.kind()].map((title) =>
            withPcLibraryPoster(
                pcLibraryCard(title),
                // Read when the card is drawn: a disk of a thousand films
                // asks for those on the screen.
                () => title.posterUrl ?? this.tmdb.poster(tmdbTitle(title))
            )
        )
    );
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

    private async load(): Promise<void> {
        this.failed.set(!(await this.library.load()));
    }
}

/** What TMDB is asked by: nothing of the files but their title. */
const tmdbTitle = ({ key, kind, title, tmdbId, year }: PcLibraryTitle) => ({
    key,
    kind,
    title,
    ...(tmdbId ? { tmdbId } : {}),
    ...(year ? { year } : {}),
});
