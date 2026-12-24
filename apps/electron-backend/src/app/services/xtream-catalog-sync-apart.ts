import { randomUUID } from 'crypto';
import type {
    ElectronBridgePortalContentType,
    XtreamCatalogSyncResult,
} from '@iptvnator/shared/interfaces';
import { databaseWorkerClient } from './database-worker-client';
import { askAWorkerOfItsOwn } from './database-worker-of-its-own';

export interface XtreamCatalogSyncRequest {
    readonly playlistId: string;
    readonly type: ElectronBridgePortalContentType;
    /** The provider's two answers as they came: the worker reads them. */
    readonly categories: Uint8Array;
    readonly streams: Uint8Array;
    /** Hugo's « Appliquer quand même » (C221 c). */
    readonly acceptShrunk?: true;
}

/**
 * 5-ACTUALISER-CATALOGUE-A-PART-F3 (Hugo, 20 Dec 2026: « tres bien reduire
 * tout le temps en ms de chaque truc de l'app »): « Actualiser » and the
 * daily update read the provider's whole list, then every title kept, and
 * compare them in one go. In the app's worker, a sheet or a search asked
 * meanwhile waited for the end: 665 ms for 106,522 films (21 Dec 2026).
 *
 * That work now has a worker of its own. The app's one is told when it begins
 * and ends: it keeps the revision the lists read ahead are judged on
 * (`catalog-revision.ts`). It still runs a first import itself, whose single
 * transaction would keep a star or a position from being saved.
 */
export async function syncXtreamCatalogApart(
    request: XtreamCatalogSyncRequest
): Promise<XtreamCatalogSyncResult> {
    const { playlistId, type } = request;
    const mark = randomUUID();
    const apart = await databaseWorkerClient.request<boolean>(
        'DB_BEGIN_CATALOG_SYNC_APART',
        { playlistId, type, mark }
    );
    if (!apart)
        return databaseWorkerClient.request<XtreamCatalogSyncResult>(
            'DB_SYNC_XTREAM_CATALOG',
            request
        );
    try {
        return await askAWorkerOfItsOwn<XtreamCatalogSyncResult>(
            'DB_SYNC_XTREAM_CATALOG_APART',
            request
        );
    } finally {
        // A failure too keeps what it committed. Not told, the app's worker
        // is gone: the next one starts from a new revision.
        await databaseWorkerClient
            .request<boolean>('DB_END_CATALOG_SYNC_APART', { mark })
            .catch((error) =>
                console.warn('[Catalog update] End not told:', error)
            );
    }
}
