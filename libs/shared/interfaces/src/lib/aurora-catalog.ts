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

/**
 * `${AURORA_CATALOG_PATH}/:account/:type` — account: the server's id of the account (the phone's playlist id).
 * `${AURORA_CATALOG_PATH}/:account` — what each catalog of the account counts (`AuroraCatalogCounts`).
 */
export const AURORA_CATALOG_PATH = '/v1/aurora/catalog';

/**
 * T-TEL-COMPTES-CATALOGUE: the PC's `HEAD` carries the count of the catalog it
 * would put; the server answers `304` only when it keeps that very count, so a
 * catalog put before the count existed is put again once.
 */
export const AURORA_CATALOG_COUNT_HEADER = 'x-aurora-catalog-count';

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

/**
 * 3R-DIRECT-FR-TOUJOURS-F5 (8 Dec 2026): each category and row of a catalog
 * carries `fr`, what « Show French content only » does with it by the PC's
 * own rule — shown by hand (C40 B) and heard in French (C142 a) included —
 * whatever the PC's own box: the phone lists them under ITS box. Hidden
 * (`0`), kept (`1`), or kept under « Aussi en français » (`2`: a row moved
 * there, or that category itself, listed only with the box ticked). A
 * catalog put by an older PC has no `fr`: it was filtered by the PC's box.
 * `leftOut` (`3`, Hugo, 20 Dec 2026 at 01:25): heard in French, but its French
 * copy is listed — out of the lists with the box ticked, as hidden, yet a
 * favorite or a history row of it still finds its title there.
 */
export const PC_CATALOG_FRENCH = {
    hidden: 0,
    kept: 1,
    alsoInFrench: 2,
    leftOut: 3,
} as const;
export type PcCatalogFrench =
    (typeof PC_CATALOG_FRENCH)[keyof typeof PC_CATALOG_FRENCH];

/**
 * T-TEL-COMPTES-CATALOGUE: the rows of each catalog the PC put for an account,
 * as its JSON opens on them (`"count"`, after the type) — the « Catalogue » box
 * of Comptes on the phone. `null`: nothing put of that type, or put by a PC
 * that did not count it yet.
 */
export interface AuroraCatalogCounts {
    live: number | null;
    movie: number | null;
    series: number | null;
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

/** The counts read from the wire: the shape, or `null` (never a throw). */
export function parseAuroraCatalogCounts(
    value: unknown
): AuroraCatalogCounts | null {
    if (!value || typeof value !== 'object') return null;
    const counts = value as Record<string, unknown>;
    const read = (count: unknown): number | null | undefined =>
        count === null
            ? null
            : typeof count === 'number' && Number.isInteger(count) && count >= 0
              ? count
              : undefined;
    const live = read(counts['live']);
    const movie = read(counts['movie']);
    const series = read(counts['series']);
    return live === undefined || movie === undefined || series === undefined
        ? null
        : { live, movie, series };
}
