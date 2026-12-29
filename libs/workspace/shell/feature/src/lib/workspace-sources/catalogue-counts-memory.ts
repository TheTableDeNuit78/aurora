import { Injectable } from '@angular/core';
import type { AccountCatalogue } from './account-poster.component';
import type { CountedCatalogue } from './pc-catalogue-counts';

/**
 * Each account's last « Catalogue » count while the app runs: Comptes shows it
 * at once when it opens again, and counts behind. An account that could not be
 * counted (« — ») is forgotten, never shown with old figures.
 */
@Injectable({ providedIn: 'root' })
export class CatalogueCountsMemory {
    private readonly last = new Map<string, AccountCatalogue>();

    of(id: string): AccountCatalogue | null {
        return this.last.get(id) ?? null;
    }

    keep(counted: CountedCatalogue | null): void {
        if (!counted) return;
        if (counted.counts === 'unknown') this.last.delete(counted.id);
        else this.last.set(counted.id, counted.counts);
    }
}
