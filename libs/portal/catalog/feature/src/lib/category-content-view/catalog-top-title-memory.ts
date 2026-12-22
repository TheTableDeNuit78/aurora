import { Injectable } from '@angular/core';
import { GridTopTitleAnchor } from '@iptvnator/portal/shared/ui';

/** The title at the top of a list, and the offset it was noted at. */
export interface CatalogTopTitle extends GridTopTitleAnchor {
    readonly scrollTop: number;
}

/** As many lists as the Stalker facade keeps offsets for. */
const KEPT = 8;

/**
 * C123 2, its rest (4-12-RETOUR-REGLAGES-F4): the title at the top of Films
 * and Series outlives the page, as the facade's offset does — Settings
 * destroys the page, and its cover size can change there. Nothing goes
 * through the facades: they still say whether there is a spot to restore,
 * and this only says which title was at the top when it was noted.
 *
 * One title per list (the playlist and the grid's reset key), the oldest
 * gone past 8, nothing on disk: the session's memory, like the offsets.
 */
@Injectable({ providedIn: 'root' })
export class CatalogTopTitleMemory {
    private readonly titles = new Map<string, CatalogTopTitle>();

    /** Notes the list's title at the top; none (the top of the page) forgets it. */
    note(list: string, title: CatalogTopTitle | null): void {
        this.titles.delete(list);
        if (!title) return;
        this.titles.set(list, title);
        if (this.titles.size > KEPT) {
            const oldest = this.titles.keys().next().value;
            if (oldest !== undefined) this.titles.delete(oldest);
        }
    }

    /**
     * The title noted at that offset, or null: an offset saved after the
     * last note (no `scrollend` between) is not where the title was.
     */
    at(list: string, scrollTop: number): CatalogTopTitle | null {
        const title = this.titles.get(list);
        return title && Math.abs(title.scrollTop - scrollTop) <= 1
            ? title
            : null;
    }
}
