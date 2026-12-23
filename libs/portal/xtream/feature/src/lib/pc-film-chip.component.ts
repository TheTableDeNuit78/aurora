import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    inject,
    input,
} from '@angular/core';
import {
    pcDownloadTextKey,
    PcDownloadsService,
    PcFilmsService,
} from '@iptvnator/services/pc-films';
import { MetaChipComponent } from '@iptvnator/ui/components';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * Idea 137: on the phone's sheet, « Sur ton PC » — the film, or an episode of
 * the series, is downloaded there: « Lire » plays it from the PC. The sheet
 * asks the PC again when it opens: a file deleted since is not promised.
 * Idea 143: a film on its way there says how far it is; a series says it on
 * its episodes' rows, which this chip keeps up to date while it is there.
 */
@Component({
    selector: 'app-pc-film-chip',
    imports: [MetaChipComponent, TranslatePipe],
    template: `
        @if (onPc()) {
            <app-meta-chip variant="status" data-test-id="detail-on-pc">
                {{ 'DOWNLOADS.ON_PC' | translate }}
            </app-meta-chip>
        } @else if (coming(); as film) {
            <app-meta-chip variant="status" data-test-id="detail-to-pc">
                {{ textKey(film) | translate: { percent: film.percent } }}
            </app-meta-chip>
        }
    `,
    styles: ':host { display: contents; }',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcFilmChipComponent {
    private readonly pcFilms = inject(PcFilmsService);
    private readonly pcDownloads = inject(PcDownloadsService);
    protected readonly textKey = pcDownloadTextKey;
    readonly playlistId = input<string>();
    readonly movieId = input<number>();
    readonly seriesId = input<number | string>();

    protected readonly onPc = computed(() =>
        this.pcFilms
            .films()
            .some(
                (film) =>
                    film.playlistId === this.playlistId() &&
                    (film.series
                        ? film.series.xtreamId === Number(this.seriesId())
                        : film.xtreamId === this.movieId())
            )
    );

    protected readonly coming = computed(() => {
        const movieId = this.movieId();
        return movieId === undefined
            ? undefined
            : this.pcDownloads.find('vod', movieId, this.playlistId());
    });

    constructor() {
        void this.pcFilms.refresh();
        inject(DestroyRef).onDestroy(this.pcDownloads.watch());
    }
}
