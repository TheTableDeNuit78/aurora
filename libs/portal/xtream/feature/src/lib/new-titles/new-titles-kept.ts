import { Injectable } from '@angular/core';
import type { XtreamNewTitlesShown } from './xtream-new-titles-load';

function said({ movies, series, categoryNames }: XtreamNewTitlesShown): string {
    return JSON.stringify([movies, series, [...(categoryNames ?? [])]]);
}

/**
 * The titles the page showed last, of one list: opened again, it draws them in
 * its first picture, and reads the database all the same. It came empty at
 * each visit, a Back from a sheet too
 * (5-NOUVEAUTES-REVENUE-DES-LA-1RE-IMAGE-F4).
 */
@Injectable({ providedIn: 'root' })
export class NewTitlesKept {
    private kept: { list: string; shown: XtreamNewTitlesShown } | null = null;

    last(list: string): XtreamNewTitlesShown | null {
        return this.kept?.list === list ? this.kept.shown : null;
    }

    /** The database's answer; the kept one if it says the same: nothing is drawn again. */
    keep(list: string, answer: XtreamNewTitlesShown): XtreamNewTitlesShown {
        const last = this.last(list);
        const shown = last && said(last) === said(answer) ? last : answer;
        this.kept = { list, shown };
        return shown;
    }
}
