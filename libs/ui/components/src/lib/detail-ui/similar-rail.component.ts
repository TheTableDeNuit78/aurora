import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
    output,
} from '@angular/core';
import { FailedUntilBack } from '@iptvnator/services';
import { titleDisplay } from '@iptvnator/shared/interfaces';
import { TranslatePipe } from '@ngx-translate/core';
import { PosterTwins } from '../content-hero/poster-twins.service';
import { SheetPrefetchDirective } from '../sheet-prefetch/sheet-prefetch.directive';
import { DetailRailComponent } from './detail-rail.component';

/** One poster of the "Similar" row. */
export interface SimilarRailItem {
    readonly key: string;
    readonly title: string;
    readonly posterUrl: string | null;
    readonly year: number | null;
    /** Tooltip detail such as the playlist a cross-portal match lives in. */
    readonly tooltip?: string | null;
    /**
     * A film he has no file of (« Mes fichiers »): one of his accounts has
     * it, none does, or nobody knows yet. Only an offered one opens.
     */
    readonly elsewhere?: 'absent' | 'offered' | 'unknown';
}

/**
 * A card as the old row wrote it (RelatedRow.tsx:128-130,
 * notes/ecrans-ancien/fiche-film.md:172, 188-191): the title, the year under
 * it, the language framed on the poster. The title is the catalog's — the
 * film the card opens —, written clean as on the home page (`titleDisplay`):
 * « FR - Le Château de ma mère (1990) » reads « Le Château de ma mère »,
 * « 1990 » and a framed « FR » (seen in the exe on 23 Nov 2026: the whole
 * name, then « 1990 » again).
 */
interface SimilarRailCard<T> {
    readonly item: T;
    /** Without its language tag, quality tags, closing year or country. */
    readonly name: string;
    /** The year the catalog's name closes on (the film it opens), else TMDB's. */
    readonly year: number | null;
    /** The language framed on the poster (« FR », « Québec »), or null. */
    readonly language: string | null;
    /** Nothing to open. */
    readonly out: boolean;
}

/**
 * « Titres similaires »: the old sheet's 132px posters with the title and
 * year. Hosts map their
 * TMDB and cross-portal matches to `SimilarRailItem` and react to clicks.
 */
@Component({
    selector: 'app-similar-rail',
    imports: [DetailRailComponent, SheetPrefetchDirective, TranslatePipe],
    templateUrl: './similar-rail.component.html',
    styleUrl: './similar-rail.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SimilarRailComponent<T extends SimilarRailItem = SimilarRailItem> {
    private readonly twins = inject(PosterTwins);

    readonly title = input.required<string>();
    readonly items = input.required<readonly T[]>();
    /** The row's end-to-end hook: « Similaires » keeps its own, a saga has its. */
    readonly testId = input('tmdb-similar');

    readonly selected = output<T>();
    /**
     * C145 d2: the poster the pointer or the keyboard frame rests on for
     * 0.15 s (`urgent` once its main button is down): the host can fetch its
     * sheet before the click.
     */
    readonly itemPrefetch = output<{
        item: T;
        urgent: boolean;
    }>();

    private readonly failedPosters = new FailedUntilBack();

    readonly cards = computed<readonly SimilarRailCard<T>[]>(() =>
        this.items().map((item) => {
            const shown = titleDisplay(item.title);
            return {
                item,
                name: shown.name || item.title,
                year: shown.year ?? item.year,
                language: shown.language,
                out: !!item.elsewhere && item.elsewhere !== 'offered',
            };
        })
    );

    /**
     * Asked as the grids' cards and the sheet it opens ask theirs
     * (5-AFFICHES-TAILLE-RANGEES-FICHE-F8): lighter, and loaded once for all.
     */
    posterFor(item: SimilarRailItem): string | null {
        const failed = this.failedPosters.now();
        return (
            this.twins
                .cardAddresses(item.posterUrl)
                .find((url) => !failed.has(url)) ?? null
        );
    }

    markFailed(url: string): void {
        this.failedPosters.add(url);
    }
}
