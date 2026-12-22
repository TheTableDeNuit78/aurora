import type {
    ElectronBridgeFavoriteReorderUpdate,
    XtreamFavoriteRemovalRef,
} from '@iptvnator/shared/interfaces';
/**
 * Favorites IPC event handlers
 * Operations for managing user's favorite content
 */

import type { XtreamBackupFavoriteItem } from '@iptvnator/shared/interfaces';
import { pcActivityChanged } from '../../services/hosted-mirror-signal';
import { handleWorkerRequest } from './worker-events.utils';

// T3 step 3: each favourite the PC writes reaches its own server too.
handleWorkerRequest(
    'DB_ADD_FAVORITE',
    (contentId: number, playlistId: string, backdropUrl?: string) => ({
        contentId,
        playlistId,
        backdropUrl,
    }),
    undefined,
    pcActivityChanged
);

handleWorkerRequest(
    'DB_REMOVE_FAVORITE',
    (contentId: XtreamFavoriteRemovalRef, playlistId: string) => ({
        contentId,
        playlistId,
    }),
    undefined,
    pcActivityChanged
);

handleWorkerRequest(
    'DB_IS_FAVORITE',
    (contentId: number, playlistId: string) => ({
        contentId,
        playlistId,
    })
);

handleWorkerRequest('DB_GET_FAVORITES', (playlistId: string) => ({
    playlistId,
}));

handleWorkerRequest('DB_GET_ALL_GLOBAL_FAVORITES', () => ({}));

handleWorkerRequest(
    'DB_REORDER_GLOBAL_FAVORITES',
    (updates: ElectronBridgeFavoriteReorderUpdate[]) => ({
        updates,
    })
);

handleWorkerRequest(
    'DB_RESTORE_XTREAM_FAVORITES',
    (
        playlistId: string,
        favorites: XtreamBackupFavoriteItem[],
        restoreId?: string
    ) => ({ playlistId, favorites, restoreId }),
    undefined,
    pcActivityChanged
);

handleWorkerRequest('DB_GET_FAVORITES_FOR_BACKUP', (playlistId: string) => ({
    playlistId,
}));
