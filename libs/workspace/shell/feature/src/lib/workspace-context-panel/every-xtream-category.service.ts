import { inject, Injectable, signal } from '@angular/core';
import {
    type DbCategoryType,
    XTREAM_DATA_SOURCE,
    type XtreamCategoryFromDb,
} from '@iptvnator/portal/xtream/data-access';

/** Kept from one launch to the next: the last count of each list. */
export const FOREIGN_HIDDEN_KEY = 'aurora:categories:foreign-hidden';

/** An account's films, series or channels. */
export interface CategoryListRequest {
    readonly key: string;
    readonly playlistId: string;
    readonly type: DbCategoryType;
}

interface EveryCategory {
    readonly categories: readonly XtreamCategoryFromDb[];
    /** The column's own list when they were read; null once it changed. */
    readonly shown: object | null;
}

const TYPES: Readonly<Record<string, DbCategoryType | undefined>> = {
    vod: 'movies',
    series: 'series',
    live: 'live',
};

/** The list a section of an account shows; null where it shows none. */
export function categoryListRequest(
    playlistId: string,
    section: string
): CategoryListRequest | null {
    const type = TYPES[section];
    return type ? { key: `${playlistId}\n${type}`, playlistId, type } : null;
}

/**
 * 5-CATEGORIES-LIGNE-AUTRE-LANGUE-TARD-F3: every category of a list, the
 * hidden ones too, as the base said last — for the three parts of the column
 * that read it: « ⊘ 12 d'une autre langue » under « Tout », the notice at its
 * top, and the number of its button. Each read it alone at every visit, and
 * the line came after the list, which it pushed down under the pointer.
 *
 * Now what was read last is there from the first image; it is read again
 * behind, once for the three, and that answer has the last word. The count
 * of the line is kept from one launch to the next too: after a start, the
 * base reads the whole catalog first.
 */
@Injectable({ providedIn: 'root' })
export class EveryXtreamCategoryService {
    private readonly dataSource = inject(XTREAM_DATA_SOURCE, {
        optional: true,
    });
    private readonly lists = signal<ReadonlyMap<string, EveryCategory>>(
        new Map()
    );
    private readonly foreign =
        signal<Readonly<Record<string, number>>>(readForeignHidden());
    private readonly reads = new Map<
        string,
        {
            readonly shown: object;
            readonly categories: Promise<readonly XtreamCategoryFromDb[]>;
        }
    >();

    /** What the base said last of this list; null before its first read. */
    known(key: string): EveryCategory | null {
        return this.lists().get(key) ?? null;
    }

    /**
     * Reads the list again: one read for all who ask it while the column
     * shows the same list, `shown`. An answer older than another read says
     * nothing any more.
     */
    read(
        { key, playlistId, type }: CategoryListRequest,
        shown: object
    ): Promise<readonly XtreamCategoryFromDb[]> {
        const running = this.reads.get(key);
        if (running?.shown === shown) return running.categories;
        if (!this.dataSource) return Promise.reject(new Error('No catalog'));
        const isLast = () => this.reads.get(key)?.categories === categories;
        const categories: Promise<readonly XtreamCategoryFromDb[]> =
            this.dataSource
                .getAllCategories(playlistId, type)
                .then((rows) => {
                    if (isLast()) this.keep(key, { categories: rows, shown });
                    return rows;
                })
                .finally(() => {
                    if (isLast()) this.reads.delete(key);
                });
        this.reads.set(key, { shown, categories });
        return categories;
    }

    /** The manage dialog saved: what is kept is the list before. */
    changed(key: string): void {
        const every = this.known(key);
        if (every) this.keep(key, { ...every, shown: null });
    }

    /** The notice's button hid or showed these, by the base's ids. */
    markHidden(key: string, ids: readonly number[], hidden: boolean): void {
        const every = this.known(key);
        if (!every) return;
        const changed = new Set(ids);
        this.keep(key, {
            ...every,
            categories: every.categories.map((row) =>
                changed.has(row.id) ? { ...row, hidden } : row
            ),
        });
    }

    /** « ⊘ 12 d'une autre langue »: the last count of this list. */
    foreignHidden(key: string): number {
        return this.foreign()[key] ?? 0;
    }

    keepForeignHidden(key: string, count: number): void {
        if (this.foreignHidden(key) === count) return;
        this.foreign.update((counts) => ({ ...counts, [key]: count }));
        try {
            localStorage.setItem(
                FOREIGN_HIDDEN_KEY,
                JSON.stringify(this.foreign())
            );
        } catch {
            /* Refused or full: kept until the app closes. */
        }
    }

    private keep(key: string, every: EveryCategory): void {
        this.lists.update((lists) => new Map(lists).set(key, every));
    }
}

/** The counts of the last launch; none when they cannot be read. */
function readForeignHidden(): Record<string, number> {
    const counts: Record<string, number> = {};
    try {
        const kept: unknown = JSON.parse(
            localStorage.getItem(FOREIGN_HIDDEN_KEY) ?? '{}'
        );
        for (const [key, count] of Object.entries(kept ?? {})) {
            if (Number.isInteger(count) && count > 0) counts[key] = count;
        }
    } catch {
        /* As on a first launch. */
    }
    return counts;
}
