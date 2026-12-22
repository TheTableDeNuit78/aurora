/**
 * Playback Position IPC event handlers
 * Operations for managing video playback progress
 */

import { handleWorkerRequest } from './worker-events.utils';
import { readSourceServerConfig } from '../../services/source-server-config';
import {
    pcActivityChanged,
    pcPositionSaved,
} from '../../services/hosted-mirror-signal';
import type { ActivityLocalRequest } from '@iptvnator/shared/interfaces/activity-sync';

/** A resume point or a watched mark: quitting waits for it (`held-writes.ts`). */
const HELD_AT_QUIT = true;

handleWorkerRequest('DB_ACTIVITY_LOCAL', (request: ActivityLocalRequest) => {
    const selected = readSourceServerConfig();
    if (!selected || request?.instanceId !== selected.instanceId)
        throw new Error('Activity profile mismatch');
    return request;
});

// T3 step 3 (Hugo, 30 Nov 2026 at 20:04: « au moment où je quitte […] ça
// doit bien enregistrer la dernière position »): each resume point the PC
// writes reaches its own server too — the last one included; while a title
// plays, one pass per 30 s at most (`pcPositionSaved`). Quitting waits for
// it (`HELD_AT_QUIT`): the page's last second, sent as its window goes.
handleWorkerRequest(
    'DB_SAVE_PLAYBACK_POSITION',
    (playlistId: string, data: unknown) => ({
        playlistId,
        data,
    }),
    undefined,
    pcPositionSaved,
    HELD_AT_QUIT
);

handleWorkerRequest(
    'DB_GET_PLAYBACK_POSITION',
    (
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ) => ({
        playlistId,
        contentXtreamId,
        contentType,
    })
);

handleWorkerRequest(
    'DB_GET_SERIES_PLAYBACK_POSITIONS',
    (playlistId: string, seriesXtreamId: number) => ({
        playlistId,
        seriesXtreamId,
    })
);

handleWorkerRequest(
    'DB_GET_RECENT_PLAYBACK_POSITIONS',
    (playlistId: string, limit?: number) => ({
        playlistId,
        limit,
    })
);

handleWorkerRequest('DB_GET_ALL_PLAYBACK_POSITIONS', (playlistId: string) => ({
    playlistId,
}));

handleWorkerRequest(
    'DB_CLEAR_ALL_PLAYBACK_POSITIONS',
    (playlistId: string) => ({
        playlistId,
    }),
    undefined,
    pcActivityChanged
);

handleWorkerRequest(
    'DB_CLEAR_PLAYBACK_POSITION',
    (
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ) => ({
        playlistId,
        contentXtreamId,
        contentType,
    }),
    undefined,
    pcActivityChanged,
    HELD_AT_QUIT
);

handleWorkerRequest(
    'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
    (playlistId: string, items: unknown[]) => ({
        playlistId,
        items,
    }),
    undefined,
    pcActivityChanged,
    HELD_AT_QUIT
);

handleWorkerRequest(
    'DB_CLEAR_PLAYBACK_POSITIONS_BATCH',
    (
        playlistId: string,
        items: { contentXtreamId: number; contentType: 'vod' | 'episode' }[]
    ) => ({
        playlistId,
        items,
    }),
    undefined,
    pcActivityChanged,
    HELD_AT_QUIT
);

handleWorkerRequest(
    'DB_REPLACE_ALL_PLAYBACK_POSITIONS',
    (playlistId: string, items: unknown[]) => ({ playlistId, items }),
    undefined,
    pcActivityChanged
);
