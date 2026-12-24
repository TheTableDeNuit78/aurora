import { DestroyRef, inject, Injectable } from '@angular/core';
import { collectionWriteStamp } from '@iptvnator/portal/shared/util/tokens';
import { isCatalogUnavailable } from '@iptvnator/shared/interfaces';
import type { FavoriteItem } from './services/favorite-item.interface';

/** An account's favourites of one type, by provider id. */
export interface XtreamFavoriteIds {
    readonly playlistId: string;
    readonly type: 'live' | 'movie' | 'series';
    readonly ids: ReadonlySet<string>;
    /** Those the catalogue no longer has: Direct's header leaves them out. */
    readonly gone: ReadonlySet<string>;
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
    a.size === b.size && [...a].every((id) => b.has(id));

/** A signal's `equal`: the same favourites read again wake nothing. */
export const sameXtreamFavorites = (
    a: XtreamFavoriteIds | null,
    b: XtreamFavoriteIds | null
): boolean =>
    a === b ||
    (!!a &&
        !!b &&
        a.playlistId === b.playlistId &&
        a.type === b.type &&
        sameSet(a.ids, b.ids) &&
        sameSet(a.gone, b.gone));

/** How many of them the catalogue still has. */
export const xtreamFavoritesInCatalog = (read: XtreamFavoriteIds): number =>
    [...read.ids].filter((id) => !read.gone.has(id)).length;

function favoritesOfType(
    playlistId: string,
    type: XtreamFavoriteIds['type'],
    items: readonly FavoriteItem[]
): XtreamFavoriteIds {
    const ids = new Set<string>();
    const there = new Set<string>();
    for (const item of items) {
        if (item.type !== type || item.xtream_id == null) continue;
        const id = String(item.xtream_id);
        ids.add(id);
        // The same title twice: one copy left is enough.
        if (
            item.content_id != null &&
            !isCatalogUnavailable({ catalogStatus: item.catalog_status })
        )
            there.add(id);
    }
    const gone = new Set([...ids].filter((id) => !there.has(id)));
    return { playlistId, type, ids, gone };
}

/**
 * The favourites read last, by account and type. A page is built again at
 * each visit, and no star was drawn until the base had answered, even back
 * from a sheet a second later (5-ETOILES-RETOUR-VIDES-F3 for the grids,
 * 5-DIRECT-ETOILES-RETOUR-VIDES-F3 for the channels and Direct's header).
 * Given back only while no favourite was written since, a star of ours
 * aside; each page reads the base behind them all the same, and shows what
 * it says.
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
     * A whole reading of the account: Films' gives Series and Direct their
     * stars too. `stamp` is the one taken before it.
     */
    keepRead(
        playlistId: string,
        items: readonly FavoriteItem[],
        stamp: string
    ): Record<XtreamFavoriteIds['type'], XtreamFavoriteIds> {
        const live = favoritesOfType(playlistId, 'live', items);
        const movie = favoritesOfType(playlistId, 'movie', items);
        const series = favoritesOfType(playlistId, 'series', items);
        for (const read of [live, movie, series]) this.keep(read, stamp);
        return { live, movie, series };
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
