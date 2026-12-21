/**
 * Xtream-specific IPC event handlers
 * Operations for refreshing and managing Xtream playlist data
 */

import { ipcMain } from 'electron';
import type { XtreamDetailAnswerWrite } from '@iptvnator/shared/interfaces';
import {
    handleWorkerRequest,
    requestWorkerWithEvents,
} from './worker-events.utils';
import { signalCatalogChanged } from '../../services/catalog-imported-signal';

// C145 d1: the sheets kept across restarts, read when a playlist opens.
handleWorkerRequest('DB_GET_XTREAM_DETAIL_ANSWERS', (playlistId: string) => ({
    playlistId,
}));

handleWorkerRequest(
    'DB_KEEP_XTREAM_DETAIL_ANSWER',
    (entry: XtreamDetailAnswerWrite) => ({ entry })
);

ipcMain.handle(
    'DB_DELETE_XTREAM_CONTENT',
    async (
        event,
        playlistId: string,
        operationId?: string,
        contentTypes?: import('@iptvnator/shared/interfaces').XtreamContentType[]
    ) => {
        try {
            // Recovery is parked in DOM storage before this destructive IPC.
            // Flush Chromium's pending disk writes before native chunks commit.
            event.sender.session.flushStorageData();
            const result = await requestWorkerWithEvents(
                event,
                'DB_DELETE_XTREAM_CONTENT',
                {
                    playlistId,
                    operationId,
                    contentTypes,
                }
            );
            // The phone's copy follows (3R-TEL-CATALOGUE).
            signalCatalogChanged();
            return result;
        } catch (error) {
            console.error('Error handling DB_DELETE_XTREAM_CONTENT:', error);
            throw error;
        }
    }
);

ipcMain.handle(
    'DB_RESTORE_XTREAM_USER_DATA',
    async (
        event,
        playlistId: string,
        favorites: unknown[],
        recentlyViewed: unknown[],
        operationId?: string
    ) => {
        try {
            return await requestWorkerWithEvents(
                event,
                'DB_RESTORE_XTREAM_USER_DATA',
                {
                    playlistId,
                    favorites,
                    recentlyViewed,
                    operationId,
                }
            );
        } catch (error) {
            console.error('Error handling DB_RESTORE_XTREAM_USER_DATA:', error);
            throw error;
        }
    }
);
