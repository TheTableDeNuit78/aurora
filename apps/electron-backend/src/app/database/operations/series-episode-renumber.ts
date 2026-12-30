import { and, eq } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import { answerEpisodes } from '@iptvnator/shared/interfaces/replaced-titles';
import type { AppDatabase } from '../database.types';

/**
 * Ideas 126 and 159: a series found again under another number, or taken over
 * from another account, has other episode numbers too. Its fresh sheet says
 * them: a position whose episode is not in it goes on under the episode of
 * the same season and number. Its date stays, so « Continuer à regarder »
 * keeps its order. Never a guess: two episodes of the same number, or one
 * already begun under its new number, and the position waits as it is.
 * The phone does the same (`PwaPlaybackPositions.renumberEpisodes`).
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
    const { ids, byNumber } = answerEpisodes(answer);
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
