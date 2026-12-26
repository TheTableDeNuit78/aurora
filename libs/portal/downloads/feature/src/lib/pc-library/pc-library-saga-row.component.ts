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
 * « Saga — Star Wars » at the foot of the sheet of a film he has, of « Mes
 * fichiers » or downloaded by Aurora, as on the sheet of an account's film: the
 * other films of its saga that he can open, on his disk or at his provider's.
 * None: no row.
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
    /** The film whose sheet is open: its key among his films. */
    readonly filmKey = input.required<string>();

    private readonly films = computed(
        () => pcLibraryTitles(this.library.contents()?.files ?? []).films
    );
    protected readonly sagas = injectPcLibrarySagaRows(this.films);
    /** Before « Mes fichiers » is read, its films would be proposed to him. */
    protected readonly row = computed(() =>
        this.library.contents() ? this.sagas.around(this.filmKey()) : null
    );

    constructor() {
        if (!this.library.contents()) void this.library.load();
    }
}
