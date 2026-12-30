import type {
    FavoriteKind,
    PcActivityDb,
    PcFavoriteRow,
    PcPositionRow,
    PcRecentRow,
} from './hosted-server-activity-mirror';

/** The database worker's request (`databaseWorkerClient.request`). */
export type WorkerRequest = <T>(channel: string, payload: unknown) => Promise<T>;

/**
 * T3 step 3: the PC's favourites, views and resume points, read and written
 * straight through the database worker — the same operations the PC page
 * uses, without their IPC handlers, so the mirror's own writes never call the
 * mirror back.
 */
export function pcActivityDb(request: WorkerRequest): PcActivityDb {
    return {
        favorites: (playlistId) =>
            request<PcFavoriteRow[]>('DB_GET_FAVORITES', { playlistId }),
        recents: (playlistId) =>
            request<PcRecentRow[]>('DB_GET_RECENT_ITEMS', {
                playlistId,
                all: true,
            }),
        positions: (playlistId) =>
            request<PcPositionRow[]>('DB_GET_ALL_PLAYBACK_POSITIONS', {
                playlistId,
            }),
        contentId: async (
            playlistId: string,
            xtreamId: number,
            contentType: FavoriteKind
        ) => {
            const row = await request<{ id?: number } | null>(
                'DB_GET_CONTENT_BY_XTREAM_ID',
                { xtreamId, playlistId, contentType }
            );
            return typeof row?.id === 'number' ? row.id : null;
        },
        addFavorite: async (playlistId, contentId) =>
            (
                await request<{ success?: boolean }>('DB_ADD_FAVORITE', {
                    contentId,
                    playlistId,
                })
            )?.success === true,
        removeFavorite: async (playlistId, favoriteId) => {
            await request('DB_REMOVE_FAVORITE', {
                contentId: { favoriteId },
                playlistId,
            });
        },
        addRecent: async (playlistId, contentId, viewedAt) => {
            await request('DB_ADD_RECENT_ITEM', {
                contentId,
                playlistId,
                viewedAt,
            });
        },
        removeRecent: async (playlistId, contentId) => {
            await request('DB_REMOVE_RECENT_ITEM', { contentId, playlistId });
        },
        savePosition: async (playlistId, row) => {
            await request('DB_SAVE_PLAYBACK_POSITION', {
                playlistId,
                data: {
                    contentXtreamId: row.contentXtreamId,
                    contentType: row.contentType,
                    ...(row.seriesXtreamId != null
                        ? { seriesXtreamId: row.seriesXtreamId }
                        : {}),
                    ...(row.seasonNumber != null
                        ? { seasonNumber: row.seasonNumber }
                        : {}),
                    ...(row.episodeNumber != null
                        ? { episodeNumber: row.episodeNumber }
                        : {}),
                    positionSeconds: row.positionSeconds,
                    ...(row.durationSeconds != null
                        ? { durationSeconds: row.durationSeconds }
                        : {}),
                    ...(row.audioCodec ? { audioCodec: row.audioCodec } : {}),
                    playlistType: 'xtream',
                },
            });
        },
        clearPosition: async (playlistId, contentXtreamId, contentType) => {
            await request('DB_CLEAR_PLAYBACK_POSITION', {
                playlistId,
                contentXtreamId,
                contentType,
            });
        },
    };
}
