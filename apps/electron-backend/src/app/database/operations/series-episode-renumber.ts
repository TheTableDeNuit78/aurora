import { and, eq } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';

/**
 * Ideas 126 and 159: a series found again under another number, or taken over
 * from another account, has other episode numbers too. Its fresh sheet says
 * them: a position whose episode is not in it goes on under the episode of
 * the same season and number. Its date stays, so « Continuer à regarder »
 * keeps its order. Never a guess: two episodes of the same number, or one
 * already begun under its new number, and the position waits as it is.
 */
export function renumberEpisodePositions(
    db: AppDatabase,
    playlistId: string,
    seriesXtreamId: number,
    answer: string
): number {
    const table = schema.playbackPositions;
    const episodeOf = and(
        eq(table.playlistId, playlistId),
        eq(table.contentType, 'episode')
    );
    const positions = db
        .select({
            id: table.id,
            episode: table.contentXtreamId,
            season: table.seasonNumber,
            number: table.episodeNumber,
        })
        .from(table)
        .where(and(episodeOf, eq(table.seriesXtreamId, seriesXtreamId)))
        .all();
    if (positions.length === 0) return 0;
    const { ids, byNumber } = sheetEpisodes(answer);
    if (ids.size === 0) return 0;
    const lost = positions.filter(({ episode }) => !ids.has(episode));
    if (lost.length === 0) return 0;

    let renumbered = 0;
    db.transaction((tx) => {
        for (const { id, season, number } of lost) {
            const episode = byNumber.get(`${season}:${number}`);
            if (episode === undefined || episode === null) continue;
            const begun = tx
                .select({ id: table.id })
                .from(table)
                .where(and(episodeOf, eq(table.contentXtreamId, episode)))
                .get();
            if (begun) continue;
            tx.update(table)
                .set({ contentXtreamId: episode })
                .where(eq(table.id, id))
                .run();
            renumbered += 1;
        }
    });
    return renumbered;
}

/** The sheet's episodes: their numbers, and each season's (null: two share it). */
function sheetEpisodes(answer: string): {
    ids: Set<number>;
    byNumber: Map<string, number | null>;
} {
    const ids = new Set<number>();
    const byNumber = new Map<string, number | null>();
    let seasons: unknown;
    try {
        seasons = (JSON.parse(answer) as { episodes?: unknown } | null)
            ?.episodes;
    } catch {
        seasons = undefined;
    }
    // Some providers send a list of seasons in place of the record.
    for (const season of Object.values((seasons ?? {}) as object)) {
        if (!Array.isArray(season)) continue;
        for (const episode of season as Array<Record<string, unknown>>) {
            const id = Number(episode?.['id']);
            if (!Number.isSafeInteger(id) || id <= 0) continue;
            ids.add(id);
            const key = `${Number(episode['season'])}:${Number(episode['episode_num'])}`;
            byNumber.set(key, byNumber.has(key) ? null : id);
        }
    }
    return { ids, byNumber };
}
