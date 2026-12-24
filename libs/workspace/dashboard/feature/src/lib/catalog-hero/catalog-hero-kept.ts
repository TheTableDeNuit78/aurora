import { inject, Injectable } from '@angular/core';
import { DatabaseService } from '@iptvnator/services';
import type { PortalAddedItem } from '@iptvnator/shared/interfaces';

type Titles = readonly PortalAddedItem[];

/**
 * The newest titles Films and Series read last, by account and kind: their
 * showcase opens on them while the database is read again. It started from
 * its skeleton at each visit, a Back from a sheet too
 * (5-FILMS-REVENU-GRANDE-IMAGE-DES-LA-1RE-IMAGE-F4).
 *
 * Nothing read before a category was hidden or shown is given back: the
 * database leaves the hidden ones' titles out.
 */
@Injectable({ providedIn: 'root' })
export class CatalogHeroKept {
    private readonly db = inject(DatabaseService);
    private readonly kept = new Map<
        string,
        { rules: number; titles: Titles }
    >();

    /** The page's last titles, and where to put the answer asked for now. */
    open(page: string): {
        last: Titles | null;
        keep: (answer: Titles) => void;
    } {
        const rules = this.db.visibilityWrites;
        const kept = this.kept.get(page);
        return {
            last: kept?.rules === rules ? kept.titles : null,
            keep: (titles) => void this.kept.set(page, { rules, titles }),
        };
    }
}
