import { and, eq, sql } from 'drizzle-orm';
import { DOWNLOAD_PLACE_PREFIX } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';

/**
 * DEFAUT-PLACE-FILM-TELECHARGE-SANS-COMPTE-F3: a downloaded film outlives its
 * account, whose positions go with it — it then played from the start each
 * time. Its place is kept here instead, under its download: written as the
 * account goes, then as it plays, and read only while the account is gone.
 * In `app_state`, as the history's journal is: a table of its own would raise
 * SCHEMA_GENERATION, and an Aurora of before would refuse the base.
 * An account another device deletes or brings back: `download-places.ts`, in
 * the shared database.
 */

type PlaybackPosition = typeof schema.playbackPositions.$inferSelect;
type PlaceContent = Pick<PlaybackPosition, 'contentType' | 'contentXtreamId'>;

interface DownloadPlace {
    readonly durationSeconds: number | null;
    readonly positionSeconds: number;
}

function writeDownloadPlace(
    db: AppDatabase,
    downloadId: number,
    { durationSeconds, positionSeconds }: DownloadPlace,
    at: string | null
): void {
    const value = JSON.stringify({ durationSeconds, positionSeconds });
    const updatedAt = at ?? sql`CURRENT_TIMESTAMP`;
    // .run(), not .execute(): also called inside a synchronous transaction.
    db.insert(schema.appState)
        .values({
            key: `${DOWNLOAD_PLACE_PREFIX}${downloadId}`,
            value,
            updatedAt,
        })
        .onConflictDoUpdate({
            target: schema.appState.key,
            set: { value, updatedAt },
        })
        .run();
}

/** Before the positions go: of one account, or of all without `playlistId`. */
export function keepDownloadPlaces(db: AppDatabase, playlistId?: string): void {
    const places = db
        .select({
            downloadId: schema.downloads.id,
            durationSeconds: schema.playbackPositions.durationSeconds,
            positionSeconds: schema.playbackPositions.positionSeconds,
            updatedAt: schema.playbackPositions.updatedAt,
        })
        .from(schema.downloads)
        .innerJoin(
            schema.playbackPositions,
            and(
                eq(
                    schema.playbackPositions.playlistId,
                    schema.downloads.playlistId
                ),
                eq(
                    schema.playbackPositions.contentXtreamId,
                    schema.downloads.xtreamId
                ),
                eq(
                    schema.playbackPositions.contentType,
                    schema.downloads.contentType
                )
            )
        )
        .where(
            playlistId === undefined
                ? undefined
                : eq(schema.downloads.playlistId, playlistId)
        )
        .all();
    for (const { downloadId, updatedAt, ...place } of places) {
        writeDownloadPlace(db, downloadId, place, updatedAt);
    }
}

/** False when the title is not downloaded: nothing is written. */
export async function saveDownloadPlace(
    db: AppDatabase,
    playlistId: string,
    content: PlaceContent & {
        readonly durationSeconds?: number;
        readonly positionSeconds: number;
    }
): Promise<boolean> {
    const [download] = await db
        .select({ id: schema.downloads.id })
        .from(schema.downloads)
        .where(
            and(
                eq(schema.downloads.playlistId, playlistId),
                eq(schema.downloads.xtreamId, content.contentXtreamId),
                eq(schema.downloads.contentType, content.contentType)
            )
        )
        .limit(1);
    if (!download) return false;
    writeDownloadPlace(
        db,
        download.id,
        {
            durationSeconds: content.durationSeconds ?? null,
            positionSeconds: content.positionSeconds,
        },
        null
    );
    return true;
}

/** As the account's own positions were read, their `id` the download's. */
export async function readDownloadPlaces(
    db: AppDatabase,
    playlistId: string
): Promise<PlaybackPosition[]> {
    const rows = await db
        .select({
            contentType: schema.downloads.contentType,
            contentXtreamId: schema.downloads.xtreamId,
            episodeNumber: schema.downloads.episodeNumber,
            id: schema.downloads.id,
            place: schema.appState.value,
            playlistId: schema.downloads.playlistId,
            seasonNumber: schema.downloads.seasonNumber,
            seriesXtreamId: schema.downloads.seriesXtreamId,
            updatedAt: schema.appState.updatedAt,
        })
        .from(schema.downloads)
        .innerJoin(
            schema.appState,
            eq(
                schema.appState.key,
                sql`${DOWNLOAD_PLACE_PREFIX} || ${schema.downloads.id}`
            )
        )
        .where(eq(schema.downloads.playlistId, playlistId));
    return rows.map(({ contentType, place, ...row }) => ({
        ...row,
        ...(JSON.parse(place) as DownloadPlace),
        audioCodec: null,
        // An archive (« catchup ») has no position: none is ever kept for it.
        contentType: contentType as PlaybackPosition['contentType'],
    }));
}
