import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    input,
} from '@angular/core';
import { pcLibraryTitles } from '@iptvnator/portal/shared/util';
import { PcLibraryService } from '@iptvnator/services/pc-library';
import { SimilarRailComponent } from '@iptvnator/ui/components';
import { TranslatePipe } from '@ngx-translate/core';
import { injectPcLibrarySagaRows } from './pc-library-saga-rows';

/**
 * « Saga — Star Wars » at the foot of a film's sheet of « Mes fichiers », as
 * on the sheet of an account's film: the other films of its saga that he can
 * open, on his disk or at his provider's. None: no row.
 */
@Component({
    selector: 'app-pc-library-saga-row',
    imports: [SimilarRailComponent, TranslatePipe],
    template: `
        @if (row(); as saga) {
            <app-similar-rail
                testId="pc-library-saga"
                [title]="
                    saga.name
                        ? ('XTREAM.SAGA' | translate: { name: saga.name })
                        : ('XTREAM.SAGA_UNNAMED' | translate)
                "
                [items]="saga.items"
                (selected)="sagas.open($event)"
            />
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PcLibrarySagaRowComponent {
    private readonly library = inject(PcLibraryService);
    /** The film whose sheet is open. */
    readonly filmKey = input.required<string>();

    private readonly films = computed(
        () => pcLibraryTitles(this.library.contents()?.files ?? []).films
    );
    protected readonly sagas = injectPcLibrarySagaRows(this.films);
    protected readonly row = computed(() => this.sagas.around(this.filmKey()));
}
