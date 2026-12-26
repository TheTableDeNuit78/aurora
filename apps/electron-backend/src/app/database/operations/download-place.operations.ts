import { and, eq, sql } from 'drizzle-orm';
import {
    BACKUP_OUTBOX_TABLE,
    DOWNLOAD_PLACE_PREFIX,
    giveBackAccountPlaces,
    markPlacesGivenBack,
} from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import { sqliteOf } from './french-audio-candidates.operations';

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

/**
 * DEFAUT-PLACE-TELECHARGEE-COMPTE-REMIS-F3: a backup file brings an account
 * back under its own number, then replaces its positions by the file's — at
 * once, or once the catalog is read again. The places its downloads kept come
 * back with its row; this mark, gone with the replacement, says that the
 * newest of the two stays. Without it, the file replaces everything.
 */
const ACCOUNT_BACK_PREFIX = 'download-places-back:';

/** An account about to be written again, whose downloads kept a place. */
export function accountHasPlacesToTakeBack(
    db: AppDatabase,
    { id, type }: Pick<typeof schema.playlists.$inferInsert, 'id' | 'type'>
): boolean {
    // An M3U list has no position, and its downloads no place.
    if (type !== 'xtream' && type !== 'stalker') return false;
    const account = db
        .select({ id: schema.playlists.id })
        .from(schema.playlists)
        .where(eq(schema.playlists.id, id))
        .get();
    if (account) return false;
    const place = db
        .select({ id: schema.downloads.id })
        .from(schema.downloads)
        .innerJoin(
            schema.appState,
            eq(
                schema.appState.key,
                sql`${DOWNLOAD_PLACE_PREFIX} || ${schema.downloads.id}`
            )
        )
        .where(eq(schema.downloads.playlistId, id))
        .limit(1)
        .get();
    return place !== undefined;
}

/** In the transaction that writes the account's row, right after it. */
export function giveBackDownloadPlaces(
    db: AppDatabase,
    playlistId: string
): void {
    const sqlite = sqliteOf(db);
    const places = giveBackAccountPlaces(sqlite, playlistId);
    // Without the backup's queue (`ensureBackupOutbox` failed), nothing leaves.
    const queue = sqlite
        .prepare(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?"
        )
        .get(BACKUP_OUTBOX_TABLE);
    if (queue !== undefined) markPlacesGivenBack(sqlite, places);
    db.insert(schema.appState)
        .values({ key: `${ACCOUNT_BACK_PREFIX}${playlistId}`, value: '1' })
        .onConflictDoNothing()
        .run();
}

/**
 * Before a file's positions replace them: those of an account that came back,
 * watched after it left or since. None for an account that never left.
 */
export function takePlacesOfReturnedAccount(
    db: AppDatabase,
    playlistId: string
): PlaybackPosition[] {
    const mark = db
        .delete(schema.appState)
        .where(eq(schema.appState.key, `${ACCOUNT_BACK_PREFIX}${playlistId}`))
        .run();
    if (mark.changes === 0) return [];
    return db
        .select()
        .from(schema.playbackPositions)
        .where(eq(schema.playbackPositions.playlistId, playlistId))
        .all();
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
