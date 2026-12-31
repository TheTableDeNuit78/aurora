import {
    computed,
    DestroyRef,
    inject,
    Injectable,
    Signal,
    signal,
} from '@angular/core';
import {
    ClickedStars,
    CollectionContentType,
    noteCollectionWrite,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { ClickedStarNotes } from '@iptvnator/portal/xtream/data-access';
import { CollectionLastVisitService } from './collection-last-visit.service';
import { LeavingRows } from './collection-leaving-rows';
import { createCollectionReloadIndicator } from './collection-reload-indicator';
import {
    type CollectionLoadRequest,
    type CollectionMode,
    type CollectionPageRequest,
    isSameList,
} from './collection-request';
import { injectCollectionRows } from './collection-rows';
import { UnifiedFavoritesDataService } from './unified-favorites-data.service';
import {
    type ShownCollectionRows,
    UnifiedRecentDataService,
} from './unified-recent-data.service';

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
    private readonly readRows = injectCollectionRows();
    private readonly lastVisit = inject(CollectionLastVisitService);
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
    private readonly heartsKnown = signal(false);
    private readonly clickedStars = new ClickedStars();
    private readonly starNotes = inject(ClickedStarNotes);
    /** The last write of each heart: the next click on it waits for its end. */
    private readonly heartWrites = new Map<string, Promise<void>>();
    /** Hearts written so far: those read meanwhile may be from before. */
    private heartsWritten = 0;
    /**
     * The hearts to draw. `null` until they are read: an empty heart that
     * fills under the finger would say "not a favorite" of one that is.
     */
    readonly shownHearts = computed<ReadonlySet<string> | null>(() =>
        this.heartsKnown()
            ? this.clickedStars.over(this.favoriteUidSet())
            : null
    );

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
    /** The next reading only checks the last visit's rows, on screen already. */
    private showsLastVisit = false;
    /** Changes the page made itself: its rows hold them. */
    private ownChanges = 0;
    private readonly leaving = new LeavingRows();
    /**
     * The history's hearts, read once its rows are on screen: reading every
     * favorite, then each row's own, held the whole page back
     * (5-AUTRES-ECRANS-F1).
     */
    private hearts: Promise<void> = Promise.resolve();

    /**
     * Put the rows of the last visit on screen, when nothing changed since:
     * the page opens on them, and `load` reads them again behind. `null`
     * when there are none to show.
     */
    showLastVisit(
        params: CollectionPageRequest
    ): UnifiedCollectionItem[] | null {
        const stamp = this.stampOf(params);
        if (stamp === null || !this.isFirstLoad()) return null;
        const visit = this.lastVisit.read(params, stamp);
        if (!visit) return null;
        this.showsLastVisit = true;
        this.allItems.set(visit.items);
        this.favoriteUidSet.set(visit.favoriteUids);
        this.heartsKnown.set(true);
        this.request.set({
            scope: params.scope,
            playlistId: params.playlistId,
            portalType: params.portalType,
        });
        this.isLoading.set(false);
        this.isFirstLoad.set(false);
        return visit.items;
    }

    /**
     * Read the rows of a page about to open, and keep them as its last visit
     * would: it opens on them (5-FAVORIS-HISTORIQUE-DES-LE-SURVOL-F3).
     * Nothing to do when they are kept already, or on their way.
     */
    async readAhead(params: CollectionPageRequest): Promise<void> {
        const stamp = this.stampOf(params);
        if (
            stamp === null ||
            this.lastVisit.read(params, stamp) ||
            this.lastVisit.rowsAhead(params, stamp)
        )
            return;
        const rows = this.readRows(params);
        const ended = this.lastVisit.startAhead(params, { stamp, rows });
        // Neither rejects: what could not be read is not kept.
        await this.load(params);
        await this.heartsRead();
        ended();
    }

    /**
     * Replace the collection with the rows the request resolves to. Returns
     * the loaded rows, or `null` when the load was superseded by a newer one
     * or failed — in both cases the caller must not post-process it.
     */
    async load(
        params: CollectionPageRequest
    ): Promise<UnifiedCollectionItem[] | null> {
        const requestId = ++this.requestId;
        const stamp = this.stampOf(params);
        const ownChanges = this.ownChanges;
        const shown = this.allItems();
        // Behind the last visit's rows: nobody asked for it, so no bar and
        // no dimming. The next one is an ordinary reload again.
        const behind = this.showsLastVisit;
        this.showsLastVisit = false;
        this.leaving.readingStarts();
        if (shown.length === 0) {
            this.isLoading.set(true);
        } else if (!behind) {
            this.reloadIndicator.begin();
        }

        try {
            // The page opens while its rows are read ahead: a second reading
            // would only queue behind the first.
            const ahead =
                stamp !== null && this.isFirstLoad()
                    ? this.lastVisit.rowsAhead(params, stamp)
                    : null;
            const read = await (ahead ?? this.readRows(params));
            if (requestId !== this.requestId) {
                return null;
            }
            // Read before what was just clicked was saved: the rows on
            // screen hold that change, these may not.
            if (behind && ownChanges !== this.ownChanges) {
                return null;
            }
            const items = this.leaving.outOf(read);
            // The same rows keep their place, an open sheet included.
            if (!behind || JSON.stringify(shown) !== JSON.stringify(items)) {
                this.allItems.set(items);
            }
            const before = this.request();
            const rows: CollectionLoadRequest = {
                scope: params.scope,
                playlistId: params.playlistId,
                portalType: params.portalType,
            };
            this.request.set(rows);
            if (params.mode === 'favorites') {
                const favoriteUids = new Set(items.map((item) => item.uid));
                this.favoriteUidSet.set(favoriteUids);
                this.heartsKnown.set(true);
                this.keepVisit(params, stamp, items, favoriteUids);
            } else {
                // The same list read again keeps its hearts meanwhile;
                // another list's say nothing of these rows.
                if (before && !isSameList(before, rows))
                    this.heartsKnown.set(false);
                this.hearts = this.readHearts(rows, items, (favoriteUids) =>
                    this.keepVisit(params, stamp, items, favoriteUids)
                );
            }
            return items;
        } catch {
            if (requestId !== this.requestId) {
                return null;
            }
            if (!behind) this.allItems.set(this.leaving.outOf([]));
            return null;
        } finally {
            if (requestId === this.requestId) {
                this.isLoading.set(false);
                this.isFirstLoad.set(false);
                this.reloadIndicator.settle();
            }
        }
    }

    /** The hearts of the rows on screen are the saved ones from here on. */
    async heartsRead(): Promise<void> {
        let read: Promise<void>;
        do {
            read = this.hearts;
            await read;
        } while (read !== this.hearts);
    }

    /**
     * Take a row off, at the click: the base follows
     * (5-FAVORIS-HISTORIQUE-OTER-AU-CLIC-F1). A refused write rejects, and
     * the row is back where it was.
     */
    async removeItem(
        mode: CollectionMode,
        item: UnifiedCollectionItem
    ): Promise<void> {
        this.allItems.update((items) => this.leaving.takeOff(item.uid, items));
        // Now as well as once written: the page opened again meanwhile would
        // show the last visit's rows, this one among them.
        noteCollectionWrite(mode);
        const noted =
            mode === 'favorites' ? this.noteStar(item, false) : undefined;
        try {
            await this.saved(
                mode,
                mode === 'favorites'
                    ? this.favoritesData.removeFavorite(item)
                    : this.recentData.removeRecentItem(item)
            ).finally(noted);
        } catch (error) {
            const back = this.leaving.refused(item.uid);
            if (back) this.allItems.update(back);
            // The list read again meanwhile was drawn without it.
            if (back && mode === 'favorites') {
                this.favoriteUidSet.update(
                    (favoriteUids) => new Set([...favoriteUids, item.uid])
                );
            }
            throw error;
        }
        this.leaving.saved(item.uid);
        if (mode === 'favorites') {
            this.favoriteUidSet.update((favoriteUids) => {
                const nextFavoriteUids = new Set(favoriteUids);
                nextFavoriteUids.delete(item.uid);
                return nextFavoriteUids;
            });
        }
    }

    /**
     * Turn over the heart on screen, at the click: the base follows
     * (5-GESTES-F1). A double click writes once each way; a refused write
     * rejects, and the heart is the saved one again.
     */
    toggleFavorite(item: UnifiedCollectionItem): Promise<void> {
        const starred = !(
            this.clickedStars.shown(item.uid) ??
            this.favoriteUidSet().has(item.uid)
        );
        const over = this.clickedStars.click(item.uid, starred);
        const noted = this.noteStar(item, starred);
        const previous = this.heartWrites.get(item.uid) ?? Promise.resolve();
        const write = previous
            .catch(() => undefined)
            .then(() => this.writeFavorite(item, starred))
            .finally(() => {
                noted?.();
                over();
            });
        this.heartWrites.set(item.uid, write);
        return write;
    }

    /** Kept for the next start if Aurora closes before the write. */
    private noteStar(
        item: UnifiedCollectionItem,
        starred: boolean
    ): (() => void) | undefined {
        if (item.sourceType !== 'xtream' || !item.xtreamId) return undefined;
        return this.starNotes.note({
            playlistId: item.playlistId,
            type: item.contentType,
            xtreamId: item.xtreamId,
            starred,
            backdropUrl: item.posterUrl ?? item.logo ?? undefined,
            identity: item.xtreamIdentity,
        });
    }

    private async writeFavorite(
        item: UnifiedCollectionItem,
        starred: boolean
    ): Promise<void> {
        // Only a Stalker favorite would be saved twice: the others are
        // written at once, without the hearts being read behind.
        if (item.sourceType === 'stalker') await this.heartsRead();
        // Read since, or the click before it refused: the base holds already
        // what this one asks for.
        if (this.favoriteUidSet().has(item.uid) === starred) return;
        await this.saved(
            'favorites',
            starred
                ? this.favoritesData.addFavorite(item)
                : this.favoritesData.removeFavorite(item)
        );

        this.heartsWritten++;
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
        await this.saved(
            'favorites',
            this.favoritesData.reorder(ordered, request)
        );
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
        this.ownChanges++;
        this.allItems.update((items) =>
            items.filter(
                (item) =>
                    item.contentType !== contentType ||
                    (only !== undefined && !only.has(item.uid))
            )
        );
    }

    clearFavorites(items: UnifiedCollectionItem[]): Promise<void> {
        return this.saved(
            'favorites',
            this.favoritesData.clearFavorites(items)
        );
    }

    /** The whole history of `request`, or one `kind` of it, `shown` only. */
    clearHistory(
        request: CollectionLoadRequest,
        shown: ShownCollectionRows,
        kind?: CollectionContentType
    ): Promise<void> {
        return this.saved(
            'recent',
            this.recentData.clearHistory(request, shown, kind)
        );
    }

    /** Move a just-played item back to the head of the recent list. */
    promoteRecentItem(item: UnifiedCollectionItem): void {
        this.ownChanges++;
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

    /** `null` as long as the sources are not known: nothing is kept. */
    private stampOf(params: CollectionPageRequest): string | null {
        return params.sources == null
            ? null
            : this.lastVisit.stamp(params.mode, params.sources);
    }

    private keepVisit(
        params: CollectionPageRequest,
        stamp: string | null,
        items: UnifiedCollectionItem[],
        favoriteUids: ReadonlySet<string>
    ): void {
        if (stamp !== null)
            this.lastVisit.keep(params, { stamp, items, favoriteUids });
    }

    /** The page's own writes: some go to the base without the data source. */
    private async saved<T>(
        kind: CollectionMode,
        write: Promise<T>
    ): Promise<T> {
        this.ownChanges++;
        try {
            return await write;
        } finally {
            noteCollectionWrite(kind);
        }
    }

    /** Never rejects: `loadFavoriteUidSet` answers a failure with `null`. */
    private async readHearts(
        rows: CollectionLoadRequest,
        items: UnifiedCollectionItem[],
        keep: (favoriteUids: ReadonlySet<string>) => void
    ): Promise<void> {
        let favoriteUids: ReadonlySet<string> | null;
        let written: number;
        do {
            written = this.heartsWritten;
            favoriteUids = await this.loadFavoriteUidSet(rows, items);
            // Other rows took their place: their own reading answers for them.
            if (this.request() !== rows) return;
            // A heart written meanwhile: these may be from before it.
        } while (written !== this.heartsWritten);
        this.favoriteUidSet.set(favoriteUids ?? new Set<string>());
        this.heartsKnown.set(true);
        // Unread hearts look empty: kept, a click would add the favorite it
        // means to take off.
        if (favoriteUids) keep(favoriteUids);
    }

    private async loadFavoriteUidSet(
        params: CollectionLoadRequest,
        recentItems: UnifiedCollectionItem[]
    ): Promise<ReadonlySet<string> | null> {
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
            return null;
        }
    }
}
