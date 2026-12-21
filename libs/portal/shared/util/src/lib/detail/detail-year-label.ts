import { parseFacetYear } from '@iptvnator/shared/interfaces';

/**
 * The year a detail page shows beside its title, « Black Harbor (2026) »:
 * whatever shape the provider's date has, `1976`, `1999-03-31` and
 * `31-03-1999` read the same year — slicing the first four characters
 * turns a day-first date into `31-0`. `null` when the date states no usable
 * year (`0000-00-00`, `unknown`); the caller then keeps its own rendering.
 *
 * Plain text since Discover left the app (C169 b, Hugo, 28 Nov 2026): the
 * year, the genres and the countries of a sheet no longer open a page.
 */
export function detailYearLabel(
    releaseDate: string | null | undefined
): string | null {
    const year = parseFacetYear(releaseDate);
    return year === null ? null : String(year);
}
