/**
 * The categories column beside Films, Series and Direct, the old Aurora's
 * (films.md § 2.4): a width of its own, which leaves the shared one alone.
 */
export const CATALOG_COLUMN = {
    key: 'catalog-categories-width',
    min: 180,
    max: 640,
    // What the pages' own styles fall back to (`--catalog-column-width`).
    width: 260,
} as const;

/** The width that column opens at, known before it is made. */
export function keptCatalogColumnWidth(): number {
    const { key, min, max, width } = CATALOG_COLUMN;
    const kept = parseInt(localStorage.getItem(key) ?? '', 10);
    return Number.isNaN(kept) ? width : Math.max(min, Math.min(max, kept));
}
