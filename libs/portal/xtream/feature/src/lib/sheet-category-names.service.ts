import {
    computed,
    inject,
    Injectable,
    signal,
    type Signal,
} from '@angular/core';
import { categoryNamesListing } from '@iptvnator/portal/shared/util';
import {
    XTREAM_DATA_SOURCE,
    XtreamCategoryRowsAhead,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';

/** A category as the store, the base or the provider shapes it. */
export interface SheetCategoryRow {
    readonly category_id?: string | number | null;
    readonly category_name?: string | null;
    readonly xtream_id?: string | number | null;
    readonly name?: string | null;
    readonly playlist_id?: string | null;
}

export type SheetCategoryKind = 'movie' | 'series';

/**
 * The name of the category the provider calls `providerId` (a title's own
 * `category_id`): the base's `xtream_id` (Electron and the PWA store
 * `{ id, name, xtream_id }`), else the provider's `category_id` — never the
 * base's `id`, a local number another category's provider id can equal.
 * A row of another account is no answer; a name-less one says nothing.
 */
export function sheetCategoryName(
    rows: readonly SheetCategoryRow[],
    providerId: string,
    playlistId: string
): string | null {
    for (const row of rows) {
        if (row.playlist_id && row.playlist_id !== playlistId) continue;
        const id = row.xtream_id ?? row.category_id;
        if (id === null || id === undefined || String(id) !== providerId) {
            continue;
        }
        const name = String(row.name ?? row.category_name ?? '').trim();
        return name || null;
    }
    return null;
}

/**
 * A film's own `category_id` in the provider's whole answer for it
 * (`movie_data.category_id`, what the sheet's category line reads), else null.
 */
export function sheetMovieCategoryId(details: unknown): string | number | null {
    if (!details || typeof details !== 'object') return null;
    const movieData = (details as { readonly movie_data?: unknown }).movie_data;
    if (!movieData || typeof movieData !== 'object') return null;
    const id = (movieData as { readonly category_id?: unknown }).category_id;
    return typeof id === 'string' || typeof id === 'number' ? id : null;
}

/** The base's categories of one account and kind, and what they were read from. */
interface StoredCategories {
    readonly listing: string;
    readonly rows: readonly SheetCategoryRow[];
}

/**
 * The name of a title's own category, for the sheet's line (« Films › … »,
 * 3R-FICHE-NOM-CATEGORIE) and its language chip (3R-FICHE-PUCE-LANGUE-CATEGORIE,
 * Hugo, 7 Dec 2026, 03:14): the lists already in memory first; a category they
 * lack (Electron leaves hidden ones out of them) from one read of the local
 * base per account and kind, under Electron only (the web's lists keep every
 * category) — never a request to the provider.
 *
 * As `AccountCategoryNamesService`: read again when the account's lists
 * change (`categoryNamesListing`), its last names kept meanwhile, an older
 * answer never replacing a newer one. A failed read changes nothing — no
 * name the first time, the last names kept on a refresh — but, unlike
 * there (asked again only once the lists change), is asked again on the
 * next demand.
 */
@Injectable({ providedIn: 'root' })
export class SheetCategoryNamesService {
    private readonly store = inject(XtreamStore);
    private readonly dataSource = inject(XTREAM_DATA_SOURCE, {
        optional: true,
    });
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly ahead = inject(XtreamCategoryRowsAhead);
    private readonly stored = signal<ReadonlyMap<string, StoredCategories>>(
        new Map()
    );
    /**
     * The listing last asked per account and kind: an answer for another
     * listing is dropped; a failed read of the listing still asked clears
     * it, so the next demand asks again.
     */
    private readonly asked = new Map<string, string>();

    /**
     * The name of the category the provider calls `categoryId`, or null —
     * nothing read without an id or an open account. Meant for a `computed`:
     * a read it starts names the category once it answers.
     */
    name(
        kind: SheetCategoryKind,
        categoryId: string | number | null | undefined
    ): string | null {
        const providerId = String(categoryId ?? '').trim();
        if (!providerId) return null;
        const account = this.store.currentPlaylist();
        const playlistId = account?.id ?? '';
        if (!account || !playlistId) return null;
        const found = sheetCategoryName(
            this.loadedRows(kind, playlistId),
            providerId,
            playlistId
        );
        if (found) return found;
        const key = `${playlistId}:${kind}`;
        const listing = categoryNamesListing(account);
        const known = this.stored().get(key);
        if (known?.listing !== listing && this.asked.get(key) !== listing) {
            this.readBase(playlistId, kind, key, listing);
        }
        // Before this read answers, the one its card's hover made
        // (3R-FICHE-ACCUEIL-LIGNE-CATEGORIE-SAUTE-F5): the line is there in
        // the sheet's first frame, not one frame after it.
        const rows =
            known?.rows ??
            this.ahead.peek(playlistId, kind === 'movie' ? 'vod' : 'series');
        return rows ? sheetCategoryName(rows, providerId, playlistId) : null;
    }

    /**
     * The category lists the account's screens already loaded: the film list
     * only when it is the open account's; the series list as the store holds
     * it (no account id there — emptied whenever another account opens:
     * `XtreamStore.resetStore` → `resetContent`).
     */
    private loadedRows(
        kind: SheetCategoryKind,
        playlistId: string
    ): readonly SheetCategoryRow[] {
        if (kind === 'series') return this.store.serialCategories();
        return this.store.vodCategoriesPlaylistId() === playlistId
            ? this.store.vodCategories()
            : [];
    }

    /**
     * Electron only: on the web the lists hold every category already, and
     * `getAllCategories` would ask the provider (never from a sheet).
     */
    private readBase(
        playlistId: string,
        kind: SheetCategoryKind,
        key: string,
        listing: string
    ): void {
        const dataSource = this.dataSource;
        if (!dataSource || !this.runtime.supportsXtreamSqliteDataSource) {
            return;
        }
        this.asked.set(key, listing);
        const type = kind === 'movie' ? 'movies' : 'series';
        // Started outside the asking `computed`: nothing the data source
        // reads is tracked by it, nothing it writes is refused there. The
        // sheet never hears of a failure: asked again on the next demand.
        void Promise.resolve()
            .then(() => dataSource.getAllCategories(playlistId, type))
            .then(
                (rows) => {
                    if (this.asked.get(key) !== listing) return;
                    const next = new Map(this.stored());
                    next.set(key, { listing, rows });
                    this.stored.set(next);
                },
                () => {
                    if (this.asked.get(key) === listing) this.asked.delete(key);
                }
            );
    }
}

/**
 * The name of a title's own category, as a signal: `kind` the sheet's
 * sort, `categoryId` the provider's `category_id` of the title on screen;
 * null when no list knows it (the sheet then keeps the address's name).
 * Called in an injection context (a field initializer).
 */
export function injectSheetCategoryName(
    kind: () => SheetCategoryKind,
    categoryId: () => string | number | null | undefined
): Signal<string | null> {
    const names = inject(SheetCategoryNamesService);
    return computed(() => names.name(kind(), categoryId()));
}
