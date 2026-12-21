import { and, asc, eq, inArray, sql } from 'drizzle-orm';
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
 * About how many titles one page reads: the worker answers the screens
 * between two pages (as `tmdbNumbersOfTitles` does).
 */
const PAGE = 1000;

const pauseForTheOthers = () =>
    new Promise<void>((resolve) => setImmediate(resolve));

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
 *
 * Read in pages of its categories, about `page` titles each, the worker
 * answering the other requests between two (#7, 21 Dec 2026): read at once,
 * it held the worker's only thread 218 to 231 ms at launch — the home
 * page's cards ask for it as soon as the history is read —, and the
 * favorites, then the newest titles the showcase waits for, waited behind
 * it (the launch +234 ms of 6d47f195a3). The keys are a set: the pages'
 * order changes none of them. The conditions are built once, so every page
 * reads under the same French-only filter.
 */
export async function titlesToldApartByCountryInPlaylist(
    db: AppDatabase,
    playlistId: string,
    page = PAGE,
    pause: () => Promise<void> = pauseForTheOthers
): Promise<TitlesToldApartByCountry> {
    // Each category of the account with how many titles it holds: the
    // index on `content.category_id` alone, no title read.
    const sizes = await db
        .select({
            id: schema.content.categoryId,
            titles: sql<number>`count(*)`,
        })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(eq(schema.categories.playlistId, playlistId))
        .groupBy(schema.content.categoryId)
        .orderBy(asc(schema.content.categoryId));
    const pages: number[][] = [];
    let current: number[] = [];
    let held = 0;
    for (const { id, titles } of sizes) {
        if (id === null) continue;
        current.push(id);
        held += titles;
        if (held >= page) {
            pages.push(current);
            current = [];
            held = 0;
        }
    }
    if (current.length > 0) pages.push(current);

    const account = eq(schema.categories.playlistId, playlistId);
    const filmsAndSeries = inArray(schema.content.type, ['movie', 'series']);
    const imported = enabledXtreamCatalogCondition();
    const french = frenchContentCondition();
    const titles = { movie: [] as string[], series: [] as string[] };
    for (const [index, categoryIds] of pages.entries()) {
        if (index > 0) await pause();
        const rows = await db
            .select({ type: schema.content.type, title: schema.content.title })
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(
                and(
                    inArray(schema.content.categoryId, categoryIds),
                    account,
                    filmsAndSeries,
                    imported,
                    french
                )
            );
        for (const row of rows) {
            if (row.type === 'movie' || row.type === 'series') {
                titles[row.type].push(row.title);
            }
        }
    }
    return {
        movie: [...titlesToldApartByCountry(titles.movie)],
        series: [...titlesToldApartByCountry(titles.series)],
    };
}
