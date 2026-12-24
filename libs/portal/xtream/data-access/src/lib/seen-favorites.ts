import { DestroyRef, inject, Injectable } from '@angular/core';
import { collectionWriteStamp } from '@iptvnator/portal/shared/util/tokens';

/** An account's favourites of one type, by provider id. */
export interface XtreamFavoriteIds {
    readonly playlistId: string;
    readonly type: 'live' | 'movie' | 'series';
    readonly ids: ReadonlySet<string>;
}

/**
 * The favourites a grid showed last, by account and type. Its page is built
 * again at each visit, and no card had its star until the base had answered,
 * even back from a sheet a second later (5-ETOILES-RETOUR-VIDES-F3). Given
 * back only while no favourite was written since, a star of ours aside; the
 * grid reads the base behind them all the same, and shows what it says.
 */
@Injectable({ providedIn: 'root' })
export class XtreamSeenFavorites {
    private readonly seen = new Map<
        string,
        { readonly stamp: string; readonly read: XtreamFavoriteIds }
    >();
    /** Changes told by another page, or come from another device. */
    private told = 0;

    constructor() {
        const listening = new AbortController();
        window.addEventListener(
            'iptvnator-favorites-changed',
            () => {
                this.told++;
            },
            { signal: listening.signal }
        );
        inject(DestroyRef).onDestroy(() => listening.abort());
    }

    /** Take it before reading: a write made meanwhile must outdate the ids. */
    stamp(): string {
        return `${this.told}|${collectionWriteStamp('favorites')}`;
    }

    of(
        playlistId: string | null | undefined,
        type: XtreamFavoriteIds['type'] | null
    ): XtreamFavoriteIds | null {
        const kept = this.seen.get(`${playlistId}:${type}`);
        return kept?.stamp === this.stamp() ? kept.read : null;
    }

    keep(read: XtreamFavoriteIds, stamp = this.stamp()): void {
        this.seen.set(`${read.playlistId}:${read.type}`, { stamp, read });
    }

    /**
     * One star turned, a sheet's or a grid's: as clicked at once, then, by
     * what this gives back, as the base holds it (null: nothing was written).
     */
    turn(
        playlistId: string,
        type: XtreamFavoriteIds['type'],
        id: string,
        shown: boolean | null
    ): (saved: boolean | null) => void {
        const known = this.of(playlistId, type);
        if (!known) return () => undefined;
        const before = known.ids.has(id);
        const show = (isFavorite: boolean | null) => {
            const read = this.seen.get(`${playlistId}:${type}`)?.read ?? known;
            const ids = new Set(read.ids);
            if (isFavorite ?? before) ids.add(id);
            else ids.delete(id);
            this.keep({ ...read, ids });
        };
        show(shown);
        return show;
    }
}
