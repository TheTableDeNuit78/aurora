import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    signal,
} from '@angular/core';

/**
 * The catalog sheet on the page, for one without an address of its own: a
 * Stalker portal's is drawn in its grid's place, on the grid's URL. The old
 * Aurora's sheet is the whole page, and an Xtream sheet's address hides the
 * categories (`hidesContextPanel`); the shell hides them here too, for as
 * long as the sheet is open.
 */
@Injectable({ providedIn: 'root' })
export class CatalogSheetService {
    private readonly sheets = signal(0);

    readonly isOpen = computed(() => this.sheets() > 0);

    /** Counts a sheet in until its component is destroyed. */
    hold(destroyRef: DestroyRef = inject(DestroyRef)): void {
        this.sheets.update((count) => count + 1);
        destroyRef.onDestroy(() => this.sheets.update((count) => count - 1));
    }
}
