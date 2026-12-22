import { Injectable, signal } from '@angular/core';

/**
 * C338 a (Hugo, 4 Dec 2026 at 00:47: « Fin de passe »): when the Films and
 * Séries grids sort again on the names TMDB gave their cards (C337 a). The
 * names come by packets of 25 during a pass; the grid must not move with each
 * of them, only when this count moves: the names read at the start, the TMDB
 * cache emptied, TMDB or the language switched, a sheet's choice followed, a
 * pass or a poster look-up ended having changed a name. No dependency: the
 * catalog's store reads it without pulling the TMDB services in.
 */
@Injectable({ providedIn: 'root' })
export class TmdbCardNamesTick {
    private readonly count = signal(0);

    /** Moves by one at each moment the grids sort again. */
    readonly version = this.count.asReadonly();

    bump(): void {
        this.count.update((value) => value + 1);
    }
}
