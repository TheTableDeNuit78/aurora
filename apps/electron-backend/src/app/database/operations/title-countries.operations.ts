import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import { titlesToldApartByCountry } from '@iptvnator/shared/interfaces';
import { frenchContentCondition } from '../content-language-filter';
import type { AppDatabase } from '../database.types';
import { enabledXtreamCatalogCondition } from './xtream-content-selection';

/** D798: per type, the keys of the titles a closing country tells apart. */
export interface TitlesToldApartByCountry {
    readonly movie: string[];
    readonly series: string[];
}

/**
 * D798 for the screens that show titles of an account without holding its
 * lists — the home page's cards (Hugo, 21 Nov 2026 at 18:08: « vous terminez
 * à 100% l'accueil, film, série et direct »). Its films and its series, read
 * as the Films and Series grids list them (`getContent`: the account, the
 * types it imports, the French-only filter), give the keys of the titles
 * whose closing country tells two apart, by the rule the grids apply to the
 * same lists (`titlesToldApartByCountry`).
 *
 * The old Aurora kept such an index per account and per type, read in its
 * main process (`paysQuiDistinguent`, src/main/xtream/search-index.ts:864);
 * here the database worker reads it, and only the keys cross to the page —
 * a few dozen strings instead of every title (Hugo's account, 21 Nov 2026:
 * 11 923 films and 6 692 series listed, 173 to 187 ms and 72 to 93 ms over
 * IPC as whole rows).
 */
export async function titlesToldApartByCountryInPlaylist(
    db: AppDatabase,
    playlistId: string
): Promise<TitlesToldApartByCountry> {
    const rows = await db
        .select({ type: schema.content.type, title: schema.content.title })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                inArray(schema.content.type, ['movie', 'series']),
                enabledXtreamCatalogCondition(),
                frenchContentCondition()
            )
        );
    const titles = { movie: [] as string[], series: [] as string[] };
    for (const row of rows) {
        if (row.type === 'movie' || row.type === 'series') {
            titles[row.type].push(row.title);
        }
    }
    return {
        movie: [...titlesToldApartByCountry(titles.movie)],
        series: [...titlesToldApartByCountry(titles.series)],
    };
}
