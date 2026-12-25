import { DestroyRef, inject, Injectable } from '@angular/core';
import {
    collectionWriteStamp,
    CollectionWriteKind,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';

/** Another device's changes, or a sheet's: written, then told this way. */
const CHANGE_EVENTS = [
    'iptvnator-favorites-changed',
    'iptvnator-history-changed',
] as const;

export interface CollectionVisitKey {
    readonly mode: CollectionWriteKind;
    readonly scope: string;
    readonly playlistId?: string;
    readonly portalType?: string;
}

export interface CollectionVisit {
    /** What the saved lists were when these rows were read. */
    readonly stamp: string;
    readonly items: UnifiedCollectionItem[];
    readonly favoriteUids: ReadonlySet<string>;
}

/**
 * The rows Favourites and the history showed last, one list per page and
 * scope: the page is built again at each visit, and read everything again
 * behind a skeleton even seconds later (5-AUTRES-ECRANS-F1). Rows are given
 * back only while their stamp holds; after any change, the page reads first,
 * as it always did.
 */
@Injectable({ providedIn: 'root' })
export class CollectionLastVisitService {
    private readonly visits = new Map<string, CollectionVisit>();
    private told = 0;

    constructor() {
        const changed = () => {
            this.told++;
        };
        for (const event of CHANGE_EVENTS)
            window.addEventListener(event, changed);
        inject(DestroyRef).onDestroy(() => {
            for (const event of CHANGE_EVENTS)
                window.removeEventListener(event, changed);
        });
    }

    /** Take it before reading: a write made meanwhile must outdate the rows. */
    stamp(mode: CollectionWriteKind, sources: string): string {
        return [this.told, collectionWriteStamp(mode), sources].join('|');
    }

    read(key: CollectionVisitKey, stamp: string): CollectionVisit | null {
        const visit = this.visits.get(visitId(key));
        // An empty list proves nothing: a source may just have been unreadable.
        return visit?.stamp === stamp && visit.items.length > 0 ? visit : null;
    }

    keep(key: CollectionVisitKey, visit: CollectionVisit): void {
        this.visits.set(visitId(key), visit);
    }
}

function visitId(key: CollectionVisitKey): string {
    return [key.mode, key.scope, key.playlistId, key.portalType].join('|');
}
