/**
 * Content IPC event handlers
 * Operations for managing and searching content (streams, movies, series)
 */

import { ipcMain } from 'electron';
import {
    handleWorkerRequest,
    requestWorkerWithEvents,
} from './worker-events.utils';
import {
    signalCatalogChanged,
    signalCatalogImported,
} from '../../services/catalog-imported-signal';
import { getDatabase } from '../../database/connection';
import { databaseWorkerClient } from '../../services/database-worker-client';
import {
    readXtreamList,
    updateXtreamCatalog,
} from '../../services/xtream-catalog-update';
import type {
    ContentMetadataPatch,
    ProgrammeSearchRequest,
    XtreamCatalogSyncResult,
    XtreamCatalogUpdateRequest,
    XtreamCatalogUpdateTypeOutcome,
} from '@iptvnator/shared/interfaces';

handleWorkerRequest(
    'DB_HAS_CONTENT',
    (playlistId: string, type: 'live' | 'movie' | 'series') => ({
        playlistId,
        type,
    })
);

// T19d: the « Catalogue » box of Comptes.
handleWorkerRequest('DB_COUNT_CONTENT_BY_TYPE', (playlistId: string) => ({
    playlistId,
}));

// 5-FILMS-F3: a list read ahead is shown only while this stays the same.
handleWorkerRequest('DB_GET_CATALOG_REVISION', () => ({}));

// D798: the home page's cards, compared with their account's titles.
handleWorkerRequest(
    'DB_TITLES_TOLD_APART_BY_COUNTRY',
    (playlistId: string) => ({ playlistId })
);

// Idea 57: « À la télé », under the search page's titles.
handleWorkerRequest(
    'DB_SEARCH_PROGRAMMES',
    (request: ProgrammeSearchRequest) => request
);

handleWorkerRequest(
    'DB_GET_CONTENT',
    (
        playlistId: string,
        type: 'live' | 'movie' | 'series',
        form?: 'columns'
    ) => ({
        playlistId,
        type,
        ...(form === undefined ? {} : { form }),
    })
);

handleWorkerRequest(
    'DB_GET_GLOBAL_RECENTLY_ADDED',
    (
        kind: 'all' | 'vod' | 'series' = 'all',
        limit = 200,
        playlistType?:
            'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url'
    ) => ({
        kind,
        limit,
        playlistType,
    })
);

ipcMain.handle(
    'DB_SAVE_CONTENT',
    async (
        event,
        playlistId: string,
        streams: Array<Record<string, unknown>>,
        type: 'live' | 'movie' | 'series',
        operationId?: string
    ) => {
        try {
            const result = await requestWorkerWithEvents(
                event,
                'DB_SAVE_CONTENT',
                { playlistId, streams, type, operationId }
            );
            // New films or series: their French sound is listened to soon (C142 a).
            if (type !== 'live') signalCatalogImported();
            // Any type: the phone's copy follows (3R-TEL-CATALOGUE).
            signalCatalogChanged();
            return result;
        } catch (error) {
            console.error('Error handling DB_SAVE_CONTENT:', error);
            throw error;
        }
    }
);

/** A type the update downloaded and changed in the base, in any way. */
function catalogTypeChanged(type: XtreamCatalogUpdateTypeOutcome): boolean {
    return (
        type.downloaded &&
        type.applied &&
        type.added +
            type.updated +
            type.removed +
            type.categoriesAdded +
            type.categoriesRenamed +
            type.categoriesRemoved >
            0
    );
}

/** One update at a time per account: a second one waits for the first. */
const catalogUpdates = new Map<string, Promise<unknown>>();

// R5 (C207 b, C216 a): the daily update and « Actualiser », by difference.
// The lists go from the provider to the worker; only the counts come back.
ipcMain.handle(
    'XTREAM_UPDATE_CATALOG',
    async (_event, request: XtreamCatalogUpdateRequest) => {
        const previous = catalogUpdates.get(request.playlistId);
        const run = (previous ?? Promise.resolve())
            .catch(() => undefined)
            .then(async () => {
                await getDatabase();
                const outcome = await updateXtreamCatalog(request, {
                    readList: readXtreamList,
                    sync: (
                        playlistId,
                        type,
                        categories,
                        streams,
                        acceptShrunk
                    ) =>
                        databaseWorkerClient.request<XtreamCatalogSyncResult>(
                            'DB_SYNC_XTREAM_CATALOG',
                            {
                                playlistId,
                                type,
                                categories,
                                streams,
                                ...(acceptShrunk ? { acceptShrunk: true } : {}),
                            }
                        ),
                    log: (message) => console.warn(message),
                });
                // New films or series: their French sound is listened to soon (C142 a).
                if (
                    outcome.types.some(
                        (type) =>
                            type.type !== 'live' &&
                            type.downloaded &&
                            type.added > 0
                    )
                )
                    signalCatalogImported();
                // Anything changed, the live channels and removals included:
                // the phone's copy follows (3R-TEL-CATALOGUE).
                if (outcome.types.some(catalogTypeChanged))
                    signalCatalogChanged();
                return outcome;
            });
        catalogUpdates.set(request.playlistId, run);
        try {
            return await run;
        } catch (error) {
            console.error('Error handling XTREAM_UPDATE_CATALOG:', error);
            throw error;
        } finally {
            if (catalogUpdates.get(request.playlistId) === run)
                catalogUpdates.delete(request.playlistId);
        }
    }
);

handleWorkerRequest(
    'DB_CLEAR_XTREAM_IMPORT_CACHE',
    (playlistId: string, type: 'live' | 'movie' | 'series') => ({
        playlistId,
        type,
    })
);

handleWorkerRequest(
    'DB_GET_CONTENT_BY_XTREAM_ID',
    (
        xtreamId: number,
        playlistId: string,
        contentType?: 'live' | 'movie' | 'series',
        identity?: ContentMetadataPatch,
        categoryId?: number
    ) => ({
        xtreamId,
        playlistId,
        contentType,
        ...(identity ? { identity } : {}),
        ...(categoryId !== undefined ? { categoryId } : {}),
    })
);

handleWorkerRequest(
    'DB_GET_CONTENT_BY_XTREAM_IDS',
    (
        xtreamIds: number[],
        playlistId: string,
        contentType: 'live' | 'movie' | 'series'
    ) => ({ xtreamIds, playlistId, contentType })
);

handleWorkerRequest(
    'DB_SET_CONTENT_METADATA_IF_MISSING',
    (contentId: number, patch?: ContentMetadataPatch) => ({
        contentId,
        patch,
    })
);

handleWorkerRequest(
    'DB_SEARCH_CONTENT',
    (
        playlistId: string,
        searchTerm: string,
        types: string[],
        excludeHidden = false,
        nearly = false
    ) => ({
        playlistId,
        searchTerm,
        types,
        excludeHidden,
        nearly,
    })
);
