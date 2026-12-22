/**
 * Category IPC event handlers
 * Operations for managing categories within playlists
 */

import { signalCatalogChanged } from '../../services/catalog-imported-signal';
import { handleWorkerRequest } from './worker-events.utils';

handleWorkerRequest(
    'DB_HAS_CATEGORIES',
    (playlistId: string, type: 'live' | 'movies' | 'series') => ({
        playlistId,
        type,
    })
);

handleWorkerRequest(
    'DB_GET_CATEGORIES',
    (playlistId: string, type: 'live' | 'movies' | 'series') => ({
        playlistId,
        type,
    })
);

handleWorkerRequest(
    'DB_SAVE_CATEGORIES',
    (
        playlistId: string,
        categories: Array<{
            category_name: string;
            category_id: string | number;
        }>,
        type: 'live' | 'movies' | 'series',
        hiddenCategoryXtreamIds?: number[]
    ) => ({
        playlistId,
        categories,
        type,
        hiddenCategoryXtreamIds,
    })
);

handleWorkerRequest(
    'DB_UPDATE_CATEGORY_VISIBILITY',
    (categoryIds: number[], hidden: boolean, explicit?: boolean) => ({
        categoryIds,
        hidden,
        ...(explicit === undefined ? {} : { explicit }),
    }),
    undefined,
    // 3R-TEL-CATEGORIES-GERER-F5: a category hidden or shown on the PC, the
    // phone's copy follows at once — it waited up to 6 h.
    signalCatalogChanged
);

handleWorkerRequest(
    'DB_GET_ALL_CATEGORIES',
    (playlistId: string, type: 'live' | 'movies' | 'series') => ({
        playlistId,
        type,
    })
);
