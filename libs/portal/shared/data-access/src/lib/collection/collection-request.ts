import { CollectionScope } from '@iptvnator/portal/shared/util';

export type CollectionMode = 'favorites' | 'recent';

export interface CollectionLoadRequest {
    scope: CollectionScope;
    playlistId?: string;
    portalType?: string;
}

export interface CollectionPageRequest extends CollectionLoadRequest {
    mode: CollectionMode;
    /**
     * What the sources hold now; without it nothing is kept for the next
     * visit, nor shown from the last one.
     */
    sources?: string | null;
}

export function isSameList(
    a: CollectionLoadRequest,
    b: CollectionLoadRequest
): boolean {
    return (
        a.scope === b.scope &&
        a.playlistId === b.playlistId &&
        a.portalType === b.portalType
    );
}
