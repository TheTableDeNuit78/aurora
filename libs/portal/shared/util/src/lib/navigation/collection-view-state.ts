import type { CollectionContentType } from '../collection/unified-collection-item.interface';
import type { CollectionScope } from '../collection/scope-toggle.service';

export const COLLECTION_VIEW_STATE_KEY = 'collectionViewState';
/** One-use file:// reload handoff; never a persisted collection preference. */
export const COLLECTION_RELOAD_STATE_KEY =
    'iptvnator:renderer-reload-collection';

export interface CollectionViewState {
    selectedContentType?: CollectionContentType;
    scope?: CollectionScope;
    /**
     * Favourites' « Tout » pill (the old app's `FavoritesPage.tsx:18-23`):
     * every kind at once. Only `true` is kept; a kind's pill is
     * `selectedContentType` alone.
     */
    showAll?: true;
    /** The list of his own open on Favourites (idea 122). */
    list?: string;
}

export function buildCollectionViewState(params: {
    selectedContentType?: CollectionContentType | null;
    scope?: CollectionScope | null;
    showAll?: boolean | null;
    list?: unknown;
}): CollectionViewState | null {
    const selectedContentType = normalizeCollectionContentType(
        params.selectedContentType
    );
    const scope = normalizeCollectionScope(params.scope);
    const showAll = params.showAll === true;
    const list = typeof params.list === 'string' ? params.list : '';

    if (!selectedContentType && !scope && !showAll && !list) {
        return null;
    }

    return {
        ...(selectedContentType ? { selectedContentType } : {}),
        ...(scope ? { scope } : {}),
        ...(showAll ? { showAll: true as const } : {}),
        ...(list ? { list } : {}),
    };
}

export function getCollectionViewState(
    state: unknown
): CollectionViewState | null {
    const record = toStateRecord(state);
    const candidate = toStateRecord(record?.[COLLECTION_VIEW_STATE_KEY]);

    return buildCollectionViewState({
        selectedContentType: candidate?.[
            'selectedContentType'
        ] as CollectionContentType | null,
        scope: candidate?.['scope'] as CollectionScope | null,
        showAll: candidate?.['showAll'] === true,
        list: candidate?.['list'],
    });
}

function normalizeCollectionContentType(
    value: CollectionContentType | null | undefined
): CollectionContentType | null {
    return value === 'live' || value === 'movie' || value === 'series'
        ? value
        : null;
}

function normalizeCollectionScope(
    value: CollectionScope | null | undefined
): CollectionScope | null {
    return value === 'playlist' || value === 'all' ? value : null;
}

function toStateRecord(state: unknown): Record<string, unknown> | null {
    return state && typeof state === 'object'
        ? (state as Record<string, unknown>)
        : null;
}
