import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
} from '@angular/core';
import { PcFilmsService } from '@iptvnator/services';
import { MetaChipComponent } from '@iptvnator/ui/components';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * Idea 137: on the phone's sheet, « Sur ton PC » — the film, or an episode of
 * the series, is downloaded there: « Lire » plays it from the PC. The sheet
 * asks the PC again when it opens: a file deleted since is not promised.
 */
@Component({
    selector: 'app-pc-film-chip',
    imports: [MetaChipComponent, TranslatePipe],
    template: `
        @if (onPc()) {
            <app-meta-chip variant="status" data-test-id="detail-on-pc">
                {{ 'DOWNLOADS.ON_PC' | translate }}
            </app-meta-chip>
        }
    `,
    styles: ':host { display: contents; }',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcFilmChipComponent {
    private readonly pcFilms = inject(PcFilmsService);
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

    constructor() {
        void this.pcFilms.refresh();
    }
}
