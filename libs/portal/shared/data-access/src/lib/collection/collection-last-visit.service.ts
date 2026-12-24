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

/** Rows asked before their page opens, still being read. */
export interface CollectionRowsAhead {
    readonly stamp: string;
    readonly rows: Promise<UnifiedCollectionItem[]>;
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
    private readonly latest = new Map<CollectionWriteKind, CollectionVisit>();
    private readonly ahead = new Map<string, CollectionRowsAhead>();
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
        return stillTrue(this.visits.get(visitId(key)), stamp);
    }

    /**
     * What the page showed last, for the search opened from it: every
     * account's rows when they are known, else the list it was on. With an
     * account open, the page opens on that account's alone
     * (global-collection-route.component.ts).
     */
    lastShown(
        mode: CollectionWriteKind,
        stamp: string
    ): CollectionVisit | null {
        return (
            this.read({ mode, scope: 'all' }, stamp) ??
            stillTrue(this.latest.get(mode), stamp)
        );
    }

    keep(key: CollectionVisitKey, visit: CollectionVisit): void {
        this.visits.set(visitId(key), visit);
        this.latest.set(key.mode, visit);
    }

    /** Rows on their way: the page that opens meanwhile waits for them. */
    startAhead(
        key: CollectionVisitKey,
        ahead: CollectionRowsAhead
    ): () => void {
        const id = visitId(key);
        this.ahead.set(id, ahead);
        return () => {
            if (this.ahead.get(id) === ahead) this.ahead.delete(id);
        };
    }

    /** Those still true, as `read` says it of rows already kept. */
    rowsAhead(
        key: CollectionVisitKey,
        stamp: string
    ): Promise<UnifiedCollectionItem[]> | null {
        const ahead = this.ahead.get(visitId(key));
        return ahead?.stamp === stamp ? ahead.rows : null;
    }
}

/** An empty list proves nothing: a source may just have been unreadable. */
function stillTrue(
    visit: CollectionVisit | undefined,
    stamp: string
): CollectionVisit | null {
    return visit?.stamp === stamp && visit.items.length > 0 ? visit : null;
}

/**
 * Every account's list is the same one whichever account is open: the page
 * names that account all the same, and the search reads the list without it
 * (5-RECHERCHE-GROUPE-FAVORIS-DES-LA-1RE-IMAGE-F3).
 */
function visitId(key: CollectionVisitKey): string {
    return key.scope === 'all'
        ? `${key.mode}|all`
        : [key.mode, key.scope, key.playlistId, key.portalType].join('|');
}
