import { and, eq, inArray, sql } from 'drizzle-orm';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { isFilmWatched } from '../../services/local-film/film-watched';
import { broadcastDownloadUpdate } from './download-broadcast';
import type { DownloadTask } from './download-task';

/**
 * Idea 148: while he plays, no download starts, and the running one steps
 * aside as for one put first (4-22). Two go on: the one he puts first
 * meanwhile, and the film he watches while it comes (idea 131).
 */

/** The row's word while it waits; the list says it in the app's language. */
export const WAITS_FOR_GAME =
    'DOWNLOAD_WAITS_FOR_GAME: A game is running, it starts once it is over';

let ask: () => Promise<boolean> = () => Promise.resolve(false);
/** Put first while he plays: he wants them now. */
const wantedNow = new Set<number>();

/** Who says whether he plays; until then, nothing waits. */
export function askGameBeforeStarting(question: () => Promise<boolean>): void {
    ask = question;
}

export function isGameUnderWay(): Promise<boolean> {
    return ask();
}

/** « Télécharger en premier », during a game only: forgotten at its end. */
export async function startDuringGame(downloadId: number): Promise<void> {
    if (await ask()) wantedNow.add(downloadId);
}

export function runsDuringGame(task: DownloadTask): boolean {
    return (
        wantedNow.has(task.id) ||
        (!!task.filePath && isFilmWatched(task.filePath))
    );
}

export function tellWaitsForGame(
    downloadIds: readonly number[]
): Promise<void> {
    return tellRows(
        WAITS_FOR_GAME,
        // One paused or cancelled meanwhile keeps its own word.
        and(
            inArray(schema.downloads.id, [...downloadIds]),
            eq(schema.downloads.status, 'queued')
        )
    );
}

export function forgetGame(): Promise<void> {
    wantedNow.clear();
    return tellRows(null, eq(schema.downloads.errorMessage, WAITS_FOR_GAME));
}

/** Its word never holds the queue: unwritten, the row is only less clear. */
async function tellRows(
    errorMessage: string | null,
    rows: ReturnType<typeof and>
): Promise<void> {
    try {
        const db = await getDatabase();
        await db
            .update(schema.downloads)
            .set({ errorMessage, updatedAt: sql`CURRENT_TIMESTAMP` })
            .where(rows);
        broadcastDownloadUpdate();
    } catch (error) {
        console.warn('[Downloads] The wait for a game is not written:', error);
    }
}
