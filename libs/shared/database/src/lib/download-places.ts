import type Database from 'better-sqlite3';

/**
 * DEFAUT-PLACE-FILM-TELECHARGE-SANS-COMPTE-F3: the place of a downloaded
 * title while its account is gone, kept in `app_state` under its download.
 * The app deletes an account by `deletePlaylist`, and writes and reads these
 * places as the title plays (`download-place.operations.ts`); here, what the
 * read-back of the backup does itself: an account another device deleted, or
 * brought back (`backup-restore-items.ts`).
 */
export const DOWNLOAD_PLACE_PREFIX = 'download-place:';

const KEEP_SQL = `
    INSERT INTO app_state (key, value, updated_at)
    SELECT '${DOWNLOAD_PLACE_PREFIX}' || d.id,
        json_object('durationSeconds', p.duration_seconds, 'positionSeconds', p.position_seconds),
        COALESCE(p.updated_at, CURRENT_TIMESTAMP)
    FROM downloads d
    JOIN playback_positions p ON p.playlist_id = d.playlist_id
        AND p.content_xtream_id = d.xtream_id
        AND p.content_type = d.content_type
    WHERE d.playlist_id = ?
    ON CONFLICT (key) DO UPDATE
    SET value = excluded.value, updated_at = excluded.updated_at`;

/** The newest of the two stays: an older backup never takes the place back. */
const GIVE_BACK_SQL = `
    INSERT INTO playback_positions (
        playlist_id, content_xtream_id, content_type,
        series_xtream_id, season_number, episode_number,
        position_seconds, duration_seconds, updated_at
    )
    SELECT d.playlist_id, d.xtream_id, d.content_type,
        d.series_xtream_id, d.season_number, d.episode_number,
        json_extract(a.value, '$.positionSeconds'),
        json_extract(a.value, '$.durationSeconds'),
        a.updated_at
    FROM downloads d
    JOIN app_state a ON a.key = '${DOWNLOAD_PLACE_PREFIX}' || d.id
    WHERE d.playlist_id = ?
    ON CONFLICT (content_xtream_id, playlist_id, content_type) DO UPDATE
    SET position_seconds = excluded.position_seconds,
        duration_seconds = COALESCE(excluded.duration_seconds, duration_seconds),
        updated_at = excluded.updated_at
    WHERE julianday(excluded.updated_at) >
        COALESCE(julianday(playback_positions.updated_at), 0)`;

const FORGET_SQL = `
    DELETE FROM app_state WHERE key IN (
        SELECT '${DOWNLOAD_PLACE_PREFIX}' || id FROM downloads WHERE playlist_id = ?
    )`;

/** Before the account's row goes: its positions go with it. */
export function keepAccountPlaces(
    sqliteDb: Database.Database,
    accountId: string
): void {
    sqliteDb.prepare(KEEP_SQL).run(accountId);
}

/** Once the account is back, with the positions its backup had. */
export function giveBackAccountPlaces(
    sqliteDb: Database.Database,
    accountId: string
): void {
    sqliteDb.prepare(GIVE_BACK_SQL).run(accountId);
    sqliteDb.prepare(FORGET_SQL).run(accountId);
}
