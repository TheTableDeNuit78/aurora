import type { PortalCatalogSearchElsewhere } from '@iptvnator/portal/shared/util';

type Translate = (key: string, params?: Record<string, unknown>) => string;

const PREFIX = 'WORKSPACE.CATALOG_EMPTY.';
/** The fullest categories named; the others are only counted. */
const NAMED = 3;

/**
 * The old `ailleursDansLeCatalogue`: « 4 films dans « Action », 2 dans
 * « Comédie » et d’autres dans 3 genres de plus ». The counts are written in
 * the app's language (`locale`), not the system's: « 1 234 » in French,
 * « 1,234 » in English, whatever Windows is set to.
 */
export function elsewherePlaces(
    found: readonly PortalCatalogSearchElsewhere[],
    kind: 'FILMS' | 'SERIES',
    translate: Translate,
    locale: string
): string {
    const number = new Intl.NumberFormat(locale);
    const places = found
        .slice(0, NAMED)
        .map(({ name, count }, index) =>
            translate(
                PREFIX +
                    (index > 0
                        ? 'PLACE_NEXT'
                        : `PLACE_${kind}_${count > 1 ? 'MANY' : 'ONE'}`),
                { count: number.format(count), genre: name }
            )
        );
    const rest = found.length - NAMED;
    if (rest > 0) {
        places.push(
            translate(PREFIX + (rest > 1 ? 'MORE_MANY' : 'MORE_ONE'), {
                count: number.format(rest),
            })
        );
    }
    const last = places.pop() ?? '';
    return places.length
        ? translate(PREFIX + 'AND', { first: places.join(', '), last })
        : last;
}
