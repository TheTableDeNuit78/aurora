import { inject, Injectable, signal } from '@angular/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    XTREAM_DATA_SOURCE,
    type XtreamCategoryFromDb,
} from '../data-sources/xtream-data-source.interface';
import { XTREAM_SHEET_AHEAD_FRESH_MS } from './xtream-kept-sheets';

/** A sheet's kind, as its card asks it ahead: a film or a series. */
export type CategoryRowsAheadKind = 'vod' | 'series';

interface ReadAhead {
    readonly rows: readonly XtreamCategoryFromDb[];
    readonly at: number;
}

/**
 * 3R-FICHE-ACCUEIL-LIGNE-CATEGORIE-SAUTE-F5 (the 5th window, 12 Dec 2026;
 * Hugo, 18:32: « n'importe quel défaut qui donne des fausses choses ou ment
 * sur des trucs, etc. Pour le choix 530, faut le corriger. »): an account's
 * film or series categories, read from the local base while one of its
 * cards is hovered, focused or pressed (`XtreamSheetPrefetch.prefetchFrom`),
 * for the sheet's category line (« Films › … », `SheetCategoryNamesService`).
 * Opened from the home page after a start, no list in memory held the
 * account's categories: the line came a frame after the sheet's first one
 * and pushed its title down 24 px (`aurora-sheet-hover.e2e.ts`, « home
 * cold »).
 *
 * As `XtreamPositionsAhead`: trusted as long as a sheet answer read ahead
 * (`XTREAM_SHEET_AHEAD_FRESH_MS`), read again past it; the sheet's own read
 * still has the last word. Electron only — on the web `getAllCategories`
 * would ask the provider, and its lists hold every category already. One
 * read at a time per account and kind, none while a fresh one is kept; a
 * failed one keeps nothing. A signal: a sheet opened while the read runs
 * draws its line as soon as it answers. One entry per account and kind — a
 * handful —, so nothing is dropped.
 */
@Injectable({ providedIn: 'root' })
export class XtreamCategoryRowsAhead {
    private readonly dataSource = inject(XTREAM_DATA_SOURCE, {
        optional: true,
    });
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly kept = signal<ReadonlyMap<string, ReadAhead>>(new Map());
    private readonly reading = new Set<string>();

    /** Reads the account's categories of `kind` ahead, when it is worth it. */
    readAhead(
        playlistId: string,
        kind: CategoryRowsAheadKind,
        now = Date.now()
    ): void {
        const dataSource = this.dataSource;
        if (!dataSource || !this.runtime.supportsXtreamSqliteDataSource) return;
        const key = `${playlistId}|${kind}`;
        if (this.reading.has(key) || this.fresh(this.kept().get(key), now)) {
            return;
        }
        this.reading.add(key);
        const type = kind === 'vod' ? 'movies' : 'series';
        void Promise.resolve()
            .then(() => dataSource.getAllCategories(playlistId, type))
            .then(
                (rows) => {
                    this.reading.delete(key);
                    const next = new Map(this.kept());
                    // Dated when the read began: never trusted past it.
                    next.set(key, { rows: rows ?? [], at: now });
                    this.kept.set(next);
                },
                () => this.reading.delete(key)
            );
    }

    /**
     * The categories read ahead; undefined when they were never read, or
     * longer ago than a sheet answer is trusted ahead. Meant for a
     * `computed`: it reads them again once a read answers.
     */
    peek(
        playlistId: string,
        kind: CategoryRowsAheadKind,
        now = Date.now()
    ): readonly XtreamCategoryFromDb[] | undefined {
        const kept = this.kept().get(`${playlistId}|${kind}`);
        return kept && this.fresh(kept, now) ? kept.rows : undefined;
    }

    private fresh(kept: ReadAhead | undefined, now: number): boolean {
        return !!kept && now - kept.at <= XTREAM_SHEET_AHEAD_FRESH_MS;
    }
}
