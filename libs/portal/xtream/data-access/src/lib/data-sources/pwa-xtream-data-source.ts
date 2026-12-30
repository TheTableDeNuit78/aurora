import { HttpClient } from '@angular/common/http';
import {
    DestroyRef,
    inject,
    Injectable,
    InjectionToken,
    Injector,
} from '@angular/core';
import {
    type AccountTakeoverChoice,
    type AccountTakeoverPreview,
    type VodSourceCandidateRow,
    AURORA_CATALOG_PATH,
    type AuroraCatalogType,
    type AuroraRecentLists,
    type CatalogTitleMatch,
    ContentMetadataPatch,
    phoneApp,
    Playlist,
    PlaybackPositionData,
    XtreamPendingRestoreState,
    XtreamCategory,
    XtreamDetailAnswerWrite,
    XtreamLiveStream,
    XtreamSerieItem,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    CategoryType,
    StreamType,
    XtreamApiService,
    XtreamCredentials,
} from '../services/xtream-api.service';
import {
    PlaylistsService,
    SettingsStore,
    USER_DATA_STORAGE,
    XTREAM_OPEN_CATALOGS,
    XTREAM_USER_DATA_KEYS,
    writeXtreamUserDataMap,
} from '@iptvnator/services';
import {
    isSourceBackendRequest,
    sourceConnection,
} from '@iptvnator/services/source-sync/connection';
import { firstValueFrom } from 'rxjs';
import {
    DbCategoryType,
    type FilmSourcesRequest,
    XTREAM_CONTENT_TYPES,
    IXtreamDataSource,
    XtreamCollectionRef,
    XtreamOperationOptions,
    XtreamCategoryFromDb,
    XtreamContentItem,
    XtreamNewTitlesHeld,
    XtreamPcCategoryLists,
    XtreamPlayedContent,
    XtreamPlaylistData,
} from './xtream-data-source.interface';

import type { PreparedLists } from './provider-catalog-now';
import type { NightUpdate } from './provider-night';
import {
    CollectionKey,
    type CollectionIdentity,
    collectionRefIdentity,
    collectionKey,
    typedCollectionRef,
    itemCollectionKey,
    findCollectionItems,
    normalizeCollectionIdentity,
} from './pwa-collection-identity';
import { PwaCollectionStorage } from './pwa-collection-storage';
import { PwaCollectionCatalog } from './pwa-collection-catalog';
import {
    leftOutCacheKey,
    type XtreamCachedContentItem,
} from './pwa-cached-content';
import type {
    PwaCatalogAnswer,
    PwaCatalogStore,
    PwaCatalogLists,
} from './pwa-catalog-cache';
import type { FollowedPcCatalog } from './pwa-catalog-follow';
import type { KeptTitleAccount } from './pwa-kept-title-match';
import type { HeardTitles, NoteHeard } from './provider-listening';

/**
 * 3R-TEL-CATALOGUE: where the phone keeps the catalogs the PC sent. `null`
 * (the default): this device's IndexedDB; a test gives its own.
 */
export const PWA_CATALOG_STORE = new InjectionToken<PwaCatalogStore | null>(
    'PWA_CATALOG_STORE',
    { providedIn: 'root', factory: () => null }
);

/**
 * 3R-TEL-CATALOGUE: resolves when the open lists may reload with a catalog
 * that changed on the PC — the app gives « once nothing plays », as the day's
 * update does; open at once by default.
 */
export const PWA_CATALOG_RELOAD_GATE = new InjectionToken<() => Promise<void>>(
    'PWA_CATALOG_RELOAD_GATE',
    {
        providedIn: 'root',
        factory: () => () => Promise.resolve(),
    }
);

/** The IndexedDB module, loaded with the first catalog, and its store. */
export interface PwaCatalogKit {
    readonly catalogCache: typeof import('./pwa-catalog-cache');
    readonly store: PwaCatalogStore;
}

/**
 * Storage keys for PWA persistence
 */
const STORAGE_KEYS = {
    PLAYLISTS: 'xtream-playlists',
    PLAYBACK_POSITIONS: XTREAM_USER_DATA_KEYS.playbackPositions,
};

type StoredXtreamPlaylistData = Omit<XtreamPlaylistData, 'password'> & {
    readonly password?: string;
};

/**
 * PWA implementation of the Xtream data source.
 * The lists come from the PC's server when this page has one, else from the
 * provider; the phone app, which has no PC, keeps the provider's (3.39).
 * Favorites, recently viewed and positions are stored in USER_DATA_STORAGE.
 */
@Injectable({ providedIn: 'root' })
export class PwaXtreamDataSource implements IXtreamDataSource {
    /** @internal Also the provider's kept lists' (`provider-catalog-kept`). */
    readonly apiService = inject(XtreamApiService);
    /** Also lent to the PC catalog's lists (`PcCatalogOwner`). */
    readonly injector = inject(Injector);
    private readonly logger = createLogger('PwaXtreamDataSource');
    private readonly userDataStorage = inject(USER_DATA_STORAGE);
    private readonly collectionCatalog = new PwaCollectionCatalog();
    /** @internal Also the search's: his films first (`pwa-one-per-film`). */
    readonly collectionStorage = new PwaCollectionStorage(
        (playlistId, ids, catalogOnly, snapshots) =>
            this.getCollectionItemsById(
                playlistId,
                ids,
                catalogOnly,
                snapshots
            ),
        this.userDataStorage
    );

    // In-memory cache for the current session
    /** @internal Also read by the PC's category lists (`pwa-pc-category-lists`). */
    categoryCache = new Map<string, XtreamCategory[]>();
    /** @internal Also the provider's kept lists'. */
    contentCache = new Map<string, XtreamCachedContentItem[]>();
    private playlistPasswords = new Map<string, string>();

    // 3R-TEL-CATALOGUE: the PC's catalogs, kept on this device.
    private readonly catalogStore = inject(PWA_CATALOG_STORE);
    /** @internal Also the provider's kept lists'. */
    readonly catalogReloadGate = inject(PWA_CATALOG_RELOAD_GATE);
    /** @internal Also the catalogs followed (`pwa-catalog-follow`). */
    readonly openCatalogs = inject(XTREAM_OPEN_CATALOGS);
    /** `<playlist>-<type>`: this session's first read, shared by its lists. */
    private readonly catalogOpens = new Map<string, Promise<boolean>>();
    /** `<playlist>-<type>`: the one `GET` of a type in flight. */
    private readonly catalogRequests = new Map<
        string,
        Promise<PwaCatalogAnswer>
    >();
    private catalogKit?: Promise<PwaCatalogKit>;
    /** `<playlist>-<type>`: the PC's catalogs asked again (`pwa-catalog-follow`). */
    private readonly catalogsFollowed = new Map<string, FollowedPcCatalog>();
    private readonly destroyRef = inject(DestroyRef);

    // =========================================================================
    // Playlist Operations (user data storage)
    // =========================================================================

    async getPlaylist(playlistId: string): Promise<XtreamPlaylistData | null> {
        const currentPlaylist =
            await this.getPlaylistFromCurrentMetadata(playlistId);
        if (currentPlaylist) {
            return currentPlaylist;
        }

        const playlists = this.getPlaylistsFromStorage();
        const playlist = playlists.find((p) => p.id === playlistId);
        return playlist?.password ? playlist : null;
    }

    async createPlaylist(playlist: XtreamPlaylistData): Promise<void> {
        this.rememberPlaylistPassword(playlist);
        const playlists = this.getPlaylistsFromStorage();
        playlists.push(playlist);
        this.savePlaylistsToStorage(playlists);
    }

    async updatePlaylist(
        playlistId: string,
        updates: Partial<XtreamPlaylistData>
    ): Promise<void> {
        if (updates.password) {
            this.playlistPasswords.set(playlistId, updates.password);
        }

        const playlists = this.getPlaylistsFromStorage();
        const index = playlists.findIndex((p) => p.id === playlistId);
        if (index !== -1) {
            playlists[index] = { ...playlists[index], ...updates };
            this.savePlaylistsToStorage(playlists);
        }
    }

    async rememberServerTimezone(
        playlistId: string,
        credentials: XtreamCredentials,
        serverTimezone: string
    ): Promise<void> {
        try {
            // `transformPlaylistMeta` runs the read and the write inside
            // one IndexedDB readwrite cursor transaction, so the
            // connection check below cannot be overtaken by an edit.
            const playlistsService = this.injector.get(PlaylistsService);
            const written = await firstValueFrom(
                playlistsService.transformPlaylistMeta(playlistId, (row) =>
                    row.serverUrl !== credentials.serverUrl ||
                    row.username !== credentials.username ||
                    row.password !== credentials.password ||
                    row.serverTimezone === serverTimezone
                        ? null
                        : { ...row, serverTimezone }
                )
            );
            if (written) {
                await this.updatePlaylist(playlistId, { serverTimezone });
            }
        } catch (error) {
            this.logger.error('Failed to persist the portal timezone', error);
        }
    }

    async deletePlaylist(playlistId: string): Promise<void> {
        const playlists = this.getPlaylistsFromStorage();
        const filtered = playlists.filter((p) => p.id !== playlistId);
        this.savePlaylistsToStorage(filtered);

        // Also clear favorites and recent items for this playlist
        const gone = { accountLeaves: true };
        this.collectionStorage.clearCollectionItemsForPlaylist(playlistId);
        this.collectionStorage.clearFavoritesForPlaylist(playlistId, gone);
        this.collectionStorage.clearRecentItemsForPlaylist(playlistId, gone);
        this.clearPlaybackPositionsForPlaylist(playlistId);

        // Clear cache
        this.clearCacheForPlaylist(playlistId);
        // And its lists kept on this device: the PC's, the provider's.
        await this.forgetAuroraCatalogs(playlistId);
    }

    private getPlaylistsFromStorage(): XtreamPlaylistData[] {
        try {
            const data = this.userDataStorage.getItem(STORAGE_KEYS.PLAYLISTS);
            const playlists = data
                ? (JSON.parse(data) as StoredXtreamPlaylistData[])
                : [];

            return playlists.map((playlist) =>
                this.fromStoredPlaylist(playlist)
            );
        } catch {
            return [];
        }
    }

    private savePlaylistsToStorage(playlists: XtreamPlaylistData[]): void {
        const persistedPlaylists = playlists.map((playlist) =>
            this.toStoredPlaylist(playlist)
        );
        this.userDataStorage.setItem(
            STORAGE_KEYS.PLAYLISTS,
            JSON.stringify(persistedPlaylists)
        );
    }

    private async getPlaylistFromCurrentMetadata(
        playlistId: string
    ): Promise<XtreamPlaylistData | null> {
        try {
            const playlistsService = this.injector.get(PlaylistsService);
            const playlist = await firstValueFrom(
                playlistsService.getPlaylistById(playlistId)
            );
            const xtreamPlaylist = this.toXtreamPlaylistData(playlist);

            if (xtreamPlaylist) {
                this.upsertPlaylistInStorage(xtreamPlaylist);
            }

            return xtreamPlaylist;
        } catch {
            return null;
        }
    }

    private toXtreamPlaylistData(
        playlist: Playlist | null | undefined
    ): XtreamPlaylistData | null {
        if (
            !playlist?._id ||
            !playlist.serverUrl ||
            !playlist.username ||
            !playlist.password
        ) {
            return null;
        }

        return {
            id: playlist._id,
            name: playlist.title,
            title: playlist.title,
            updateDate: playlist.updateDate,
            serverUrl: playlist.serverUrl,
            username: playlist.username,
            password: playlist.password,
            type: 'xtream',
            userAgent: playlist.userAgent,
            referrer: playlist.referrer,
            origin: playlist.origin,
            serverTimezone: playlist.serverTimezone,
        };
    }

    private upsertPlaylistInStorage(playlist: XtreamPlaylistData): void {
        this.rememberPlaylistPassword(playlist);

        const playlists = this.getPlaylistsFromStorage();
        const index = playlists.findIndex((item) => item.id === playlist.id);

        if (index === -1) {
            this.savePlaylistsToStorage([...playlists, playlist]);
            return;
        }

        playlists[index] = playlist;
        this.savePlaylistsToStorage(playlists);
    }

    private toStoredPlaylist(
        playlist: XtreamPlaylistData
    ): StoredXtreamPlaylistData {
        return {
            id: playlist.id,
            name: playlist.name,
            title: playlist.title,
            updateDate: playlist.updateDate,
            serverUrl: playlist.serverUrl,
            username: playlist.username,
            type: playlist.type,
            userAgent: playlist.userAgent,
            referrer: playlist.referrer,
            origin: playlist.origin,
            serverTimezone: playlist.serverTimezone,
        };
    }

    private fromStoredPlaylist(
        playlist: StoredXtreamPlaylistData
    ): XtreamPlaylistData {
        const legacyPassword =
            typeof playlist.password === 'string' ? playlist.password : '';
        if (legacyPassword) {
            this.playlistPasswords.set(playlist.id, legacyPassword);
        }

        return {
            id: playlist.id,
            name: playlist.name,
            title: playlist.title,
            updateDate: playlist.updateDate,
            serverUrl: playlist.serverUrl,
            username: playlist.username,
            password: this.playlistPasswords.get(playlist.id) ?? legacyPassword,
            type: playlist.type,
            userAgent: playlist.userAgent,
            referrer: playlist.referrer,
            origin: playlist.origin,
            serverTimezone: playlist.serverTimezone,
        };
    }

    private rememberPlaylistPassword(playlist: XtreamPlaylistData): void {
        if (playlist.password) {
            this.playlistPasswords.set(playlist.id, playlist.password);
        }
    }

    // =========================================================================
    // Category Operations (API + in-memory cache)
    // =========================================================================

    /**
     * 3R-DIRECT-VIDE-PORTAIL-INDISPO-F5: the lists on hand without the
     * provider — this session's, else the PC's catalog (kept on this device,
     * or asked of the PC), else, in the phone app, the provider's own kept
     * there (3.39) — which the store shows while the portal does not answer.
     * The key is the one `getCategories` writes: Films' were looked for
     * under `movies`, kept under `vod`, and never found.
     */
    async hasCategories(
        playlistId: string,
        type: DbCategoryType
    ): Promise<boolean> {
        const categoryType: CategoryType = type === 'movies' ? 'vod' : type;
        const cacheKey = `${playlistId}-${categoryType}-categories`;
        if (!this.categoryCache.has(cacheKey)) {
            await this.openListsOnHand(
                playlistId,
                type === 'movies' ? 'movie' : type
            );
        }
        return this.categoryCache.has(cacheKey);
    }

    async getCategories(
        playlistId: string,
        credentials: XtreamCredentials,
        type: CategoryType,
        options?: XtreamOperationOptions
    ): Promise<XtreamCategory[]> {
        options?.signal?.throwIfAborted();
        const cacheKey = `${playlistId}-${type}-categories`;

        // Check in-memory cache first
        const cachedCategories = this.categoryCache.get(cacheKey);
        if (cachedCategories) {
            return this.categoriesUnderBox(playlistId, type, cachedCategories);
        }

        // Then the catalog the PC sent (kept on this device, or asked for),
        // or, in the phone app, the provider's kept there. A plain web page
        // has neither: nothing waits, the same path as before.
        const phase = distinctPhases(options?.onPhaseChange);
        const catalogType = type === 'vod' ? 'movie' : type;
        const catalogUrl = this.auroraCatalogUrl(playlistId, catalogType);
        if (
            catalogUrl
                ? await this.openAuroraCatalog(
                      playlistId,
                      catalogType,
                      catalogUrl,
                      phase,
                      'loading-categories'
                  )
                : phoneApp() &&
                  (await this.openKeptLists(playlistId, catalogType, phase))
        ) {
            options?.signal?.throwIfAborted();
            const onHand = this.categoryCache.get(cacheKey);
            if (onHand) {
                return catalogUrl
                    ? onHand
                    : this.categoriesUnderBox(playlistId, type, onHand);
            }
        }

        // Fetch from API
        phase?.('loading-categories');
        options?.signal?.throwIfAborted();
        const categories = await this.apiService.getCategories(
            credentials,
            type,
            ...(options?.signal ? ([{ signal: options.signal }] as const) : [])
        );
        options?.signal?.throwIfAborted();

        // Cache in memory
        this.categoryCache.set(cacheKey, categories);

        return this.categoriesUnderBox(playlistId, type, categories);
    }

    /**
     * 3.38: the provider's own lists as this device's « Show French content
     * only » says, for every screen (`provider-catalog-language`, loaded with
     * the first one); the caches keep them whole. Should its code not load,
     * the lists as they came: Films, Séries and Direct filter them again.
     */
    private categoriesUnderBox(
        playlistId: string,
        type: CategoryType,
        categories: XtreamCategory[]
    ): Promise<XtreamCategory[]> {
        return import('./provider-catalog-language').then(
            (language) =>
                language.providerCategoriesUnderBox(
                    this,
                    playlistId,
                    type,
                    categories
                ),
            () => categories
        );
    }

    /** As `categoriesUnderBox`, the titles of a type. */
    private contentUnderBox<T extends XtreamCachedContentItem>(
        playlistId: string,
        type: string,
        rows: T[],
        hiddenToo?: boolean
    ): Promise<T[]> {
        const categoryType = type === 'movie' ? 'vod' : type;
        return import('./provider-catalog-language').then(
            (language) =>
                language.providerRowsUnderBox(
                    this,
                    playlistId,
                    type,
                    rows,
                    this.categoryCache.get(
                        `${playlistId}-${categoryType}-categories`
                    ) ?? [],
                    hiddenToo
                ),
            () => rows
        );
    }

    /**
     * The raw category list in the SQLite wire shape. Every row reports
     * `hidden: false`: what the phone hides is in `pcCategoryLists`. Reads the session cache and
     * falls back to the API with the stored credentials on a cold session.
     */
    async getAllCategories(
        playlistId: string,
        type: DbCategoryType
    ): Promise<XtreamCategoryFromDb[]> {
        const categoryType: CategoryType = type === 'movies' ? 'vod' : type;
        const cacheKey = `${playlistId}-${categoryType}-categories`;
        let categories = this.categoryCache.get(cacheKey);
        const catalogType = type === 'movies' ? 'movie' : type;
        const catalogUrl = categories
            ? null
            : this.auroraCatalogUrl(playlistId, catalogType);
        if (
            catalogUrl &&
            (await this.openAuroraCatalog(playlistId, catalogType, catalogUrl))
        ) {
            categories = this.categoryCache.get(cacheKey);
        }
        if (!categories) {
            const playlist = await this.getPlaylist(playlistId);
            if (!playlist) {
                return [];
            }
            categories = await this.apiService.getCategories(
                {
                    serverUrl: playlist.serverUrl,
                    username: playlist.username,
                    password: playlist.password,
                    userAgent: playlist.userAgent?.trim() || undefined,
                },
                categoryType
            );
            this.categoryCache.set(cacheKey, categories);
        }
        const rows: XtreamCategoryFromDb[] = [];
        for (const category of categories) {
            const xtreamId = Number(category.category_id);
            if (!Number.isFinite(xtreamId)) {
                continue;
            }
            rows.push({
                id: xtreamId,
                name: category.category_name,
                playlist_id: playlistId,
                type,
                xtream_id: xtreamId,
                hidden: false,
            });
        }
        return rows;
    }

    /**
     * 3R-TEL-CATEGORIES-GERER-F5: the PC's own lists, for the phone's
     * « Gérer les catégories ». Their code loads with the dialog, never at
     * startup (the startup bytes' ratchet: +1,175 bytes when it was here).
     */
    pcCategoryLists(): Promise<XtreamPcCategoryLists> {
        return import('./pwa-pc-category-lists').then((lists) =>
            lists.pcCategoryLists(this)
        );
    }

    /**
     * 3R-DIRECT-VIDE-PORTAIL-INDISPO-F5: this session's lists, the same
     * `getCategories` gives — never the provider. Always empty before: under
     * « Le catalogue enregistré est affiché », Direct read 0 channels (Hugo's
     * phone, 9 Dec 2026 at 19:13, the provider down).
     */
    async getCachedCategories(
        playlistId: string,
        type: CategoryType
    ): Promise<XtreamCategory[]> {
        return this.categoriesUnderBox(
            playlistId,
            type,
            this.categoryCache.get(`${playlistId}-${type}-categories`) ?? []
        );
    }

    // =========================================================================
    // Content/Stream Operations (API + in-memory cache)
    // =========================================================================

    /** As `hasCategories`: this session's lists, else those on hand. */
    async hasContent(
        playlistId: string,
        type: 'live' | 'movie' | 'series'
    ): Promise<boolean> {
        const cacheKey = `${playlistId}-${type}-content`;
        if (!this.contentCache.has(cacheKey)) {
            await this.openListsOnHand(playlistId, type);
        }
        return this.contentCache.has(cacheKey);
    }

    async getContent(
        playlistId: string,
        credentials: XtreamCredentials,
        type: StreamType,
        onProgress?: (count: number) => void,
        onTotal?: (total: number) => void,
        options?: XtreamOperationOptions
    ): Promise<
        | XtreamLiveStream[]
        | XtreamVodStream[]
        | XtreamSerieItem[]
        | XtreamContentItem[]
    > {
        const cacheKey = `${playlistId}-${type}-content`;
        const everyLanguage = (rows: XtreamCachedContentItem[]) =>
            rows.concat(
                this.contentCache.get(leftOutCacheKey(playlistId, type)) ?? []
            ) as XtreamContentItem[];

        // Check in-memory cache first
        const cachedContent = this.contentCache.get(cacheKey);
        if (cachedContent) {
            if (options?.everyLanguage) return everyLanguage(cachedContent);
            return (await this.contentUnderBox(
                playlistId,
                type,
                cachedContent
            )) as XtreamLiveStream[] | XtreamVodStream[] | XtreamSerieItem[];
        }

        const remotePhase =
            type === 'live'
                ? 'loading-live'
                : type === 'movie'
                  ? 'loading-movies'
                  : 'loading-series';
        const phase = distinctPhases(options?.onPhaseChange);

        // Then the lists on hand, as in `getCategories`.
        const catalogUrl = this.auroraCatalogUrl(playlistId, type);
        if (
            catalogUrl
                ? await this.openAuroraCatalog(
                      playlistId,
                      type,
                      catalogUrl,
                      phase,
                      remotePhase
                  )
                : phoneApp() &&
                  (await this.openKeptLists(playlistId, type, phase))
        ) {
            options?.signal?.throwIfAborted();
            const onHand = this.contentCache.get(cacheKey);
            if (onHand) {
                onTotal?.(onHand.length);
                onProgress?.(onHand.length);
                if (options?.everyLanguage) return everyLanguage(onHand);
                return (
                    catalogUrl
                        ? onHand
                        : await this.contentUnderBox(playlistId, type, onHand)
                ) as XtreamLiveStream[] | XtreamVodStream[] | XtreamSerieItem[];
            }
        }

        // Fetch from API
        phase?.(remotePhase);
        options?.signal?.throwIfAborted();
        const streams = await this.apiService.getStreams(
            credentials,
            type,
            ...(options?.signal ? ([{ signal: options.signal }] as const) : [])
        );
        const content = await this.normalizeContentItems(streams, type);
        options?.signal?.throwIfAborted();

        // Report total and progress (PWA doesn't have incremental save, so report all at once)
        if (onTotal) {
            onTotal(content.length);
        }
        if (onProgress) {
            onProgress(content.length);
        }

        // Cache in memory
        this.contentCache.set(cacheKey, content);
        // On the phone for the next page: the lists do not wait for the disk.
        if (!catalogUrl && phoneApp()) {
            void this.withKeptLists((kept, store) =>
                kept.keepProviderLists(
                    this,
                    store,
                    playlistId,
                    credentials,
                    type,
                    streams
                )
            );
        }

        if (options?.everyLanguage) return content;
        return this.contentUnderBox(playlistId, type, content);
    }

    /** As `getCachedCategories`: this session's lists, as `getContent`. */
    async getCachedContent(
        playlistId: string,
        type: StreamType
    ): Promise<XtreamContentItem[]> {
        return (await this.contentUnderBox(
            playlistId,
            type,
            this.contentCache.get(`${playlistId}-${type}-content`) ?? []
        )) as XtreamContentItem[];
    }

    private async normalizeContentItems(
        streams:
            | XtreamLiveStream[]
            | XtreamVodStream[]
            | XtreamSerieItem[]
            | XtreamContentItem[],
        type: 'live' | 'movie' | 'series'
    ): Promise<XtreamContentItem[]> {
        const { normalizePwaCatalogContent } =
            await import('./pwa-content-metadata');
        return normalizePwaCatalogContent(streams, type);
    }

    // =========================================================================
    // Search Operations (in-memory, by the PC's rule)
    // =========================================================================

    async searchContent(
        playlistId: string,
        searchTerm: string,
        types: string[],
        excludeHidden?: boolean,
        nearly?: boolean
    ): Promise<XtreamContentItem[]> {
        const { rankTwoLetters, searchTitles } =
            await import('./pwa-title-search');
        let found: XtreamCachedContentItem[] = [];
        // One list, then the next: the screen is drawn in between.
        for (const type of types) {
            const held = await searchTitles(
                this.contentCache.get(`${playlistId}-${type}-content`) ?? [],
                searchTerm
            );
            // The list is kept whole: the box applies to what it holds (3.38).
            found = found.concat(
                await this.contentUnderBox(
                    playlistId,
                    type,
                    held,
                    !excludeHidden
                )
            );
        }
        found = await this.onePerFilm(
            playlistId,
            rankTwoLetters(found, searchTerm),
            excludeHidden
        );
        if (found.length > 0 || !nearly) {
            return found as XtreamContentItem[];
        }
        // Idea 115, its rule loaded by the first search that finds nothing.
        const { findNearTitles } = await import('./pwa-near-titles');
        const near = await findNearTitles<XtreamCachedContentItem>(
            types.map((type) => ({
                rows:
                    this.contentCache.get(`${playlistId}-${type}-content`) ??
                    [],
                listed: (rows) =>
                    this.contentUnderBox(
                        playlistId,
                        type,
                        rows,
                        !excludeHidden
                    ),
            })),
            searchTerm
        );
        return (await this.onePerFilm(
            playlistId,
            near,
            excludeHidden
        )) as XtreamContentItem[];
    }

    /**
     * 4.45: in the phone app, whose sheets offer « Autres sources », a film
     * listed twice is one result. Every copy, should the rule fail.
     */
    private async onePerFilm(
        playlistId: string,
        rows: XtreamCachedContentItem[],
        excludeHidden = false
    ): Promise<XtreamCachedContentItem[]> {
        if (!phoneApp()) return rows;
        try {
            const { onePhoneRowPerFilm } = await import('./pwa-one-per-film');
            return await onePhoneRowPerFilm(
                this,
                playlistId,
                rows,
                excludeHidden
            );
        } catch (error) {
            this.logger.warn('The copies found stay apart', { error });
            return rows;
        }
    }

    /** Folds the titles of the lists read so far, page idle (`pwa-title-search`). */
    prepareSearch(playlistId: string): void {
        void import('./pwa-title-search').then(
            ({ prepareTitles }) =>
                XTREAM_CONTENT_TYPES.forEach((type) =>
                    prepareTitles(
                        this.contentCache.get(`${playlistId}-${type}-content`)
                    )
                ),
            // The search asks for the module again, and tells its failure.
            () => undefined
        );
    }

    // =========================================================================
    // Favorites Operations (user data storage)
    // =========================================================================

    async getFavorites(
        playlistId: string,
        hydrate = true
    ): Promise<XtreamContentItem[]> {
        await this.userDataRead();
        if (hydrate)
            await this.getCollectionItemsWithHydration(
                playlistId,
                this.collectionStorage.getFavoritesFromStorage()[playlistId] ||
                    []
            );
        return this.collectionStorage.getLocalFavorites(playlistId);
    }

    async addFavorite(
        contentId: XtreamCollectionRef,
        playlistId: string,
        backdropUrl?: string
    ): Promise<void> {
        const normalizedContentId = await this.resolveCollectionKey(
            playlistId,
            contentId
        );
        if (normalizedContentId == null) {
            return;
        }

        const expected = collectionRefIdentity(contentId);
        const { savePwaFavorite } = await import('./pwa-favorite-write');
        await savePwaFavorite(
            this.collectionStorage,
            playlistId,
            normalizedContentId,
            expected,
            (catalogOnly, identity) =>
                this.getCollectionItemsById(
                    playlistId,
                    [normalizedContentId],
                    catalogOnly,
                    undefined,
                    identity ? { [normalizedContentId]: identity } : undefined
                ).get(normalizedContentId),
            () =>
                this.getCollectionItemsWithHydration(playlistId, [
                    normalizedContentId,
                ]),
            (patch) =>
                this.enrichCatalogMetadata(
                    normalizedContentId,
                    playlistId,
                    patch
                ),
            (ids) =>
                this.getMatchingCollectionKeys(
                    playlistId,
                    ids,
                    normalizedContentId
                ),
            backdropUrl,
            typeof contentId === 'number' ? undefined : contentId.identity
        );
    }

    async removeFavorite(
        contentId: XtreamCollectionRef,
        playlistId: string
    ): Promise<void> {
        const normalizedContentId = await this.resolveCollectionKey(
            playlistId,
            contentId
        );
        if (normalizedContentId == null) {
            return;
        }

        const expected = collectionRefIdentity(contentId);
        const { removePwaFavorite } = await import('./pwa-favorite-write');
        removePwaFavorite(
            this.collectionStorage,
            playlistId,
            normalizedContentId,
            expected,
            (ids) =>
                this.getMatchingCollectionKeys(
                    playlistId,
                    ids,
                    normalizedContentId
                )
        );
    }

    async isFavorite(
        contentId: XtreamCollectionRef,
        playlistId: string
    ): Promise<boolean> {
        await this.userDataRead();
        const normalizedContentId = await this.resolveCollectionKey(
            playlistId,
            contentId
        );
        if (normalizedContentId == null) {
            return false;
        }

        const allFavorites = this.collectionStorage.getFavoritesFromStorage();
        const ids = allFavorites[playlistId] || [];
        const matchingKeys = this.getMatchingCollectionKeys(
            playlistId,
            ids,
            normalizedContentId
        );
        return (
            ids.some((id) => matchingKeys.has(id)) &&
            !this.collectionStorage.hasFavoriteIdentityConflict(
                playlistId,
                normalizedContentId
            ) &&
            !this.collectionStorage.hasFavoriteIdentityConflict(
                playlistId,
                normalizedContentId,
                collectionRefIdentity(contentId)
            )
        );
    }

    // =========================================================================
    // Playback Position Operations (user data storage)
    // =========================================================================

    async savePlaybackPosition(
        playlistId: string,
        data: PlaybackPositionData
    ): Promise<void> {
        return (await this.playbackPositions()).savePlaybackPosition(
            playlistId,
            data
        );
    }

    async getPlaybackPosition(
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ): Promise<PlaybackPositionData | null> {
        await this.userDataRead();
        return (await this.playbackPositions()).getPlaybackPosition(
            playlistId,
            contentXtreamId,
            contentType
        );
    }

    async getSeriesPlaybackPositions(
        playlistId: string,
        seriesXtreamId: number
    ): Promise<PlaybackPositionData[]> {
        await this.userDataRead();
        return (await this.playbackPositions()).getSeriesPlaybackPositions(
            playlistId,
            seriesXtreamId
        );
    }

    async getRecentPlaybackPositions(
        playlistId: string,
        limit?: number
    ): Promise<PlaybackPositionData[]> {
        await this.userDataRead();
        return (await this.playbackPositions()).getRecentPlaybackPositions(
            playlistId,
            limit
        );
    }

    async getAllPlaybackPositions(
        playlistId: string
    ): Promise<PlaybackPositionData[]> {
        await this.userDataRead();
        return (await this.playbackPositions()).getAllPlaybackPositions(
            playlistId
        );
    }

    async clearPlaybackPosition(
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ): Promise<void> {
        return (await this.playbackPositions()).clearPlaybackPosition(
            playlistId,
            contentXtreamId,
            contentType
        );
    }

    async savePlaybackPositionsBatch(
        playlistId: string,
        items: PlaybackPositionData[]
    ): Promise<void> {
        return (await this.playbackPositions()).savePlaybackPositionsBatch(
            playlistId,
            items
        );
    }

    async clearPlaybackPositionsBatch(
        playlistId: string,
        items: { contentXtreamId: number; contentType: 'vod' | 'episode' }[]
    ): Promise<void> {
        return (await this.playbackPositions()).clearPlaybackPositionsBatch(
            playlistId,
            items
        );
    }

    /**
     * 4.25: no sheet is kept on this device, but a series' fresh one says the
     * numbers its episodes have now, and where he stopped follows them.
     */
    keepDetailAnswer(entry: XtreamDetailAnswerWrite): void {
        const { kind, playlistId, itemId, answer } = entry;
        if (kind !== 'series' || answer === undefined) return;
        this.renumberEpisodes(playlistId, Number(itemId), answer).catch(
            (error) => this.logger.warn('Episodes keep their numbers', error)
        );
    }

    /** In an idle moment: a long series' answer, 2 MB, is read once more. */
    private async renumberEpisodes(
        playlistId: string,
        seriesXtreamId: number,
        answer: string
    ): Promise<void> {
        const [positions, { whenIdle }] = await Promise.all([
            this.playbackPositions(),
            import('../streaming-platforms.util'),
            this.userDataRead(),
        ]);
        await new Promise<void>((idle) => whenIdle(() => idle()));
        positions.renumberEpisodes(playlistId, seriesXtreamId, answer);
    }

    /** See `IXtreamDataSource.warmPlaybackPositions`: the module, unread. */
    warmPlaybackPositions(): Promise<unknown> {
        return import('./pwa-playback-positions');
    }

    private async playbackPositions() {
        const { PwaPlaybackPositions } =
            await import('./pwa-playback-positions');
        return new PwaPlaybackPositions(
            this.getPlaybackPositionsFromStorage.bind(this),
            this.savePlaybackPositionsToStorage.bind(this)
        );
    }

    /**
     * Server mode: favorites, history and positions show the server's data
     * once its first read settled, which startup does not wait for beyond a
     * few seconds. A read before it would show a new device empty lists.
     * Whether a read succeeded (always true outside server mode); `fresh`
     * reads again first, for a restore that replaces the current lists.
     */
    private async userDataRead(fresh = false): Promise<boolean> {
        return (await this.userDataStorage.ready?.(fresh)) ?? true;
    }

    private getPlaybackPositionsFromStorage(): Record<
        string,
        PlaybackPositionData[]
    > {
        try {
            const data = this.userDataStorage.getItem(
                STORAGE_KEYS.PLAYBACK_POSITIONS
            );
            return data ? JSON.parse(data) : {};
        } catch {
            return {};
        }
    }

    private savePlaybackPositionsToStorage(
        positions: Record<string, PlaybackPositionData[]>,
        options?: { accountLeaves?: boolean }
    ): void {
        writeXtreamUserDataMap(
            this.userDataStorage,
            STORAGE_KEYS.PLAYBACK_POSITIONS,
            positions,
            options
        );
    }

    /** The account leaves this device: no resume of it was taken off. */
    private clearPlaybackPositionsForPlaylist(playlistId: string): void {
        const allPositions = this.getPlaybackPositionsFromStorage();
        delete allPositions[playlistId];
        this.savePlaybackPositionsToStorage(allPositions, {
            accountLeaves: true,
        });
    }

    // =========================================================================
    // Recently Viewed Operations (user data storage)
    // =========================================================================

    async getRecentItems(playlistId: string): Promise<XtreamContentItem[]> {
        await this.userDataRead();
        await this.getCollectionItemsWithHydration(
            playlistId,
            (
                this.collectionStorage.getRecentItemsFromStorage()[
                    playlistId
                ] || []
            ).map((item) => item.id)
        );
        return this.collectionStorage.getLocalRecentItems(playlistId);
    }

    async addRecentItem(
        contentId: XtreamCollectionRef,
        playlistId: string,
        _backdropUrl?: string,
        playedContent?: XtreamPlayedContent
    ): Promise<void> {
        const normalizedContentId = await this.resolveCollectionKey(
            playlistId,
            contentId
        );
        if (normalizedContentId == null) {
            return;
        }
        const { addPwaRecentItem } = await import('./pwa-recent-write');
        addPwaRecentItem(
            this.collectionStorage,
            playlistId,
            normalizedContentId,
            (ids, catalogOnly) =>
                this.getCollectionItemsById(playlistId, ids, catalogOnly),
            (ids) =>
                this.getMatchingCollectionKeys(
                    playlistId,
                    ids,
                    normalizedContentId
                ),
            _backdropUrl,
            playedContent
        );
    }

    async removeRecentItem(
        contentId: XtreamCollectionRef,
        playlistId: string
    ): Promise<void> {
        const normalizedContentId = await this.resolveCollectionKey(
            playlistId,
            contentId
        );
        if (normalizedContentId == null) {
            return;
        }

        const { removePwaRecentItem } = await import('./pwa-recent-write');
        removePwaRecentItem(this.collectionStorage, playlistId, (ids) =>
            this.getMatchingCollectionKeys(playlistId, ids, normalizedContentId)
        );
    }

    async clearRecentItems(playlistId: string): Promise<void> {
        this.collectionStorage.clearRecentItemsForPlaylist(playlistId);
    }

    /** Match original keys even when optional migration could not fit in storage. */
    private getMatchingCollectionKeys(
        playlistId: string,
        ids: readonly CollectionKey[],
        target: CollectionKey
    ): Set<CollectionKey> {
        const matchingKeys = new Set([target]);
        for (const [key, item] of this.getCollectionItemsById(
            playlistId,
            ids
        )) {
            if (itemCollectionKey(item) === target) matchingKeys.add(key);
        }
        return matchingKeys;
    }

    private getCollectionItemsById(
        playlistId: string,
        ids: readonly CollectionKey[],
        catalogOnly = false,
        snapshots?: Record<string, XtreamContentItem>,
        preferred?: Record<string, CollectionIdentity>
    ): Map<CollectionKey, XtreamContentItem> {
        if (!ids.length) return new Map();
        const cached: XtreamContentItem[] = [];
        for (const type of XTREAM_CONTENT_TYPES) {
            for (const key of [
                `${playlistId}-${type}-content`,
                // Out of the lists beside its French copy: not gone.
                leftOutCacheKey(playlistId, type),
            ]) {
                const rows = this.contentCache.get(key);
                if (!rows) continue;
                cached.push(
                    ...this.collectionCatalog.select(
                        rows as XtreamContentItem[],
                        ids
                    )
                );
            }
        }
        return findCollectionItems(
            ids,
            cached,
            catalogOnly
                ? {}
                : (snapshots ??
                      this.collectionStorage.getCollectionItemsFromStorage()[
                          playlistId
                      ] ??
                      {}),
            XTREAM_CONTENT_TYPES.every((type) =>
                this.contentCache.has(`${playlistId}-${type}-content`)
            ),
            preferred ?? (catalogOnly ? snapshots : undefined)
        );
    }

    private async resolveCollectionKey(
        playlistId: string,
        ref: XtreamCollectionRef
    ): Promise<CollectionKey | null> {
        const key = collectionKey(ref);
        if (typeof key !== 'number') return key;
        const items = await this.getCollectionItemsWithHydration(playlistId, [
            key,
        ]);
        const item = items.get(key);
        return item ? itemCollectionKey(item) : null;
    }

    private async getCollectionItemsWithHydration(
        playlistId: string,
        ids: readonly CollectionKey[]
    ): Promise<Map<CollectionKey, XtreamContentItem>> {
        const contentById = this.getCollectionItemsById(playlistId, ids);
        const missingIds = ids.filter((id) => !contentById.has(id));
        if (missingIds.length === 0) {
            return contentById;
        }

        await this.hydrateStoredCollectionContent(playlistId, missingIds);
        return this.getCollectionItemsById(playlistId, ids);
    }

    private async hydrateStoredCollectionContent(
        playlistId: string,
        ids: readonly CollectionKey[]
    ): Promise<void> {
        if (ids.length === 0) {
            return;
        }

        const missingTypes = XTREAM_CONTENT_TYPES.filter(
            (type) =>
                !this.contentCache.has(`${playlistId}-${type}-content`) &&
                ids.some(
                    (id) =>
                        typeof id === 'number' ||
                        typedCollectionRef(id)?.type === type
                )
        );
        if (missingTypes.length === 0) {
            return;
        }

        const playlist = await this.getPlaylist(playlistId);
        if (!playlist) {
            return;
        }

        const credentials: XtreamCredentials = {
            serverUrl: playlist.serverUrl,
            username: playlist.username,
            password: playlist.password,
            userAgent: playlist.userAgent?.trim() || undefined,
        };

        await Promise.all(
            missingTypes.map(async (type) => {
                try {
                    await this.getContent(
                        playlistId,
                        credentials,
                        type,
                        undefined,
                        undefined,
                        { everyLanguage: true }
                    );
                } catch (error) {
                    this.logger.warn(
                        'Failed to hydrate stored PWA Xtream collection content',
                        { playlistId, type, error }
                    );
                }
            })
        );
    }

    // =========================================================================
    // Content Lookup
    // =========================================================================

    async getContentByXtreamId(
        xtreamId: number,
        playlistId: string,
        contentType?: 'live' | 'movie' | 'series',
        identity?: ContentMetadataPatch
    ): Promise<XtreamContentItem | null> {
        if (!this.contentCache.size) return null;
        // Non-empty caches have already loaded this module through catalog normalization.
        const { findPwaCachedContent } = await import('./pwa-content-metadata');
        return findPwaCachedContent(
            this.contentCache,
            playlistId,
            xtreamId,
            contentType ? [contentType] : ['live', 'movie', 'series'],
            identity
        );
    }

    /** Enrich the current catalog and compatible snapshots, or independent cold Recent data. */
    async setContentMetadataIfMissing(
        contentId: XtreamCollectionRef,
        playlistId: string,
        patch: ContentMetadataPatch
    ): Promise<void> {
        const key = await this.resolveCollectionKey(playlistId, contentId);
        if (key == null) return;
        const { enrichPwaContentMetadata } =
            await import('./pwa-content-metadata');
        const current = this.getCollectionItemsById(
            playlistId,
            [key],
            true,
            undefined,
            {
                [key]: normalizeCollectionIdentity({
                    tmdb_id: patch.tmdbId,
                    release_year: patch.releaseYear,
                }),
            }
        ).get(key);
        const enriched = enrichPwaContentMetadata(
            this.collectionStorage,
            playlistId,
            key,
            current,
            patch
        );
        if (!enriched) return;
        await this.enrichCatalogMetadata(key, playlistId, patch);
    }

    /** Explicit Favorite saves must not depend on optional history enrichment. */
    private async enrichCatalogMetadata(
        key: CollectionKey,
        playlistId: string,
        patch: ContentMetadataPatch
    ): Promise<void> {
        const { enrichPwaCatalogCache } =
            await import('./pwa-content-metadata');
        enrichPwaCatalogCache(this.contentCache, playlistId, key, patch);
    }

    // =========================================================================
    // Cleanup Operations
    // =========================================================================

    async restoreUserData(
        playlistId: string,
        restoreState: XtreamPendingRestoreState,
        options?: XtreamOperationOptions
    ): Promise<void> {
        void options;
        const { restorePwaXtreamUserData } =
            await import('./pwa-xtream-restore');
        await restorePwaXtreamUserData(
            this.userDataStorage,
            playlistId,
            restoreState
        );
    }

    // =========================================================================
    // Cache Management
    // =========================================================================

    /**
     * Clear in-memory cache entries for a specific playlist.
     * Called by the store when switching playlists to prevent stale data bleed.
     */
    clearSessionCache(playlistId: string): void {
        this.clearCacheForPlaylist(playlistId);
    }

    /** @internal Also the PC catalog's, when the phone's box changes. */
    clearCacheForPlaylist(playlistId: string): void {
        const keysToDelete: string[] = [];

        this.categoryCache.forEach((_, key) => {
            if (key.startsWith(playlistId)) {
                keysToDelete.push(key);
            }
        });
        keysToDelete.forEach((key) => this.categoryCache.delete(key));

        const contentKeysToDelete: string[] = [];
        this.contentCache.forEach((_, key) => {
            if (key.startsWith(playlistId)) {
                contentKeysToDelete.push(key);
            }
        });
        contentKeysToDelete.forEach((key) => this.contentCache.delete(key));

        // The next opening reads its kept catalog again, then asks the PC.
        for (const type of XTREAM_CONTENT_TYPES) {
            this.catalogOpens.delete(`${playlistId}-${type}`);
        }
    }

    // =========================================================================
    // The PC's catalogs (3R-TEL-CATALOGUE)
    // =========================================================================

    /**
     * Where this account's catalog of a type is asked for, or `null` when
     * this page has no PC's server to ask — a plain web page, or Electron,
     * whose own data source reads the database.
     * @internal Also the PC's category lists' (`pwa-pc-category-lists`).
     */
    auroraCatalogUrl(
        playlistId: string,
        type: AuroraCatalogType
    ): string | null {
        try {
            const connection = sourceConnection();
            if (!connection) return null;
            const url = `${connection.apiUrl}${AURORA_CATALOG_PATH}/${encodeURIComponent(playlistId)}/${type}`;
            return isSourceBackendRequest(url) ? url : null;
        } catch {
            return null;
        }
    }

    /**
     * Fills this session's lists of a type from the PC's catalog: the one
     * kept on this device first (then, in the background, whether the PC's
     * changed), else the PC's, asked for once and kept. `false`: nothing from
     * the PC — the caller does as before. Shared by every list of the type
     * until the session forgets the account; never throws.
     * @internal Also the PC's category lists'.
     */
    openAuroraCatalog(
        playlistId: string,
        type: AuroraCatalogType,
        url: string,
        phase?: (phase: string) => void,
        remotePhase?: string
    ): Promise<boolean> {
        const key = `${playlistId}-${type}`;
        let open = this.catalogOpens.get(key);
        if (!open) {
            open = this.loadAuroraCatalog(
                playlistId,
                type,
                url,
                phase,
                remotePhase
            ).catch((error: unknown) => {
                this.logger.warn('The PC catalog could not be read', {
                    type,
                    error,
                });
                return false;
            });
            this.catalogOpens.set(key, open);
            // 3R-TEL-CATEGORIES-PC-VERS-TEL-F5: the catalogs opened are asked
            // again until the app is torn down (`pwa-catalog-follow`, started
            // once); a chunk that does not load is tried with the next one.
            this.catalogsFollowed.set(key, { playlistId, type, url });
            void import('./pwa-catalog-follow').then(
                (module) =>
                    module.followPcCatalogsUntil(
                        this,
                        this.catalogsFollowed,
                        this.destroyRef
                    ),
                () => undefined
            );
        }
        return open;
    }

    /**
     * A type into this session's lists without asking the provider: the PC's
     * catalog when this page has a PC to ask (`openAuroraCatalog`), else, in
     * the phone app, the provider's own kept there. Never throws.
     */
    private async openListsOnHand(
        playlistId: string,
        type: AuroraCatalogType
    ): Promise<void> {
        const url = this.auroraCatalogUrl(playlistId, type);
        if (url) await this.openAuroraCatalog(playlistId, type, url);
        else if (phoneApp()) await this.openKeptLists(playlistId, type);
    }

    /**
     * 3.39: the provider's lists this phone keeps, into this session's; shared
     * as the PC's are. `false`: none, the provider is asked. Never throws.
     */
    private openKeptLists(
        playlistId: string,
        type: AuroraCatalogType,
        phase?: (phase: string) => void
    ): Promise<boolean> {
        const key = `${playlistId}-${type}`;
        let open = this.catalogOpens.get(key);
        if (!open) {
            open = this.withKeptLists((kept, store) =>
                kept.openProviderLists(this, store, playlistId, type, phase)
            ).then((opened) => opened === true);
            this.catalogOpens.set(key, open);
        }
        return open;
    }

    /** 3.54: what this phone keeps of the account; `null`: not all of it. */
    async countKeptLists(
        playlistId: string
    ): Promise<Record<AuroraCatalogType, number> | null> {
        const counts = await this.withKeptLists(async (_, store) => {
            const lists = await import('./provider-catalog-counts');
            return lists.countProviderLists(this, store, playlistId);
        });
        return counts ?? null;
    }

    /**
     * 4.69: « Reprendre depuis un autre compte » in the phone app, which has
     * no PC (`provider-account-takeover`). Both reject: the box says it.
     */
    async previewTakeover(
        from: string,
        to: string
    ): Promise<AccountTakeoverPreview> {
        const [takeover, { store }] = await Promise.all([
            import('./provider-account-takeover'),
            this.auroraCatalogKit(),
        ]);
        return takeover.previewPhoneTakeover(this, store, from, to);
    }

    async applyTakeover(
        from: string,
        to: string,
        choices: readonly AccountTakeoverChoice[]
    ): Promise<void> {
        const [takeover, { store }] = await Promise.all([
            import('./provider-account-takeover'),
            this.auroraCatalogKit(),
        ]);
        await takeover.applyPhoneTakeover(this, store, from, to, choices);
    }

    /**
     * 4.15: « Préparer » in the phone app, the provider asked at once
     * (`provider-catalog-now`). `null`: it could not be. Never throws.
     */
    async prepareKeptLists(
        playlistId: string,
        types: readonly AuroraCatalogType[]
    ): Promise<PreparedLists | null> {
        const prepared = await this.withKeptLists(async (_, store) => {
            const now = await import('./provider-catalog-now');
            return now.prepareProviderLists(this, store, playlistId, types);
        });
        // « None kept », found before they came, is no longer true.
        this.forgetMissingLists(playlistId, types);
        return prepared ?? null;
    }

    /**
     * The mobile app, 6.4: every account's lists kept on this phone, asked
     * again while it charges (`provider-night`). `null`: they could not be.
     */
    async updateByNight(stopped: () => boolean): Promise<NightUpdate | null> {
        const did = await this.withKeptLists(async (_, store) => {
            const { updateListsByNight } = await import('./provider-night');
            return updateListsByNight(this, store, stopped);
        });
        return did ?? null;
    }

    /** 4.68: what the last update brought (`provider-new-titles`). */
    async getNewTitles(
        playlistId: string,
        type: 'movie' | 'series'
    ): Promise<XtreamNewTitlesHeld | null> {
        if (!phoneApp()) return null;
        const held = await this.withKeptLists(async (_, store) => {
            const { readNewTitles } = await import('./provider-new-titles');
            return readNewTitles(this, store, playlistId, type);
        });
        return held ?? { rows: [], categories: [] };
    }

    forgetMissingLists(
        playlistId: string,
        types: readonly AuroraCatalogType[] = XTREAM_CONTENT_TYPES
    ): void {
        for (const type of types)
            if (!this.contentCache.has(`${playlistId}-${type}-content`))
                this.catalogOpens.delete(`${playlistId}-${type}`);
    }

    /**
     * The mobile app, 4.8: the titles no PC heard yet, ready to be listened to
     * by the phone itself (`provider-listening`); `null`: none.
     */
    async listenToNewTitles(
        playlistId: string,
        known: HeardTitles,
        note: NoteHeard
    ): Promise<(() => Promise<void>) | null> {
        const ready = await this.withKeptLists(async (_, store) => {
            const { titlesToListen } = await import('./provider-listening');
            return titlesToListen(this, store, playlistId, known, note);
        });
        return ready ?? null;
    }

    /** Their code loads with the first list, never at startup; never throws. */
    private async withKeptLists<T>(
        work: (
            kept: typeof import('./provider-catalog-kept'),
            store: PwaCatalogStore
        ) => Promise<T>
    ): Promise<T | undefined> {
        try {
            const [kept, { store }] = await Promise.all([
                import('./provider-catalog-kept'),
                this.auroraCatalogKit(),
            ]);
            return await work(kept, store);
        } catch (error) {
            this.logger.warn('The lists kept on this phone failed', { error });
            return undefined;
        }
    }

    private async loadAuroraCatalog(
        playlistId: string,
        type: AuroraCatalogType,
        url: string,
        phase?: (phase: string) => void,
        remotePhase?: string
    ): Promise<boolean> {
        const { catalogCache, store } = await this.auroraCatalogKit();
        phase?.('loading-cached');
        const kept = await store.read(playlistId, type);
        if (kept) {
            this.applyAuroraCatalog(
                playlistId,
                type,
                catalogCache.toPwaCatalogLists(kept, this, playlistId)
            );
            void this.refreshAuroraCatalog(playlistId, type, url, kept.version);
            return true;
        }

        if (remotePhase) phase?.(remotePhase);
        const answer = await this.requestAuroraCatalog(
            playlistId,
            type,
            url,
            null
        );
        if (answer.kind !== 'catalog') return false;
        this.applyAuroraCatalog(
            playlistId,
            type,
            catalogCache.toPwaCatalogLists(answer.catalog, this, playlistId)
        );
        // Kept in the background: the lists do not wait for the disk.
        void store.write(playlistId, answer.catalog).catch(() => false);
        return true;
    }

    /**
     * Whether the PC's catalog changed since the kept one: `304`, nothing; a
     * new one replaces the kept one and this session's lists, then the open
     * lists of this account read them again. Never throws.
     * @internal Also the catalogs followed (`pwa-catalog-follow`).
     */
    async refreshAuroraCatalog(
        playlistId: string,
        type: AuroraCatalogType,
        url: string,
        version: string
    ): Promise<void> {
        try {
            const answer = await this.requestAuroraCatalog(
                playlistId,
                type,
                url,
                version
            );
            if (
                answer.kind !== 'catalog' ||
                answer.catalog.version === version
            ) {
                return;
            }
            const { catalogCache, store } = await this.auroraCatalogKit();
            await store.write(playlistId, answer.catalog);
            // The session left this account meanwhile: its next opening
            // reads the new one from the device.
            if (!this.contentCache.has(`${playlistId}-${type}-content`)) {
                return;
            }
            this.applyAuroraCatalog(
                playlistId,
                type,
                catalogCache.toPwaCatalogLists(answer.catalog, this, playlistId)
            );
            await this.catalogReloadGate();
            this.reloadOpenCatalogs(playlistId);
        } catch (error) {
            this.logger.warn('The PC catalog could not be refreshed', {
                type,
                error,
            });
        }
    }

    /** Never two `GET`s of the same type at once: the second shares the first. */
    private requestAuroraCatalog(
        playlistId: string,
        type: AuroraCatalogType,
        url: string,
        version: string | null
    ): Promise<PwaCatalogAnswer> {
        const key = `${playlistId}-${type}`;
        let request = this.catalogRequests.get(key);
        if (!request) {
            request = this.fetchAuroraCatalog(url, type, version).finally(() =>
                this.catalogRequests.delete(key)
            );
            this.catalogRequests.set(key, request);
        }
        return request;
    }

    /** @internal Also the PC's category lists': their own `GET`, never shared. */
    async fetchAuroraCatalog(
        url: string,
        type: AuroraCatalogType,
        version: string | null
    ): Promise<PwaCatalogAnswer> {
        try {
            const http = this.injector.get(HttpClient, null);
            if (!http) return { kind: 'unavailable' };
            const { catalogCache } = await this.auroraCatalogKit();
            return await catalogCache.fetchAuroraCatalog(
                http,
                url,
                type,
                version
            );
        } catch {
            return { kind: 'unavailable' };
        }
    }

    /**
     * 3R-TEL-ACCUEIL-NOUVEAUTES-F5: the newest films and series of the PC's
     * Home, or of the provider's lists in the phone app, as the phone's box
     * says (`pwa-pc-recent`). Never throws.
     */
    async getPcRecentlyAdded(
        french: boolean
    ): Promise<AuroraRecentLists | null> {
        try {
            const { phoneRecentlyAdded } = await import('./pwa-pc-recent');
            return await phoneRecentlyAdded(this, french);
        } catch {
            return null;
        }
    }

    /** @internal Also the PC's category lists'. */
    applyAuroraCatalog(
        playlistId: string,
        type: AuroraCatalogType,
        lists: PwaCatalogLists
    ): void {
        const categoryType: CategoryType = type === 'movie' ? 'vod' : type;
        this.categoryCache.set(
            `${playlistId}-${categoryType}-categories`,
            lists.categories
        );
        this.contentCache.set(`${playlistId}-${type}-content`, lists.items);
        const leftOutKey = leftOutCacheKey(playlistId, type);
        if (lists.leftOut) this.contentCache.set(leftOutKey, lists.leftOut);
        else this.contentCache.delete(leftOutKey);
    }

    /**
     * As the day's update does (`tellOpenCatalogs`): each store its own.
     * @internal Also the PC catalog's, when the phone's box changes.
     */
    reloadOpenCatalogs(playlistId: string): void {
        for (const catalog of [...this.openCatalogs]) {
            try {
                if (catalog.playlistId() !== playlistId) continue;
                void catalog
                    .reloadCategories()
                    .then(() => catalog.reloadCachedContent())
                    .catch(() => undefined);
            } catch {
                // A store that fails is its own: the catalog is kept.
            }
        }
    }

    private async forgetAuroraCatalogs(playlistId: string): Promise<void> {
        // Nothing was ever kept where IndexedDB is not: no module to load.
        if (!this.catalogStore && typeof indexedDB === 'undefined') return;
        try {
            const { store } = await this.auroraCatalogKit();
            await store.remove(playlistId);
        } catch (error) {
            this.logger.warn('The kept PC catalogs could not be removed', {
                error,
            });
        }
        if (!phoneApp()) return;
        await this.withKeptLists((kept, store) =>
            kept.forgetProviderLists(this, store, playlistId)
        );
    }

    /**
     * The IndexedDB module loads with the first catalog, never at startup.
     * @internal Also the PC's category lists'.
     */
    auroraCatalogKit(): Promise<PwaCatalogKit> {
        if (!this.catalogKit) {
            const kit = import('./pwa-catalog-cache').then(
                (catalogCache): PwaCatalogKit => ({
                    catalogCache,
                    store:
                        this.catalogStore ??
                        new catalogCache.IndexedDbPwaCatalogStore(),
                })
            );
            // A chunk that failed to load is tried again next time.
            kit.catch(() => {
                if (this.catalogKit === kit) this.catalogKit = undefined;
            });
            this.catalogKit = kit;
        }
        return this.catalogKit;
    }

    /** The other copies of a film (4.34). Rejects; its caller logs it. */
    async findFilmSources(
        request: FilmSourcesRequest
    ): Promise<VodSourceCandidateRow[]> {
        if (!phoneApp()) return [];
        const [sources, { store }] = await Promise.all([
            import('./pwa-title-sources'),
            this.auroraCatalogKit(),
        ]);
        return sources.findKeptFilmSources(this, store, request);
    }

    /**
     * 3R-TEL-ACCUEIL-TMDB-F5: which titles of the catalogs this device keeps
     * answer TMDB titles, under its own « Show French content only » — the
     * phone's side of the PC's `DB_MATCH_TITLES` (`pwa-kept-title-match`);
     * in the phone app, without a PC, the provider's own lists it keeps (3.51).
     * No network; `[]` where nothing can be kept. Never throws.
     */
    async matchKeptTitles(
        titles: readonly string[],
        accounts: readonly KeptTitleAccount[]
    ): Promise<CatalogTitleMatch[]> {
        if (!this.catalogStore && typeof indexedDB === 'undefined') return [];
        try {
            const [kept, { store }] = await Promise.all([
                import('./pwa-kept-title-match'),
                this.auroraCatalogKit(),
            ]);
            return await kept.matchKeptCatalogTitles(
                store,
                titles,
                accounts,
                kept.frenchOnlyBox(this.injector.get(SettingsStore)),
                phoneApp() ? this : undefined
            );
        } catch (error) {
            this.logger.warn('The kept catalogs could not be matched', {
                error,
            });
            return [];
        }
    }

    /**
     * 4.35: the keys of an account's titles a closing country tells apart, in
     * the lists this device keeps (`pwa-kept-title-match`). `null`: none kept.
     */
    async keptTitleCountries(
        account: string
    ): Promise<{ movie: string[]; series: string[] } | null> {
        const lists = await this.keptTitleLists();
        return (
            lists &&
            lists.kept.keptTitleCountries(
                lists.store,
                { id: account, name: '' },
                lists.box,
                lists.provider
            )
        );
    }

    /** 4.35: an account's categories in the same lists. `null`: none kept. */
    async keptCategories(
        account: string,
        type: 'movie' | 'series'
    ): Promise<readonly { id: string; name: string }[] | null> {
        const lists = await this.keptTitleLists();
        return (
            lists &&
            lists.kept.keptCategories(
                lists.store,
                { id: account, name: '' },
                type,
                lists.box,
                lists.provider
            )
        );
    }

    private async keptTitleLists() {
        if (!this.catalogStore && typeof indexedDB === 'undefined') return null;
        const [kept, { store }] = await Promise.all([
            import('./pwa-kept-title-match'),
            this.auroraCatalogKit(),
        ]);
        return {
            kept,
            store,
            box: kept.frenchOnlyBox(this.injector.get(SettingsStore)),
            provider: phoneApp() ? this : undefined,
        };
    }
}

/** The same phase twice in a row is said once (the PC, then the provider). */
function distinctPhases(
    onPhaseChange: ((phase: string) => void) | undefined
): ((phase: string) => void) | undefined {
    if (!onPhaseChange) return undefined;
    let last: string | undefined;
    return (phase) => {
        if (phase === last) return;
        last = phase;
        onPhaseChange(phase);
    };
}
