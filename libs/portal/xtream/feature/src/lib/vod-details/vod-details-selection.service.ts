import { Injectable, computed, inject, linkedSignal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { createPlaybackSessionKey } from '@iptvnator/playback/util';
import { isProviderOnlyDetailState } from '@iptvnator/portal/shared/util';
import {
    resolveXtreamVodPlaybackSource,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    getXtreamVodInfo,
    XtreamCategory,
    XtreamVodDetails,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import {
    buildXtreamVodFallbackViewModel,
    hasUsableXtreamVodMetadata,
} from './vod-details-fallback.util';
import { sheetRowExtras } from './sheet-row-extras';
import { vodCatalogPreview } from './vod-details-preview';
import { resolveVodMultiSourceMovie } from './vod-multi-source-identity';

type XtreamVodIdentityItem = XtreamVodDetails & {
    readonly id?: number | string;
    readonly stream_id?: number | string;
    readonly xtream_id?: number | string;
};

function resolveVodIdentity(item: XtreamVodDetails): number | null {
    const candidate = item as XtreamVodIdentityItem;
    const value =
        item.movie_data?.stream_id ??
        candidate.xtream_id ??
        candidate.stream_id ??
        candidate.id;
    const id = typeof value === 'string' ? Number(value) : value;

    return typeof id === 'number' && Number.isSafeInteger(id) && id > 0
        ? id
        : null;
}

/**
 * What the VOD details route selects: the movie the params address, as the
 * store, the loaded catalog and the route's category describe it. Read-only
 * derivations of the route and the store, shared by the page and the
 * services it binds.
 */
@Injectable()
export class VodDetailsSelectionService {
    private readonly route = inject(ActivatedRoute);
    private readonly xtreamStore = inject(XtreamStore);

    /**
     * Reactive route params: the component is reused when navigating
     * between two VOD details (e.g. via the Similar rail), so computeds
     * must not read the one-shot snapshot.
     */
    private readonly routeParams = toSignal(this.route.params, {
        initialValue: this.route.snapshot.params,
    });

    readonly selectedVodId = computed(() =>
        Number(this.routeParams()['vodId'])
    );
    readonly playbackSessionKey = computed(() => {
        const sourceId = this.xtreamStore.currentPlaylist()?.id;
        const contentId = this.selectedVodId();
        return sourceId && Number.isFinite(contentId) && contentId > 0
            ? createPlaybackSessionKey({ kind: 'vod', sourceId, contentId })
            : '';
    });
    readonly providerOnly = computed(() => {
        this.routeParams();
        return isProviderOnlyDetailState(window.history.state);
    });
    /**
     * The store's selection is one for the whole app: another sheet opened
     * while this one waits behind the phone's mini-player
     * (3R-TEL-MINI-AUTRE-FICHE) empties it, then fills it with its own
     * title. This sheet keeps its own film meanwhile — the last one it saw
     * for its id, in the same account — so its player and its page stay.
     */
    readonly selectedItem = linkedSignal<
        {
            item: XtreamVodDetails | null;
            id: number;
            playlistId: string | undefined;
        },
        XtreamVodDetails | null
    >({
        source: () => ({
            item: this.xtreamStore.selectedItem() as unknown as XtreamVodDetails | null,
            id: this.selectedVodId(),
            playlistId: this.xtreamStore.currentPlaylist()?.id,
        }),
        computation: ({ item, id, playlistId }, previous) => {
            if (item && resolveVodIdentity(item) === id) {
                return item;
            }
            const kept = previous?.value ?? null;
            return kept &&
                previous?.source.playlistId === playlistId &&
                resolveVodIdentity(kept) === id
                ? kept
                : null;
        },
    }).asReadonly();
    private readonly scopedVodCategories = computed(() => {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        return playlistId &&
            this.xtreamStore.vodCategoriesPlaylistId() === playlistId
            ? this.xtreamStore.vodCategories()
            : [];
    });
    private readonly scopedVodStreams = computed(() => {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        return playlistId &&
            this.xtreamStore.vodStreamsPlaylistId() === playlistId
            ? this.xtreamStore.vodStreams()
            : [];
    });
    readonly selectedCategory = computed<Partial<XtreamCategory> | null>(() => {
        const categoryId = this.routeParams()['categoryId'];
        if (!categoryId) {
            return null;
        }

        return (
            this.scopedVodCategories().find(
                (category) =>
                    String(
                        (
                            category as XtreamCategory & {
                                id?: string | number;
                            }
                        ).category_id ??
                            (
                                category as XtreamCategory & {
                                    id?: string | number;
                                }
                            ).id
                    ) === String(categoryId)
            ) ?? null
        );
    });
    readonly selectedCatalogItem = computed<
        | (Partial<XtreamVodStream> & {
              id?: string | number;
              poster_url?: string;
              title?: string;
              xtream_id?: string | number;
          })
        | null
    >(() => {
        const vodId = this.selectedVodId();
        if (!Number.isFinite(vodId) || vodId <= 0) {
            return null;
        }

        return (
            this.scopedVodStreams().find(
                (item) =>
                    Number(
                        (
                            item as XtreamVodStream & {
                                id?: string | number;
                                xtream_id?: string | number;
                            }
                        ).xtream_id ??
                            (
                                item as XtreamVodStream & {
                                    id?: string | number;
                                }
                            ).stream_id ??
                            (
                                item as XtreamVodStream & {
                                    id?: string | number;
                                }
                            ).id
                    ) === vodId
            ) ?? null
        );
    });
    /**
     * The category's name. Electron stores categories under `name`, the live
     * API under `category_name` — the same duality the fallback view reads.
     */
    readonly selectedCategoryName = computed(() => {
        const category = this.selectedCategory() as {
            name?: string;
            category_name?: string;
        } | null;
        return category?.name ?? category?.category_name ?? null;
    });
    /** Movie identity for multi-source discovery; null until a title exists */
    readonly multiSourceMovie = computed(() => {
        return resolveVodMultiSourceMovie({
            playlistId: this.xtreamStore.currentPlaylist()?.id,
            // `title` is the alias the Xtream data source actually writes
            // (createPlaylist maps name -> title), so reading only `name`
            // would fall back to the raw playlist UUID in the sources list.
            playlistName:
                this.xtreamStore.currentPlaylist()?.name ??
                this.xtreamStore.currentPlaylist()?.title,
            vodId: this.selectedVodId(),
            vodInfo: this.selectedVodInfo(),
            catalogItem: this.selectedCatalogItem(),
            containerExtension:
                this.selectedItem()?.movie_data?.container_extension,
            categoryName: this.selectedCategoryName(),
        });
    });
    readonly selectedVodInfo = computed(() => {
        const item = this.selectedItem();
        return item && hasUsableXtreamVodMetadata(item)
            ? getXtreamVodInfo(item)
            : null;
    });
    /**
     * No detail on screen — still on its way, or failed: the head shows the
     * list's preview. C487 C (3R-FICHE-HORS-LIGNE-F5; Hugo, 10 Dec 2026 at
     * 20:54: « impossible de charger cette fiche. C'est quand je n'ai pas de
     * connexion »): a failure keeps what the sheet knows of the film.
     */
    private readonly withoutDetail = computed(() => !this.selectedItem());
    /**
     * The provider answered without a usable sheet and the loaded list lacks
     * the film: the fallback has nothing else to name it by.
     */
    private readonly fallbackWithoutListItem = computed(
        () =>
            !!this.selectedItem() &&
            !this.selectedVodInfo() &&
            !this.selectedCatalogItem()
    );
    /**
     * H26 4-8: the film's own row (Electron), read once — while the preview
     * shows, the backdrop and year a detail opened before kept, and the name
     * when the provider sent nothing and the list is not loaded
     * (3B-FICHE-SANS-DETAIL-NOM): the same address before and after the
     * answer, so one read for both.
     */
    private readonly rowExtras = sheetRowExtras(() => {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        const xtreamId = this.selectedVodId();
        return playlistId &&
            Number.isSafeInteger(xtreamId) &&
            xtreamId > 0 &&
            (this.withoutDetail() || this.fallbackWithoutListItem())
            ? { playlistId, xtreamId, type: 'movie' }
            : null;
    });
    /**
     * 3B-FICHE-SANS-DETAIL-NOM: the film's row as the list item the fallback
     * reads, once it has a name — never « VOD <id> » when the film has one.
     */
    private readonly rowCatalogItem = computed(() => {
        const row = this.rowExtras();
        const title = typeof row?.title === 'string' ? row.title.trim() : '';
        return row && title
            ? {
                  xtream_id: this.selectedVodId(),
                  title,
                  poster_url: row.poster_url ?? undefined,
                  rating: row.rating ?? undefined,
                  added: row.added ?? undefined,
              }
            : null;
    });
    /**
     * What the head and the fallback name the film by: the loaded list's item
     * first, else (Electron, the list not loaded yet) the film's own row,
     * read once for this address — never another film's.
     */
    private readonly catalogItemOrRow = computed(
        () => this.selectedCatalogItem() ?? this.rowCatalogItem()
    );
    /**
     * C141 a: the head the list knows, while the provider's detail is on its
     * way — never once it answered; kept once it failed (C487 C).
     * 3B-FICHE-ATTENTE-NOM: a sheet opened before the list loaded (a link,
     * the search, Home) takes its row's name and poster meanwhile, not the
     * loading screen.
     */
    readonly catalogPreview = computed(() =>
        this.withoutDetail()
            ? vodCatalogPreview(this.catalogItemOrRow(), this.rowExtras())
            : null
    );
    /** The detail's info, else the list's head while the detail is on its way. */
    readonly shownVodInfo = computed(
        () => this.selectedVodInfo() ?? this.catalogPreview()
    );
    readonly playableVodItem = computed(() => {
        const item = this.selectedItem();
        return item && resolveXtreamVodPlaybackSource(item) ? item : null;
    });
    readonly fallbackView = computed(() => {
        const item = this.selectedItem();
        if (!item || this.selectedVodInfo()) {
            return null;
        }

        return buildXtreamVodFallbackViewModel({
            vodDetails: item,
            catalogItem: this.catalogItemOrRow(),
            category: this.selectedCategory(),
            vodId: this.selectedVodId(),
        });
    });
    /** `playlist:vod`: the hero keys its one-time layout decision on it. */
    readonly contentKey = computed(
        () =>
            `xtream-vod:${this.xtreamStore.currentPlaylist()?.id ?? ''}:${this.selectedVodId()}`
    );
}
