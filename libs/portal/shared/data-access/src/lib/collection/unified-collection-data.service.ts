import { DestroyRef, inject, Injectable, Signal, signal } from '@angular/core';
import {
    CollectionContentType,
    CollectionScope,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { createCollectionReloadIndicator } from './collection-reload-indicator';
import { UnifiedFavoritesDataService } from './unified-favorites-data.service';
import { UnifiedRecentDataService } from './unified-recent-data.service';

export type CollectionMode = 'favorites' | 'recent';

export interface CollectionLoadRequest {
    scope: CollectionScope;
    playlistId?: string;
    portalType?: string;
}

/**
 * Reads and writes the rows of one unified collection (a favorites or a
 * recently-viewed list) and owns their loading state. Not `providedIn:
 * 'root'`: `UnifiedCollectionPageComponent` provides it, so every mounted
 * page has its own; the page itself keeps only the view concerns on top of
 * this.
 */
@Injectable()
export class UnifiedCollectionDataService {
    private readonly favoritesData = inject(UnifiedFavoritesDataService);
    private readonly recentData = inject(UnifiedRecentDataService);
    private readonly reloadIndicator = createCollectionReloadIndicator(
        inject(DestroyRef)
    );

    /** A load with nothing on screen: the skeleton stands for the rows. */
    readonly isLoading = signal(true);
    /**
     * No load has settled yet: the skeleton stands for the whole page. An
     * empty list that loads again (the scope switched from a playlist without
     * favorites) keeps its real header: the field being typed in, the toggle
     * just clicked and their focus survive.
     */
    readonly isFirstLoad = signal(true);
    /**
     * A reload (scope switch, favorites reload) is in flight while the
     * previous items stay mounted. Never swaps to the skeleton, so a playing
     * channel and the focused toggle survive.
     */
    readonly isReloading = this.reloadIndicator.active;
    /** `isReloading` past its grace period: progress bar + dimming render. */
    readonly showReloadIndicator = this.reloadIndicator.visible;
    readonly allItems = signal<UnifiedCollectionItem[]>([]);
    readonly favoriteUidSet = signal<ReadonlySet<string>>(new Set<string>());

    private readonly request = signal<CollectionLoadRequest | null>(null);
    /**
     * The request that produced `allItems`. Actions on displayed rows (Clear,
     * drag reorder) must use it, not the scope toggle's current value: during
     * a reload the toggle already names the requested scope while the
     * previous rows are still on screen, and "This playlist" against global
     * rows would delete other playlists' favorites or write foreign URLs into
     * this playlist.
     */
    readonly loadedRequest: Signal<CollectionLoadRequest | null> =
        this.request.asReadonly();

    private requestId = 0;
    /**
     * Replace the collection with the rows the request resolves to. Returns
     * the loaded rows, or `null` when the load was superseded by a newer one
     * or failed — in both cases the caller must not post-process it.
     */
    async load(
        params: CollectionLoadRequest & { mode: CollectionMode }
    ): Promise<UnifiedCollectionItem[] | null> {
        const requestId = ++this.requestId;
        if (this.allItems().length === 0) {
            this.isLoading.set(true);
        } else {
            this.reloadIndicator.begin();
        }

        try {
            const items =
                params.mode === 'favorites'
                    ? await this.favoritesData.getFavorites(
                          params.scope,
                          params.playlistId,
                          params.portalType
                      )
                    : await this.recentData.getRecentItems(
                          params.scope,
                          params.playlistId,
                          params.portalType
                      );
            const favoriteUids =
                params.mode === 'favorites'
                    ? new Set(items.map((item) => item.uid))
                    : await this.loadFavoriteUidSet(params, items);
            if (requestId !== this.requestId) {
                return null;
            }
            this.allItems.set(items);
            this.request.set({
                scope: params.scope,
                playlistId: params.playlistId,
                portalType: params.portalType,
            });
            this.favoriteUidSet.set(favoriteUids);
            return items;
        } catch {
            if (requestId !== this.requestId) {
                return null;
            }
            this.allItems.set([]);
            return null;
        } finally {
            if (requestId === this.requestId) {
                this.isLoading.set(false);
                this.isFirstLoad.set(false);
                this.reloadIndicator.settle();
            }
        }
    }

    async removeItem(
        mode: CollectionMode,
        item: UnifiedCollectionItem
    ): Promise<void> {
        if (mode === 'favorites') {
            await this.favoritesData.removeFavorite(item);
            this.favoriteUidSet.update((favoriteUids) => {
                const nextFavoriteUids = new Set(favoriteUids);
                nextFavoriteUids.delete(item.uid);
                return nextFavoriteUids;
            });
        } else {
            await this.recentData.removeRecentItem(item);
        }
        this.allItems.update((items) =>
            items.filter((i) => i.uid !== item.uid)
        );
    }

    async toggleFavorite(item: UnifiedCollectionItem): Promise<void> {
        const starred = !this.favoriteUidSet().has(item.uid);
        if (starred) {
            await this.favoritesData.addFavorite(item);
        } else {
            await this.favoritesData.removeFavorite(item);
        }

        // On the hearts of the moment, not those of the click: another one
        // clicked before this write ended stays as it was clicked.
        this.favoriteUidSet.update((favoriteUids) => {
            const nextFavoriteUids = new Set(favoriteUids);
            if (starred) {
                nextFavoriteUids.add(item.uid);
            } else {
                nextFavoriteUids.delete(item.uid);
            }
            return nextFavoriteUids;
        });
    }

    /**
     * `items` are the live rows on screen, in their new order. A row the
     * page hides ("Show French content only", choice C56 B) keeps its slot
     * and stays saved: the moved rows fill the slots of the shown ones, so
     * unticking the option finds every favorite where it was.
     */
    async reorder(
        items: UnifiedCollectionItem[],
        request: CollectionLoadRequest
    ): Promise<void> {
        const moved = new Set(items.map((item) => item.uid));
        let next = 0;
        const live = this.allItems()
            .filter((item) => item.contentType === 'live')
            .map((item) => (moved.has(item.uid) ? items[next++] : item));
        const ordered = [...live, ...items.slice(next)];
        const nonLive = this.allItems().filter((i) => i.contentType !== 'live');
        this.allItems.set([...ordered, ...nonLive]);
        await this.favoritesData.reorder(ordered, request);
    }

    /**
     * Drop the rows of one type from the list, without persisting — only
     * those of `only` when given: a row the page hides ("Show French content
     * only", choice C56 B) was not cleared, and comes back unticked.
     */
    dropContentType(
        contentType: CollectionContentType,
        only?: ReadonlySet<string>
    ): void {
        this.allItems.update((items) =>
            items.filter(
                (item) =>
                    item.contentType !== contentType ||
                    (only !== undefined && !only.has(item.uid))
            )
        );
    }

    clearFavorites(items: UnifiedCollectionItem[]): Promise<void> {
        return this.favoritesData.clearFavorites(items);
    }

    removeRecentItemsBatch(items: UnifiedCollectionItem[]): Promise<void> {
        return this.recentData.removeRecentItemsBatch(items);
    }

    /** Move a just-played item back to the head of the recent list. */
    promoteRecentItem(item: UnifiedCollectionItem): void {
        this.allItems.update((items) => {
            const nextItems = [
                item,
                ...items.filter((candidate) => candidate.uid !== item.uid),
            ];
            return nextItems.sort(
                (a, b) =>
                    new Date(b.viewedAt ?? 0).getTime() -
                    new Date(a.viewedAt ?? 0).getTime()
            );
        });
    }

    private async loadFavoriteUidSet(
        params: CollectionLoadRequest,
        recentItems: UnifiedCollectionItem[]
    ): Promise<ReadonlySet<string>> {
        try {
            const favorites = await this.favoritesData.getFavorites(
                params.scope,
                params.playlistId,
                params.portalType
            );
            const uids = new Set(favorites.map((item) => item.uid));
            const memberships = new Set(
                favorites.map((item) => this.favoritesData.membershipUid(item))
            );
            for (const item of recentItems) {
                if (
                    item.sourceType === 'stalker' &&
                    memberships.has(this.favoritesData.membershipUid(item))
                )
                    uids.add(item.uid);
            }
            await Promise.all(
                recentItems.map(async (item) => {
                    if (item.sourceType !== 'xtream' || !uids.has(item.uid))
                        return;
                    // Favorites can retain an older, incompatible movie with this UID.
                    // Let the owning data source check this exact recent catalog row.
                    const matches = await this.favoritesData
                        .isXtreamFavorite(item)
                        .catch(() => false);
                    if (!matches) uids.delete(item.uid);
                })
            );
            return uids;
        } catch {
            return new Set<string>();
        }
    }
}
