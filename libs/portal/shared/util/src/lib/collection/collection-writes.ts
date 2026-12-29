/** The saved lists a write can change: the favorites, or the history. */
export type CollectionWriteKind = 'favorites' | 'recent';

const writes: Record<CollectionWriteKind, number> = { favorites: 0, recent: 0 };

/**
 * Tell that a favorite or a history row was just written. Nothing reloads on
 * it: it only makes the rows kept from the last visit of Favourites and of
 * the history out of date (`CollectionLastVisitService`).
 */
export function noteCollectionWrite(kind: CollectionWriteKind): void {
    writes[kind]++;
}

/** Changes with every write the page of this kind would show. */
export function collectionWriteStamp(kind: CollectionWriteKind): string {
    // The history's rows carry hearts: a favorite changes its page too.
    return kind === 'favorites'
        ? `${writes.favorites}`
        : `${writes.favorites}/${writes.recent}`;
}
