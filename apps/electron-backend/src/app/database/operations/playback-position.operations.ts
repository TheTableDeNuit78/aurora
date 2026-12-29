import { and, desc, eq, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import {
    readDownloadPlaces,
    saveDownloadPlace,
    takePlacesOfReturnedAccount,
} from './download-place.operations';

type PlaylistType = 'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url';

type PlaybackPositionPayload = {
    contentXtreamId: number;
    contentType: 'vod' | 'episode';
    seriesXtreamId?: number;
    seasonNumber?: number;
    episodeNumber?: number;
    positionSeconds: number;
    durationSeconds?: number;
    /** 5-FILM-SON-RETENU: absent, the row keeps the one it has. */
    audioCodec?: string | null;
    playlistType?: PlaylistType;
};

/** A backup file's position says when it was watched; an old one may not. */
type BackupPositionPayload = PlaybackPositionPayload & {
    updatedAt?: string | null;
};

/**
 * Every source the app shows has its row (Aurora writes each one to SQLite
 * as it is added), so a position for a missing source belongs to a deleted
 * one — a title still playing, the phone, a late write. IPTVnator created an
 * « Imported Playlist » row for it, which brought the deleted account back
 * and let its catalog import again under it (3B-SUPPR-COMPTE-BLOQUE; the
 * rows already made: `placeholder-playlists.ts`). The position is dropped
 * and the caller told: nothing is written — but a downloaded title's, kept
 * under its download (`download-place.operations.ts`).
 */
async function playlistExists(
    db: AppDatabase,
    playlistId: string
): Promise<boolean> {
    const existing = await db
        .select({ id: schema.playlists.id })
        .from(schema.playlists)
        .where(eq(schema.playlists.id, playlistId))
        .limit(1);
    return existing.length > 0;
}

export async function savePlaybackPosition(
    db: AppDatabase,
    playlistId: string,
    data: PlaybackPositionPayload
): Promise<{ success: boolean }> {
    if (!(await playlistExists(db, playlistId))) {
        return { success: await saveDownloadPlace(db, playlistId, data) };
    }

    const values = {
        playlistId,
        contentXtreamId: data.contentXtreamId,
        contentType: data.contentType,
        seriesXtreamId: data.seriesXtreamId,
        seasonNumber: data.seasonNumber,
        episodeNumber: data.episodeNumber,
        positionSeconds: data.positionSeconds,
        durationSeconds: data.durationSeconds,
        audioCodec: data.audioCodec ?? undefined,
        updatedAt: sql`CURRENT_TIMESTAMP`,
    };

    const existing = await db
        .select()
        .from(schema.playbackPositions)
        .where(
            and(
                eq(schema.playbackPositions.playlistId, playlistId),
                eq(
                    schema.playbackPositions.contentXtreamId,
                    data.contentXtreamId
                ),
                eq(schema.playbackPositions.contentType, data.contentType)
            )
        )
        .limit(1);

    if (existing.length > 0) {
        await db
            .update(schema.playbackPositions)
            .set(values)
            .where(eq(schema.playbackPositions.id, existing[0].id));
    } else {
        await db.insert(schema.playbackPositions).values(values);
    }

    return { success: true };
}

export async function savePlaybackPositionsBatch(
    db: AppDatabase,
    playlistId: string,
    items: PlaybackPositionPayload[]
): Promise<{ success: boolean; count: number }> {
    if (!Array.isArray(items) || items.length === 0) {
        return { success: true, count: 0 };
    }

    // playlistExists awaits, so it must run before the synchronous
    // transaction callback below.
    if (!(await playlistExists(db, playlistId))) {
        return { success: false, count: 0 };
    }

    await db.transaction(() => {
        for (const item of items) {
            // .run() (synchronous), NOT .execute(): the better-sqlite3
            // driver's .execute() defers the write to a resolved promise
            // that never settles inside this synchronous transaction
            // callback, so the upsert would silently do nothing. See the
            // matching note in recently-viewed.operations.ts (issue #1137).
            db.insert(schema.playbackPositions)
                .values({
                    playlistId,
                    contentXtreamId: item.contentXtreamId,
                    contentType: item.contentType,
                    seriesXtreamId: item.seriesXtreamId,
                    seasonNumber: item.seasonNumber,
                    episodeNumber: item.episodeNumber,
                    positionSeconds: item.positionSeconds,
                    durationSeconds: item.durationSeconds,
                    audioCodec: item.audioCodec ?? undefined,
                    updatedAt: sql`CURRENT_TIMESTAMP`,
                })
                .onConflictDoUpdate({
                    target: [
                        schema.playbackPositions.contentXtreamId,
                        schema.playbackPositions.playlistId,
                        schema.playbackPositions.contentType,
                    ],
                    set: {
                        seriesXtreamId: item.seriesXtreamId,
                        seasonNumber: item.seasonNumber,
                        episodeNumber: item.episodeNumber,
                        positionSeconds: item.positionSeconds,
                        durationSeconds: item.durationSeconds,
                        audioCodec: item.audioCodec ?? undefined,
                        updatedAt: sql`CURRENT_TIMESTAMP`,
                    },
                })
                .run();
        }
    });

    return { success: true, count: items.length };
}

export async function clearPlaybackPositionsBatch(
    db: AppDatabase,
    playlistId: string,
    items: { contentXtreamId: number; contentType: 'vod' | 'episode' }[]
): Promise<{ success: boolean; count: number }> {
    if (!Array.isArray(items) || items.length === 0) {
        return { success: true, count: 0 };
    }

    const stmt = db
        .delete(schema.playbackPositions)
        .where(
            and(
                eq(schema.playbackPositions.playlistId, playlistId),
                eq(
                    schema.playbackPositions.contentXtreamId,
                    sql.placeholder('contentXtreamId')
                ),
                eq(
                    schema.playbackPositions.contentType,
                    sql.placeholder('contentType')
                )
            )
        )
        .prepare();

    await db.transaction(() => {
        for (const { contentXtreamId, contentType } of items) {
            // .run(), not .execute() — see savePlaybackPositionsBatch.
            stmt.run({ contentXtreamId, contentType });
        }
    });

    return { success: true, count: items.length };
}

export async function getPlaybackPosition(
    db: AppDatabase,
    playlistId: string,
    contentXtreamId: number,
    contentType: 'vod' | 'episode'
) {
    const result = await db
        .select()
        .from(schema.playbackPositions)
        .where(
            and(
                eq(schema.playbackPositions.playlistId, playlistId),
                eq(schema.playbackPositions.contentXtreamId, contentXtreamId),
                eq(schema.playbackPositions.contentType, contentType)
            )
        )
        .limit(1);
    if (result[0]) return result[0];

    const places = await placesWithoutAccount(db, playlistId);
    return (
        places.find(
            (place) =>
                place.contentXtreamId === contentXtreamId &&
                place.contentType === contentType
        ) ?? null
    );
}

/** What its downloads kept once the account is gone; none while it is there. */
async function placesWithoutAccount(db: AppDatabase, playlistId: string) {
    return (await playlistExists(db, playlistId))
        ? []
        : readDownloadPlaces(db, playlistId);
}

export async function getSeriesPlaybackPositions(
    db: AppDatabase,
    playlistId: string,
    seriesXtreamId: number
) {
    return db
        .select()
        .from(schema.playbackPositions)
        .where(
            and(
                eq(schema.playbackPositions.playlistId, playlistId),
                eq(schema.playbackPositions.seriesXtreamId, seriesXtreamId),
                eq(schema.playbackPositions.contentType, 'episode')
            )
        );
}

export async function getRecentPlaybackPositions(
    db: AppDatabase,
    playlistId: string,
    limit = 20
) {
    return db
        .select()
        .from(schema.playbackPositions)
        .where(eq(schema.playbackPositions.playlistId, playlistId))
        .orderBy(desc(schema.playbackPositions.updatedAt))
        .limit(limit);
}

export async function getAllPlaybackPositions(
    db: AppDatabase,
    playlistId: string
) {
    const rows = await db
        .select()
        .from(schema.playbackPositions)
        .where(eq(schema.playbackPositions.playlistId, playlistId));
    return rows.length > 0 ? rows : placesWithoutAccount(db, playlistId);
}

/** Backup replacement must never commit deletion without all restored rows. */
export async function replaceAllPlaybackPositions(
    db: AppDatabase,
    playlistId: string,
    items: BackupPositionPayload[]
): Promise<{ success: boolean }> {
    const target = [
        schema.playbackPositions.contentXtreamId,
        schema.playbackPositions.playlistId,
        schema.playbackPositions.contentType,
    ];
    const titleOf = (
        item: Pick<BackupPositionPayload, 'contentType' | 'contentXtreamId'>
    ) => `${item.contentType}:${item.contentXtreamId}`;
    const datesInFile = new Map<string, string | null>();
    db.transaction((tx) => {
        const returned = takePlacesOfReturnedAccount(db, playlistId);
        tx.delete(schema.playbackPositions)
            .where(eq(schema.playbackPositions.playlistId, playlistId))
            .run();
        for (const item of items) {
            // The file is the user's own JSON: only a text can be a date.
            const watchedAt =
                typeof item.updatedAt === 'string' ? item.updatedAt : null;
            datesInFile.set(titleOf(item), watchedAt);
            const values = {
                playlistId,
                contentXtreamId: item.contentXtreamId,
                contentType: item.contentType,
                seriesXtreamId: item.seriesXtreamId,
                seasonNumber: item.seasonNumber,
                episodeNumber: item.episodeNumber,
                positionSeconds: item.positionSeconds,
                durationSeconds: item.durationSeconds,
                audioCodec: item.audioCodec ?? undefined,
                // Its real date, never later than now: a place kept below has
                // its own too, and the last watched comes first.
                updatedAt: sql`min(coalesce(datetime(${watchedAt}), CURRENT_TIMESTAMP), CURRENT_TIMESTAMP)`,
            };
            // Match the former save loop: later duplicate values win, while
            // omitted optional fields retain the earlier snapshot's metadata.
            tx.insert(schema.playbackPositions)
                .values(values)
                .onConflictDoUpdate({ target, set: values })
                .run();
        }
        // DEFAUT-PLACE-TELECHARGEE-COMPTE-REMIS-F3: the newest stays. Without
        // a date, the file's is the older: written before the account left.
        for (const place of returned) {
            const { audioCodec, durationSeconds, positionSeconds, updatedAt } =
                place;
            tx.insert(schema.playbackPositions)
                .values({ ...place, id: undefined })
                .onConflictDoUpdate({
                    target,
                    set: {
                        audioCodec: audioCodec ?? undefined,
                        durationSeconds: durationSeconds ?? undefined,
                        positionSeconds,
                        updatedAt,
                    },
                    setWhere: sql`julianday(${updatedAt}) > coalesce(julianday(${datesInFile.get(titleOf(place)) ?? null}), 0)`,
                })
                .run();
        }
    });
    return { success: true };
}

export async function clearPlaybackPosition(
    db: AppDatabase,
    playlistId: string,
    contentXtreamId: number,
    contentType: 'vod' | 'episode'
): Promise<{ success: boolean }> {
    await db
        .delete(schema.playbackPositions)
        .where(
            and(
                eq(schema.playbackPositions.playlistId, playlistId),
                eq(schema.playbackPositions.contentXtreamId, contentXtreamId),
                eq(schema.playbackPositions.contentType, contentType)
            )
        );

    return { success: true };
}
