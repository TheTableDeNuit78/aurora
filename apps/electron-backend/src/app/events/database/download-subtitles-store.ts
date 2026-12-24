import { eq } from 'drizzle-orm';
import * as schema from '../../database/schema';
import { broadcastDownloadUpdate } from './download-broadcast';
import {
    decodeDownloadSubtitles,
    encodeDownloadSubtitles,
    type WrittenDownloadSubtitle,
} from './download-subtitles-record';
import {
    defaultDownloadSubtitleDeps,
    writeDownloadSubtitles,
    type DownloadSubtitleDeps,
} from './download-subtitles';
import type { DownloadsDatabase, DownloadTask } from './download-task';

/**
 * 4-14: once a film is complete on the disk, the subtitles asked for with it
 * (the row's `subtitles` column) are written beside it, and what was written
 * is kept on the row for « Supprimer du disque ». A film's own end never
 * depends on them: nothing here throws, and a TV archive has none.
 */
export async function writeSubtitlesAfterFilm(
    db: DownloadsDatabase,
    task: Pick<DownloadTask, 'id' | 'url' | 'headers' | 'catchup'>,
    filmPath: string,
    deps: DownloadSubtitleDeps = defaultDownloadSubtitleDeps
): Promise<readonly WrittenDownloadSubtitle[]> {
    if (task.catchup) return [];
    try {
        const [row] = await db
            .select({ subtitles: schema.downloads.subtitles })
            .from(schema.downloads)
            .where(eq(schema.downloads.id, task.id))
            .limit(1);
        const record = decodeDownloadSubtitles(row?.subtitles);
        if (!record.requested.length) return [];
        // The film is complete: said before its subtitles, which may take
        // `DOWNLOAD_SUBTITLES_BUDGET_MS` (5-TELECHARGEMENT-FINI-DIT-TARD-F8).
        broadcastDownloadUpdate();
        const fresh = await writeDownloadSubtitles(
            filmPath,
            record.requested,
            { url: task.url, headers: task.headers },
            deps
        );
        if (!fresh.length) return [];
        // A retry after a crash may find some already written: kept, each
        // path once.
        const kept = record.written.filter(
            (old) => !fresh.some((now) => now.path === old.path)
        );
        await db
            .update(schema.downloads)
            .set({
                subtitles: encodeDownloadSubtitles({
                    requested: record.requested,
                    written: [...kept, ...fresh],
                }),
            })
            .where(eq(schema.downloads.id, task.id));
        return fresh;
    } catch (error) {
        console.warn(
            `[Downloads] Subtitles of download ${task.id} not written:`,
            (error as Error)?.message ?? String(error)
        );
        return [];
    }
}
