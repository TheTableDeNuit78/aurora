/**
 * 3R-TEL-CATALOGUE: the phone's catalog opens from its own IndexedDB, and when
 * the PC's has changed it comes from the PC's database — never again from the
 * provider. Measured by window 5 on 1 Dec 2026
 * (notes/fenetre-5-outils/tel-catalogue/MESURE.md): 12 s at each opening
 * today (10 to 23 s after each reload), 0.14 to 0.8 s read back from
 * IndexedDB; 7.9 MB gzip from the PC's base instead of 76.5 MB raw relayed
 * from the provider, and no request to the provider at all.
 *
 * The PC puts each catalog of each account its server holds on its server
 * (`PUT`); the phone reads it (`GET`), conditionally on its version.
 */

/** `${AURORA_CATALOG_PATH}/:account/:type` — account: the server's id of the account (the phone's playlist id). */
export const AURORA_CATALOG_PATH = '/v1/aurora/catalog';

export type AuroraCatalogType = 'live' | 'movie' | 'series';
export const AURORA_CATALOG_TYPES: readonly AuroraCatalogType[] = [
    'live',
    'movie',
    'series',
];

/**
 * One catalog, as the PC's own screens read it from its database: its
 * categories of that type and its content rows of that type, each row as the
 * database gives it. `version` changes whenever the content changes; the
 * server answers `ETag: "<version>"`, and `304` to `If-None-Match` with the
 * same version. No catalog put yet: `404` — the phone then does as before.
 */
export interface AuroraCatalog {
    version: string;
    type: AuroraCatalogType;
    categories: unknown[];
    items: unknown[];
}

export function isAuroraCatalogType(
    value: unknown
): value is AuroraCatalogType {
    return (
        typeof value === 'string' &&
        (AURORA_CATALOG_TYPES as readonly string[]).includes(value)
    );
}

/** A catalog read from the wire or a cache: the shape, or `null` (never a throw). */
export function parseAuroraCatalog(value: unknown): AuroraCatalog | null {
    if (!value || typeof value !== 'object') return null;
    const catalog = value as Partial<AuroraCatalog>;
    return typeof catalog.version === 'string' &&
        catalog.version.length > 0 &&
        isAuroraCatalogType(catalog.type) &&
        Array.isArray(catalog.categories) &&
        Array.isArray(catalog.items)
        ? {
              version: catalog.version,
              type: catalog.type,
              categories: catalog.categories,
              items: catalog.items,
          }
        : null;
}
