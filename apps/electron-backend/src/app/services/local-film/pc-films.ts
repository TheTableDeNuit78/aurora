import {
    AURORA_PC_FILMS_LIMIT,
    playsInApp,
    type AuroraPcFilm,
} from '@iptvnator/shared/interfaces';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { AppDatabase } from '../../database/database.types';
import * as schema from '../../database/schema';
import { decorateDownloadItemAsync } from '../../events/database/download-file-availability';

/** An account of the PC that its server holds too. */
export interface SharedAccount {
    readonly pcId: string;
    /** The server's id: the one the phone knows. */
    readonly remoteId: string;
}

type DownloadRow = typeof schema.downloads.$inferSelect;

/** Whether the phone can watch it: whole, on the disk, of a format it takes. */
async function isWatchable(row: DownloadRow): Promise<boolean> {
    if (
        row.status !== 'completed' ||
        row.contentType === 'catchup' ||
        !playsInApp(row.filePath)
    )
        return false;
    const { fileAvailability } = await decorateDownloadItemAsync(row);
    return fileAvailability === 'available';
}

/** The title whose sheet plays it: the film, or the episode's series. */
function sheetOf(row: DownloadRow): string {
    return row.contentType === 'episode'
        ? `${row.playlistId}/series/${row.seriesXtreamId}`
        : `${row.playlistId}/movie/${row.xtreamId}`;
}

/** The catalog's titles of these downloads, by `sheetOf`. */
async function catalogTitles(db: AppDatabase, rows: readonly DownloadRow[]) {
    const ids = rows.map((row) =>
        row.contentType === 'episode' ? row.seriesXtreamId : row.xtreamId
    );
    const titles = await db
        .select({
            categoryId: schema.categories.xtreamId,
            playlistId: schema.categories.playlistId,
            posterUrl: schema.content.posterUrl,
            title: schema.content.title,
            type: schema.content.type,
            xtreamId: schema.content.xtreamId,
        })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            inArray(
                schema.content.xtreamId,
                ids.filter((id) => id !== null)
            )
        );
    return new Map(
        titles.map((title) => [
            `${title.playlistId}/${title.type}/${title.xtreamId}`,
            title,
        ])
    );
}

/**
 * Idea 137: what the phone may watch from this PC, the newest first. A title
 * gone from the catalog has no sheet to play it on the phone: left out.
 */
export async function listPcFilms(
    db: AppDatabase,
    accounts: readonly SharedAccount[]
): Promise<AuroraPcFilm[]> {
    if (accounts.length === 0) return [];
    const rows = await db
        .select()
        .from(schema.downloads)
        .where(
            and(
                eq(schema.downloads.status, 'completed'),
                inArray(schema.downloads.contentType, ['vod', 'episode']),
                inArray(
                    schema.downloads.playlistId,
                    accounts.map((account) => account.pcId)
                )
            )
        )
        .orderBy(desc(schema.downloads.updatedAt), desc(schema.downloads.id))
        .limit(AURORA_PC_FILMS_LIMIT);
    if (rows.length === 0) return [];
    const remoteOf = new Map(
        accounts.map((account) => [account.pcId, account.remoteId])
    );
    const titles = await catalogTitles(db, rows);
    const films = await Promise.all(
        rows.map(async (row): Promise<AuroraPcFilm | null> => {
            const title = titles.get(sheetOf(row));
            const playlistId = remoteOf.get(row.playlistId);
            if (!title || !playlistId || !(await isWatchable(row))) return null;
            const episode = row.contentType === 'episode';
            // An episode shows its series' poster, as on every other row.
            const posterUrl = episode
                ? title.posterUrl || row.posterUrl
                : row.posterUrl || title.posterUrl;
            return {
                id: row.id,
                playlistId,
                contentType: episode ? 'episode' : 'vod',
                xtreamId: row.xtreamId,
                categoryId: title.categoryId,
                title: row.title,
                ...(posterUrl ? { posterUrl } : {}),
                ...(episode
                    ? {
                          series: {
                              xtreamId: title.xtreamId,
                              title: title.title,
                          },
                          seasonNumber: row.seasonNumber ?? undefined,
                          episodeNumber: row.episodeNumber ?? undefined,
                      }
                    : {}),
            };
        })
    );
    return films.filter((film) => film !== null);
}

/** The file of one of them, checked again; null when it is gone. */
export async function pcFilmPath(
    db: AppDatabase,
    id: number
): Promise<string | null> {
    const [row] = await db
        .select()
        .from(schema.downloads)
        .where(eq(schema.downloads.id, id));
    return row && (await isWatchable(row)) ? row.filePath : null;
}
