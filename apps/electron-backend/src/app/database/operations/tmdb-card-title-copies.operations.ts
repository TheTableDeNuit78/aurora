import { sql } from 'drizzle-orm';
import {
    CARD_TITLE_LOOKUP_PREFIX,
    type TmdbCardTitleCandidate,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { frenchContentSql } from '../content-language-filter';
import { enabledXtreamCatalogCondition } from './xtream-content-selection';
import { providerPostersOf } from './tmdb-card-titles.operations';

/**
 * 3B-C204D-COPIES-SANS-NOM-F1 (C204 d; Hugo, C260 1: « les homonymes avec
 * leur affiche, leur année ET leur réalisateur ; son choix gardé, la carte et
 * la fiche suivent »): the provider's names TMDB was asked about and left
 * without a name to wear — a miss (`tmdb_id` null), or a match whose name is
 * the provider's own (`tmdb_id` set) —, `payload` null, in one language, of
 * one type, that the cards still show: a `content` row of that title and type
 * in an enabled catalog, a category not hidden by hand, the « Seulement le
 * français » rule as Films and Séries read it (the three conditions of
 * `getTmdbCardTitleCandidates`). The cards' names (`getTmdbCardTitles`) leave
 * them out; a choice saved on a sheet reads them, so these copies of its
 * title and year follow it at once, not at their next pass (7 days for a
 * miss, 30 for a match). Read only when a choice is saved: never at start,
 * never in a pass. One title per name; any other type asks nothing.
 */
export async function getTmdbCardTitlesUnnamed(
    db: AppDatabase,
    language: string,
    type: TmdbCardTitleCandidate['type']
): Promise<string[]> {
    if (type !== 'movie' && type !== 'series') return [];
    const titleOfKey = sql`substr(t.lookup_key, ${CARD_TITLE_LOOKUP_PREFIX.length + 1})`;
    const rows = (await db.all(sql`
        SELECT DISTINCT ${titleOfKey} AS title
        FROM tmdb_metadata AS t
        WHERE t.media_type = ${type === 'movie' ? 'movie' : 'tv'}
          AND t.lookup_key LIKE ${`${CARD_TITLE_LOOKUP_PREFIX}%`}
          AND t.language = ${language}
          AND t.payload IS NULL
          AND EXISTS (
              SELECT 1 FROM content AS c
              INNER JOIN categories AS cat ON c.category_id = cat.id
              WHERE c.title = ${titleOfKey}
                AND c.type = ${type}
                AND ${enabledXtreamCatalogCondition(sql`cat.playlist_id`, sql`c.type`)}
                AND cat.hidden = 0
                ${frenchContentSql(sql`c.title`, sql`cat.name`)}
          )
    `)) as { title: string }[];
    return rows.map((row) => row.title);
}

/**
 * 3B-C204D-AUTO-AFFICHE-F1 (C204 d; Hugo, C260 1: « les homonymes avec leur
 * affiche, leur année ET leur réalisateur »): the provider's TMDB poster of
 * each title asked, of one type — the pass's own reading (`providerPostersOf`:
 * the same shown rows, the same poster) —, so « Automatique » chosen on a
 * sheet parts same-titled, same-year namesakes as the pass would, at once,
 * not at its next pass. Read only when that choice is saved: never at start,
 * never in a pass. A title without such a poster is left out; any other
 * type, or no title, asks nothing.
 */
export async function getTmdbCardProviderPosters(
    db: AppDatabase,
    type: TmdbCardTitleCandidate['type'],
    titles: readonly string[]
): Promise<{ title: string; providerPoster: string }[]> {
    if (type !== 'movie' && type !== 'series') return [];
    if (!Array.isArray(titles) || titles.length === 0) return [];
    const asked = [...new Set(titles)];
    const posters = await providerPostersOf(
        db,
        asked.map((title) => ({ title }))
    );
    const found: { title: string; providerPoster: string }[] = [];
    for (const title of asked) {
        const providerPoster = posters.get(`${type}|${title}`);
        if (providerPoster) found.push({ title, providerPoster });
    }
    return found;
}
