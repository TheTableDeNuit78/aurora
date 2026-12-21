import { computed, Signal, signal } from '@angular/core';

/** The two ways Films and Series lay their titles out. */
export type CatalogView = 'grid' | 'list';

/** One key per screen: `…vod`, `…series`. */
export const CATALOG_VIEW_STORAGE_PREFIX = 'aurora-catalog-view-';

function readView(type: string): CatalogView {
    try {
        return localStorage.getItem(CATALOG_VIEW_STORAGE_PREFIX + type) ===
            'list'
            ? 'list'
            : 'grid';
    } catch {
        return 'grid';
    }
}

/**
 * The old toolbar's grid / list switch (C61 2 B, Hugo, 18 Nov 2026 at 12:55;
 * `notes/ecrans-ancien/films.md` § 1 and § 2.2 point 5): the grid by default,
 * the choice kept for each screen — Films and Series apart — as the old one
 * was (`xh:view:movies`), in the storage IPTVnator keeps its own sort and
 * panel choices in. Outside Films and Series (`type` null): the grid, always.
 */
export function createCatalogViewOptions(type: Signal<string | null>) {
    // What was chosen in this session, read once per screen otherwise.
    const chosen = signal<Readonly<Record<string, CatalogView>>>({});
    const view = computed<CatalogView>(() => {
        const screen = type();
        return screen ? (chosen()[screen] ?? readView(screen)) : 'grid';
    });
    return {
        view,
        setView(next: CatalogView): void {
            const screen = type();
            if (!screen || view() === next) return;
            chosen.update((views) => ({ ...views, [screen]: next }));
            try {
                localStorage.setItem(
                    CATALOG_VIEW_STORAGE_PREFIX + screen,
                    next
                );
            } catch {
                // A storage that refuses keeps it for the session only.
            }
        },
    };
}
