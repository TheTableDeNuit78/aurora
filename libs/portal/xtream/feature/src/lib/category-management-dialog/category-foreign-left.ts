import { computed, signal } from '@angular/core';
import type { CategoryWithSelection } from './category-pc-list';

const KEYS = 'XTREAM.CATEGORY_MANAGEMENT';

type Listed = readonly Pick<CategoryWithSelection, 'foreign' | 'selected'>[];

/** The listed categories of another language still unchecked. */
export function foreignLeftCount(categories: Listed): number {
    return categories.filter((c) => c.foreign && !c.selected).length;
}

/**
 * 4-3 (C119 4; Hugo, 24 Nov 2026: « oui »; the old « Tout »,
 * `CatalogBrowser.tsx:566-572`): « All » leaves the listed categories of
 * another language as they were (C126 a); those still unchecked stay off the
 * column, and the dialog says so rather than an « All » that shows less than
 * it seems. Nothing left: no word.
 *
 * 4-3-TOAST-SUR-ENREGISTRER-F1: said in the dialog itself, under « All » and
 * « None » — a snack-bar sat on its « Save » on a phone for seven seconds.
 */
export function foreignLeftKey(left: number): string | null {
    if (left <= 0) return null;
    return left === 1
        ? `${KEYS}.FOREIGN_LEFT_ONE`
        : `${KEYS}.FOREIGN_LEFT_MANY`;
}

/**
 * 4-3-TOAST-SUR-ENREGISTRER-F1: what « All » left hidden, said in the dialog
 * under it while it is true — its number follows the boxes. Its own file: the
 * dialog stays under its 400 lines.
 */
export class ForeignLeftNote {
    /**
     * The search under which « All » last left listed categories of another
     * language unchecked; null when there is nothing to say (none left,
     * « None », another search).
     */
    private readonly underSearch = signal<string | null>(null);

    /** Of the listed categories, those of another language unchecked. */
    readonly left = computed(() => foreignLeftCount(this.listed()));

    /** The note's key, or null: nothing said. */
    readonly key = computed(() =>
        this.underSearch() === this.term() ? foreignLeftKey(this.left()) : null
    );

    constructor(
        private readonly listed: () => Listed,
        private readonly term: () => string
    ) {}

    /** « All » was clicked: what it left, said under this search. */
    afterAll(): void {
        this.underSearch.set(this.left() > 0 ? this.term() : null);
    }

    /** « None », or another search: nothing to say. */
    clear(): void {
        this.underSearch.set(null);
    }

    /** None left to say: the note is gone, not just at 0. */
    dropIfSpent(): void {
        if (this.left() === 0) this.underSearch.set(null);
    }
}
