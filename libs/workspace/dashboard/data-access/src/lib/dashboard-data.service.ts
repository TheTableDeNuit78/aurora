import { FAVORITES_PLAYLIST_BRIDGE } from '@iptvnator/services/favorites-events';
import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import {
    NewEpisodesService,
    showsNewEpisode,
} from '@iptvnator/portal/shared/data-access';
import { StalkerCollectionMetadataService } from '@iptvnator/portal/stalker/data-access';
import {
    isCatalogUnavailable,
    withoutForeignLanguageTitles,
} from '@iptvnator/shared/interfaces';
import {
    DestroyRef,
    Injectable,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import {
    DASHBOARD_HIDDEN_FROM_HOME_STORAGE_KEY,
    hasHomeHiddenMarks,
    heldRecentKey,
    hidesFromHome,
    loadHomeHiddenMarks,
    marksAfterHiding,
    marksAfterUndo,
    observeHomeHiddenMarks,
    saveHomeHiddenMarks,
    shareOldHomeHiddenMarks,
    type HomeHiddenUndo,
} from './home-hidden-marks';
import { ActionsSubject, Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import {
    PlaylistActions,
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { firstValueFrom } from 'rxjs';
import {
    DatabaseService,
    GlobalRecentlyAddedKind,
    type GlobalRecentlyAddedItem,
    HeardFrenchTitles,
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
    SourceActivityService,
    injectTranslationTick,
} from '@iptvnator/services';
import {
    ClickedStarNotes,
    hiddenTitleKeysOf,
    XTREAM_DATA_SOURCE,
    XtreamHiddenTitlesService,
    XtreamRecentItem,
    XtreamSeenFavorites,
} from '@iptvnator/portal/xtream/data-access';
import { withoutHiddenDashboardTitles } from './dashboard-hidden-titles.util';
import {
    isPresentSource,
    keepPresentSources,
    samePresentSources,
    type PresentSources,
} from './dashboard-present-sources';
import {
    buildPlaylistRecentItems,
    Channel,
    M3uFavoriteChannel,
    Playlist,
    PortalAddedItem,
    PortalActivityItem,
    PlaylistMeta,
    PortalActivityType,
    PortalFavoriteItem,
    PortalRecentItem,
    resolvePortalActivityWatchKind,
} from '@iptvnator/shared/interfaces';
import {
    buildStalkerFavoriteItems,
    mapDbFavoriteToItem,
    mapDbRecentlyAddedToItem,
    mapDbRecentToItem,
    readContentTmdbIdentity,
    toDateTimestamp,
    toTimestamp,
} from './dashboard-mappers';
import {
    ClickedStars,
    COLLECTION_VIEW_STATE_KEY,
    noteCollectionWrite,
    PORTAL_PLAYBACK_POSITIONS,
    WorkspaceNavigationTarget,
} from '@iptvnator/portal/shared/util';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import {
    getGlobalFavoriteLink as getGlobalFavoriteLinkUtil,
    getGlobalFavoriteNavigationState as getGlobalFavoriteNavigationStateUtil,
    getRecentItemDetailNavigationState as getRecentItemDetailNavigationStateUtil,
    getRecentItemLink as getRecentItemLinkUtil,
    getRecentItemNavigationState as getRecentItemNavigationStateUtil,
    getRecentItemResumeNavigation as getRecentItemResumeNavigationUtil,
    getRecentlyAddedLink as getRecentlyAddedLinkUtil,
    getRecentlyAddedNavigationState as getRecentlyAddedNavigationStateUtil,
    type DashboardContentKind,
} from './dashboard-navigation.util';
import { createDashboardContinueWatching } from './dashboard-continue-watching';
import {
    splitDashboardRecentlyAdded,
    type DashboardRecentlyAddedLists,
} from './dashboard-recently-added.util';
import {
    emptyDashboardPlaybackPositionMaps,
    loadDashboardPlaybackPositions,
    playbackPositionMapKey,
    seriesPlaybackPositionMapKey,
    withDashboardPlaybackPosition,
    type ClickedPlaybackPosition,
} from './dashboard-playback-positions';
import { xtreamFavoriteKey } from './dashboard-xtream-favorite';
import {
    dashboardUnreadPositionPlaylists,
    dashboardWatchedMovieKeys,
} from './dashboard-watched-movies';

export type { DashboardContentKind };

/** @deprecated Use {@link PortalRecentItem} from `@iptvnator/shared/interfaces` instead. */
export type GlobalRecentItem = PortalRecentItem;
/** @deprecated Use {@link PortalFavoriteItem} from `@iptvnator/shared/interfaces` instead. */
export type DashboardFavoriteItem = PortalFavoriteItem;
/** @deprecated Use {@link PortalAddedItem} from `@iptvnator/shared/interfaces` instead. */
export type DashboardRecentlyAddedItem = PortalAddedItem;
export type DashboardRecentlyAddedFilterKind = GlobalRecentlyAddedKind;

// C277 b1: « Vider »'s marks now live in `home-hidden-marks.ts`.
export { DASHBOARD_HIDDEN_FROM_HOME_STORAGE_KEY };

@Injectable({ providedIn: 'root' })
export class DashboardDataService {
    private readonly stalkerMetadata = inject(StalkerCollectionMetadataService);
    private readonly favoriteSync = inject(FAVORITES_PLAYLIST_BRIDGE);
    private readonly store = inject(Store);
    private readonly dbService = inject(DatabaseService);
    private readonly xtreamDataSource = inject(XTREAM_DATA_SOURCE);
    private readonly playlistsService = inject(PlaylistsService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly translate = inject(TranslateService);
    // Created with the app: its toast's module loads on first use.
    private readonly snackBar = inject(LazySnackBar);
    private readonly playbackPositions = inject(PORTAL_PLAYBACK_POSITIONS);
    private readonly favoritesAutoRefreshEnabled = signal(false);
    private readonly languageTick = injectTranslationTick();
    private readonly settingsStore = inject(SettingsStore);
    /**
     * "Show French content only" hides what Hugo started or saved too, when
     * its title is of another language (choice C56 B, Hugo, 18 Nov 2026 at
     * 01:07: « Tu peux me cacher les favoris, les reprises, etc. »): Continue
     * watching, "Live now", the favorites rails and the showcase follow it at
     * once, ticked or unticked. Nothing is removed — the rows, their progress
     * and their order stay saved (« NE jamais sup la progression »).
     */
    readonly frenchContentOnly = computed(
        () => this.settingsStore.showFrenchContentOnly?.() !== false
    );
    private readonly heardFrench = inject(HeardFrenchTitles);
    /**
     * A foreign title the listening heard in French stays, as in the catalog
     * (C142 a, Hugo, 25 Nov 2026 at 16:15: « je ne veux pas cacher un film en
     * fr »). Asked of foreign titles only (`withoutForeignLanguageTitles`).
     * On the phone, its « Aussi en français » category says it (Hugo, 3 Dec
     * 2026 at 15:08: « je l'a vois pas sur mon tel »).
     */
    readonly isHeardFrench = (item: {
        readonly playlist_id?: string | null;
        readonly type?: unknown;
        readonly xtream_id?: unknown;
        readonly title?: string | null;
        readonly category_id?: unknown;
    }): boolean =>
        this.heardFrench.has(
            item.playlist_id,
            item.type,
            item.xtream_id,
            item.title,
            item.category_id
        );

    private readonly xtreamGlobalRecentItems = signal<GlobalRecentItem[]>([]);
    private readonly xtreamRecentlyAddedMoviesState = signal<
        DashboardRecentlyAddedItem[]
    >([]);
    private readonly xtreamRecentlyAddedSeriesState = signal<
        DashboardRecentlyAddedItem[]
    >([]);
    private readonly xtreamGlobalFavorites = signal<DashboardFavoriteItem[]>(
        []
    );
    /**
     * Per-M3U-playlist favorites contributions, keyed by playlist ID.
     * Each playlist's contribution lands in the map as soon as ITS load
     * resolves, so the favorites rail flips on a playlist at a time
     * instead of waiting for the slowest of a Promise.all.
     */
    private readonly m3uPlaylistFavoritesMap = signal<
        Map<string, DashboardFavoriteItem[]>
    >(new Map());

    /**
     * Memoized parsed favorites per playlist. The fingerprint includes the
     * favorites JSON and the playlist's update timestamp so a cache hit
     * returns instantly and a refresh / favorites change naturally
     * invalidates without explicit busting. Avoids re-parsing the entire
     * (potentially 90K-channel) playlist payload on repeated dashboard
     * mounts.
     */
    private readonly m3uFavoritesCache = new Map<
        string,
        { fingerprint: string; items: DashboardFavoriteItem[] }
    >();

    private readonly m3uGlobalFavorites = computed<DashboardFavoriteItem[]>(
        () => {
            const map = this.m3uPlaylistFavoritesMap();
            const all: DashboardFavoriteItem[] = [];
            map.forEach((items) => {
                for (const item of items) {
                    all.push(item);
                }
            });
            return all;
        }
    );
    private readonly globalRecentLoadingState = signal(true);
    private readonly globalRecentLoadedState = signal(false);
    // The portal history read, from SQLite or (PWA) the Xtream data source;
    // the history is loaded once it and the playlist inventory are in.
    private readonly globalRecentDbLoadedState = signal(false);
    private readonly globalFavoritesLoadingState = signal(true);
    private readonly globalFavoritesLoadedState = signal(false);
    private readonly xtreamGlobalFavoritesLoadedState = signal(false);
    private readonly playlistBackedGlobalFavoritesLoadedState = signal(false);
    private readonly xtreamRecentlyAddedLoadingState = signal(true);
    private readonly xtreamRecentlyAddedLoadedState = signal(false);
    private readonly activity = inject(SourceActivityService);
    private readonly storedPlaylists = this.store.selectSignal(
        selectAllPlaylistsMeta
    );
    /**
     * The sources the home page shows: an account being deleted leaves at
     * « Supprimer », not seconds later when its catalog is gone — deleting
     * the only one shows the empty home at once (3B-SUPPR-COMPTE-BLOQUE).
     */
    readonly playlists = computed(() => {
        const leaving = this.activity.leavingIds();
        const playlists = this.storedPlaylists();
        return leaving.size === 0
            ? playlists
            : playlists.filter((playlist) => !leaving.has(playlist._id));
    });
    readonly playlistsLoaded = this.store.selectSignal(
        selectPlaylistsLoadingFlag
    );
    /**
     * The accounts the home page shows, the same set while they do not
     * change; null before they are known. The rows read from the database
     * show only for them (3B-SUPPR-COMPTE-RAILS, `dashboard-present-sources`).
     */
    private readonly presentSources = computed<PresentSources>(
        () =>
            this.playlistsLoaded()
                ? new Set(this.playlists().map((playlist) => playlist._id))
                : null,
        { equal: samePresentSources }
    );
    /** Whether a row of this account may show on the home page. */
    readonly isPresentSource = (
        playlistId: string | null | undefined
    ): boolean => isPresentSource(this.presentSources(), playlistId);
    readonly xtreamPlaylistCount = computed(
        () => this.playlists().filter((playlist) => !!playlist.serverUrl).length
    );
    readonly hasXtreamPlaylists = computed(
        () => this.xtreamPlaylistCount() > 0
    );
    readonly globalRecentLoading = this.globalRecentLoadingState.asReadonly();
    readonly globalRecentLoaded = this.globalRecentLoadedState.asReadonly();
    readonly globalFavoritesLoading =
        this.globalFavoritesLoadingState.asReadonly();
    readonly globalFavoritesLoaded =
        this.globalFavoritesLoadedState.asReadonly();
    readonly xtreamRecentlyAddedLoading =
        this.xtreamRecentlyAddedLoadingState.asReadonly();
    readonly xtreamRecentlyAddedLoaded =
        this.xtreamRecentlyAddedLoadedState.asReadonly();
    private readonly hiddenTitles = inject(XtreamHiddenTitlesService);
    private readonly newEpisodes = inject(NewEpisodesService);
    /**
     * C77 A: the titles hidden by hand from Films or Series, which the new
     * additions below leave out as those screens do (see
     * `withoutHiddenDashboardTitles`).
     */
    readonly hiddenTitleKeys = computed(() =>
        hiddenTitleKeysOf(this.hiddenTitles.titles())
    );
    /** « Nouveautés » and « Nouvelles séries », the Home page's two rows. */
    readonly xtreamRecentlyAddedMovies = computed(() =>
        withoutHiddenDashboardTitles(
            keepPresentSources(
                this.xtreamRecentlyAddedMoviesState(),
                this.presentSources()
            ),
            this.hiddenTitleKeys()
        )
    );
    readonly xtreamRecentlyAddedSeries = computed(() =>
        withoutHiddenDashboardTitles(
            keepPresentSources(
                this.xtreamRecentlyAddedSeriesState(),
                this.presentSources()
            ),
            this.hiddenTitleKeys()
        )
    );

    private get hasPortalActivityStorage(): boolean {
        return this.runtime.supportsPortalActivityStorage;
    }

    readonly dashboardReady = computed(
        () =>
            this.playlistsLoaded() &&
            this.globalRecentLoaded() &&
            this.globalFavoritesLoaded() &&
            (!this.hasXtreamPlaylists() || this.xtreamRecentlyAddedLoaded())
    );

    private readonly playlistFavoritesReloadKey = computed(() => {
        if (!this.playlistsLoaded()) {
            return null;
        }

        return this.playlists()
            .map((playlist) =>
                [
                    playlist._id,
                    playlist.serverUrl
                        ? 'xtream'
                        : playlist.macAddress
                          ? 'stalker'
                          : 'm3u',
                    JSON.stringify(playlist.favorites ?? []),
                ].join('::')
            )
            .join('|');
    });

    readonly playlistBackedGlobalRecentItems = computed<GlobalRecentItem[]>(
        () => {
            this.languageTick();
            return buildPlaylistRecentItems(
                this.playlists().map((playlist) =>
                    this.stalkerMetadata.project(playlist)
                ),
                {
                    stalker: this.translateText(
                        'WORKSPACE.DASHBOARD.STALKER_PORTAL'
                    ),
                    m3u: this.translateText('WORKSPACE.DASHBOARD.M3U'),
                }
            );
        }
    );

    /**
     * Every history row, the hidden languages included: the positions and
     * the playlists' activity are read from it, so unticking "Show French
     * content only" shows a hidden title with its progress at once.
     */
    private readonly allGlobalRecentItems = computed<GlobalRecentItem[]>(() =>
        [
            ...keepPresentSources(
                this.xtreamGlobalRecentItems(),
                this.presentSources()
            ),
            ...this.playlistBackedGlobalRecentItems(),
        ].sort(
            (a, b) =>
                toDateTimestamp(b.viewed_at) - toDateTimestamp(a.viewed_at)
        )
    );

    /**
     * The rows « Tout retirer » took off the Home page while its « Annuler »
     * is offered (`holdGlobalRecentItems`): they are still saved.
     */
    private readonly heldRecentKeys = signal<ReadonlySet<string>>(new Set());

    /**
     * The rows « Vider » hid from the Home page (`hideHeldGlobalRecentItems`),
     * here or — C277 b1, Hugo, 1 Dec 2026 18:31 — on the other device: still
     * in the history, back once watched again.
     */
    private readonly homeHiddenMarks = signal(loadHomeHiddenMarks());

    /** The history the Home page shows, before "Show French content only". */
    private readonly homeGlobalRecentItems = computed<GlobalRecentItem[]>(
        () => {
            const held = this.heldRecentKeys();
            const hidden = this.homeHiddenMarks();
            return held.size === 0 && !hasHomeHiddenMarks(hidden)
                ? this.allGlobalRecentItems()
                : this.allGlobalRecentItems().filter(
                      (item) =>
                          !held.has(heldRecentKey(item)) &&
                          !hidesFromHome(item, hidden)
                  );
        }
    );

    readonly globalRecentItems = computed<GlobalRecentItem[]>(() =>
        withoutForeignLanguageTitles(
            this.homeGlobalRecentItems(),
            this.frenchContentOnly(),
            (item) => item.title,
            this.isHeardFrench
        ).slice(0, 200)
    );

    /**
     * C426 A (the 5's night decision, 9 Dec 2026 at 03:53, on Hugo's « tu
     * prends des decisions cette nuit », 03:01; his 02:30: « les titres
     * etrangers ne sont pas envoye vers l'autre pc ducoup l'un dans accueil
     * j'ai encore les titres etrangers »): what a Home rail would list but
     * "Show French content only" keeps off this device — a device with it
     * unticked lists them. « Vider » marks them with the row, so the row
     * empties on both devices; still in the history (C56 B: hidden, never
     * removed). None while the setting is unticked.
     */
    languageHiddenRecentRailItems(
        rail: 'continue-watching' | 'live'
    ): GlobalRecentItem[] {
        if (!this.frenchContentOnly()) {
            return [];
        }
        const shown = new Set(this.globalRecentItems());
        return this.homeGlobalRecentItems()
            .slice(0, 200)
            .filter(
                (item) =>
                    !shown.has(item) &&
                    (rail === 'live'
                        ? item.type === 'live'
                        : (item.type === 'movie' || item.type === 'series') &&
                          this.continueWatching.lists(item))
            );
    }

    // Split the recent list by content type so the dashboard can render
    // movies/series ("Continue watching") separately from live channels
    // ("Live now on your favorites"). Two card formats — one rail each.
    readonly globalRecentVodItems = computed<GlobalRecentItem[]>(() =>
        this.globalRecentItems().filter(
            (item) => item.type === 'movie' || item.type === 'series'
        )
    );

    /**
     * The films and series watched, those « Vider » took off the Home page
     * included, here or on the phone: the history still has them, and they
     * go on seeding « Parce que tu as regardé… » (Hugo, 18 Nov 2026 at
     * 02:23: « les trucs dans reprendre ne doit pas faire disparaitre la
     * 4eme categorie »).
     */
    readonly watchedVodItems = computed<GlobalRecentItem[]>(() =>
        withoutForeignLanguageTitles(
            this.allGlobalRecentItems(),
            this.frenchContentOnly(),
            (item) => item.title,
            this.isHeardFrench
        ).filter((item) => item.type === 'movie' || item.type === 'series')
    );

    readonly globalRecentLiveItems = computed<GlobalRecentItem[]>(() =>
        this.globalRecentItems().filter((item) => item.type === 'live')
    );

    // Favorited live channels — the dashboard's "Live now" rail uses this
    // source only. Recently watched live channels have their own dashboard rail.
    readonly globalFavoriteLiveItems = computed<DashboardFavoriteItem[]>(() =>
        this.globalFavoriteItems().filter((item) => item.type === 'live')
    );

    // Playback positions, keyed by `${playlist_id}::${contentXtreamId}::${type}`.
    // Loaded lazily on dashboard mount (and refreshed when recent items
    // change) so the hero + Continue Watching cards can show "X min left"
    // and a progress bar. Live channels never have positions; M3U content
    // doesn't either. Map starts empty and degrades cleanly on missing data.
    private readonly readPositionMaps = signal(
        emptyDashboardPlaybackPositionMaps()
    );
    /** « Marquer comme vu », shown at the click until it is written. */
    private readonly clickedPositions = signal<
        readonly ClickedPlaybackPosition[]
    >([]);
    private readonly playbackPositionMaps = computed(() =>
        this.clickedPositions().reduce(
            withDashboardPlaybackPosition,
            this.readPositionMaps()
        )
    );

    /** Playlists whose rows the position maps hold; null before any load. */
    private readonly playbackPositionPlaylistIds =
        signal<ReadonlySet<string> | null>(null);
    private playbackPositionsLoadGeneration = 0;
    /**
     * Counts the position reloads that landed (dashboard entry, a changed
     * history, "Mark watched"): each is a lookup round, which retries failed
     * episode lookups and refreshes lists past their age.
     */
    private readonly playbackPositionsReloads = signal(0);
    /**
     * 4-8: the accounts whose film posters the home rows show
     * (`readWatchedPositions`); only the ones the history does not name are
     * read again, after the history's load, never in the gate « Reprendre »
     * and the showcase wait for.
     */
    private readonly watchedPositionAccounts = signal<ReadonlySet<string>>(
        new Set()
    );
    private readonly unreadPlaybackPositionMaps = signal(
        emptyDashboardPlaybackPositionMaps()
    );
    private unreadPositionsLoadGeneration = 0;
    /**
     * The watched films, keyed as the posters' stars (4-8, the old Aurora's
     * `.cardSeen`): a poster shows « VU » when its key is in.
     */
    readonly xtreamWatchedMovieKeys = computed(() =>
        dashboardWatchedMovieKeys([
            this.playbackPositionMaps(),
            this.unreadPlaybackPositionMaps(),
        ])
    );

    /** The Continue Watching rail's list and loading gate. */
    private readonly continueWatching = createDashboardContinueWatching({
        items: this.globalRecentVodItems,
        historyLoaded: this.globalRecentLoaded,
        playlists: this.playlists,
        storedPosition: (item) => this.storedPlaybackPositionForItem(item),
        episodeRows: (playlistId, seriesXtreamId) =>
            this.playbackPositionMaps().episodesBySeries.get(
                seriesPlaybackPositionMapKey(playlistId, seriesXtreamId)
            ),
        positionsLoadedFor: this.playbackPositionPlaylistIds,
        positionReloads: this.playbackPositionsReloads,
        hasNewEpisode: (item) => this.hasNewEpisode(item),
    });

    readonly continueWatchingSettled = this.continueWatching.settled;
    readonly continueWatchingItems = this.continueWatching.items;

    /**
     * Idea 76: the provider added an episode to this series since, and he
     * has not started it (`showsNewEpisode`).
     */
    hasNewEpisode(item: PortalActivityItem, now = Date.now()): boolean {
        if (item.source !== 'xtream' || item.type !== 'series') return false;
        const seriesId = Number(
            this.storedPlaybackPositionForItem(item)?.seriesXtreamId ??
                item.xtream_id
        );
        return showsNewEpisode(
            this.newEpisodes.find(item.playlist_id, seriesId)?.arrived,
            this.playbackPositionMaps().episodesBySeries.get(
                seriesPlaybackPositionMapKey(item.playlist_id, seriesId)
            ) ?? [],
            now
        );
    }

    /**
     * The position a dashboard card shows and resumes: the stored one, or
     * for a series whose newest episode is watched or an extra, the episode
     * it continues with (a not-started next episode begins at 0:00).
     */
    getPlaybackPositionForItem(
        item: PortalActivityItem
    ): PlaybackPositionData | null {
        const continuation = this.continueWatching.continuationFor(item);
        return continuation?.kind === 'continue'
            ? continuation.position
            : this.storedPlaybackPositionForItem(item);
    }

    private storedPlaybackPositionForItem(
        item: PortalActivityItem
    ): PlaybackPositionData | null {
        // The progress model, not the routing type: a Stalker embedded-VOD
        // row routes as a movie but tracks episodes under its parent id,
        // and a `vod` lookup for it finds nothing.
        const watchKind = resolvePortalActivityWatchKind(item);
        if (!watchKind) {
            return null;
        }
        const xtreamId =
            typeof item.xtream_id === 'number'
                ? item.xtream_id
                : Number(item.xtream_id);
        if (!Number.isFinite(xtreamId)) {
            return null;
        }

        if (watchKind === 'movie') {
            const key = playbackPositionMapKey(
                item.playlist_id,
                xtreamId,
                'vod'
            );
            return this.playbackPositionMaps().byContent.get(key) ?? null;
        }

        // Series recent_items rows carry either the series id (the series
        // landing page writes the series itself) or, for direct-play flows,
        // the episode id. Match both shapes through keyed maps so card renders
        // do not scan every saved playback position.
        const episodePosition =
            this.playbackPositionMaps().byContent.get(
                playbackPositionMapKey(item.playlist_id, xtreamId, 'episode')
            ) ?? null;
        const seriesPosition =
            this.playbackPositionMaps().newestBySeries.get(
                seriesPlaybackPositionMapKey(item.playlist_id, xtreamId)
            ) ?? null;
        // Episode and series ids can collide; parent ownership beats recency.
        return seriesPosition ?? episodePosition;
    }

    /**
     * Refresh the in-memory positions for every playlist that owns at least
     * one VOD/series recent item (`loadDashboardPlaybackPositions`: one bulk
     * IPC per playlist, all at once). Continue Watching and the hero wait
     * for this set before they render.
     */
    async reloadPlaybackPositions(): Promise<void> {
        // Latest reload wins: an older one finishing last would put back the
        // positions of a smaller history and leave newer titles unsettled.
        const generation = ++this.playbackPositionsLoadGeneration;
        const playlistIds = new Set<string>();
        for (const item of this.allGlobalRecentItems().slice(0, 200)) {
            if (item.type === 'movie' || item.type === 'series') {
                playlistIds.add(item.playlist_id);
            }
        }
        const maps =
            playlistIds.size === 0
                ? emptyDashboardPlaybackPositionMaps()
                : await loadDashboardPlaybackPositions(
                      this.playbackPositions,
                      playlistIds
                  );

        if (generation !== this.playbackPositionsLoadGeneration) {
            return;
        }
        this.readPositionMaps.set(maps);
        // A playlist whose load failed counts as loaded: its titles
        // show without progress rather than holding the rail back.
        this.playbackPositionPlaylistIds.set(playlistIds);
        this.playbackPositionsReloads.update((count) => count + 1);
        // After the gate, never in it: nothing above waits for this one.
        void this.reloadUnreadPositions();
    }

    /**
     * 4-8: the home rows name the accounts of the film posters they show,
     * so each poster's « VU » is read even when no history row names its
     * account (clearing the history keeps the positions:
     * `clearRecentlyViewed` deletes history rows only, and Films keeps
     * showing « VU »).
     */
    readWatchedPositions(playlistIds: Iterable<string>): void {
        this.watchedPositionAccounts.set(new Set(playlistIds));
        void this.reloadUnreadPositions();
    }

    /**
     * One bulk IPC per shown account the history's load did not read —
     * none at all in the common case (every shown account has a history),
     * and nothing before that load lands: it calls this again as it ends.
     * The latest reload wins, as the history's does.
     */
    private async reloadUnreadPositions(): Promise<void> {
        const generation = ++this.unreadPositionsLoadGeneration;
        const alreadyRead = this.playbackPositionPlaylistIds();
        if (!alreadyRead) {
            return;
        }
        const unread = dashboardUnreadPositionPlaylists(
            this.watchedPositionAccounts(),
            alreadyRead
        );
        if (
            unread.length === 0 &&
            this.unreadPlaybackPositionMaps().byContent.size === 0
        ) {
            return;
        }
        const maps =
            unread.length === 0
                ? emptyDashboardPlaybackPositionMaps()
                : await loadDashboardPlaybackPositions(
                      this.playbackPositions,
                      unread
                  );
        if (generation === this.unreadPositionsLoadGeneration) {
            this.unreadPlaybackPositionMaps.set(maps);
        }
    }

    readonly stalkerGlobalFavorites = computed<DashboardFavoriteItem[]>(() => {
        this.languageTick();
        return buildStalkerFavoriteItems(
            this.playlists().map((playlist) =>
                this.stalkerMetadata.project(playlist)
            ),
            this.translateText('WORKSPACE.DASHBOARD.STALKER_PORTAL')
        );
    });

    readonly globalFavoriteItems = computed(() =>
        withoutForeignLanguageTitles(
            [
                ...keepPresentSources(
                    this.xtreamGlobalFavorites(),
                    this.presentSources()
                ),
                ...keepPresentSources(
                    this.m3uGlobalFavorites(),
                    this.presentSources()
                ),
                ...this.stalkerGlobalFavorites(),
            ].sort((a, b) => toTimestamp(b.added_at) - toTimestamp(a.added_at)),
            this.frenchContentOnly(),
            (item) => item.title,
            this.isHeardFrench
        ).slice(0, 200)
    );

    private readonly recentPlaylistActivityTimestamps = computed(() => {
        const timestamps = new Map<string, number>();

        for (const item of this.allGlobalRecentItems().slice(0, 200)) {
            const viewedAt = toDateTimestamp(item.viewed_at);
            const current = timestamps.get(item.playlist_id) ?? 0;

            if (viewedAt > current) {
                timestamps.set(item.playlist_id, viewedAt);
            }
        }

        return timestamps;
    });

    constructor() {
        const refreshHistory = () => void this.reloadGlobalRecentItems();
        window.addEventListener('iptvnator-history-changed', refreshHistory);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener(
                'iptvnator-history-changed',
                refreshHistory
            )
        );
        // C277 b1: the other device's « Retirer de ton accueil », brought by
        // the sync, leaves this Home at once; marks of before become shared.
        inject(DestroyRef).onDestroy(
            observeHomeHiddenMarks(window, (marks) =>
                this.homeHiddenMarks.set(marks)
            )
        );
        effect(() => {
            const history = this.allGlobalRecentItems();
            untracked(() => {
                if (!this.homeHiddenMarks().local.size) return;
                const shared = shareOldHomeHiddenMarks(history);
                if (shared) this.homeHiddenMarks.set(shared);
            });
        });
        const refreshFavorites = () => {
            this.favoritesReload = this.reloadGlobalFavorites();
        };
        window.addEventListener(
            'iptvnator-favorites-changed',
            refreshFavorites
        );
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener(
                'iptvnator-favorites-changed',
                refreshFavorites
            )
        );
        inject(DestroyRef).onDestroy(
            observeActivityChanges(() => {
                void this.reloadPlaybackPositions().catch(() => undefined);
            })
        );
        effect(() => {
            this.playlistFavoritesReloadKey();
            if (
                !this.playlistsLoaded() ||
                !this.favoritesAutoRefreshEnabled()
            ) {
                return;
            }

            void this.reloadPlaylistBackedGlobalFavorites();
        });

        // 3B-SUPPR-COMPTE-RAILS: a deleted account's rows held places in the
        // lists read with a limit (the newest titles, the history); once it
        // is gone, they are read again and the other accounts fill them.
        const removals = inject(ActionsSubject, { optional: true })?.subscribe(
            (action) => {
                if (
                    action.type ===
                    PlaylistActions.playlistRemovalCommitted.type
                ) {
                    this.readAgainAfterRemoval();
                }
            }
        );
        inject(DestroyRef).onDestroy(() => removals?.unsubscribe());

        effect(() => {
            this.playlistsLoaded();
            this.finishInitialGlobalRecentLoadIfReady();
            this.finishInitialGlobalFavoritesLoadIfReady();
        });

        // Before the inventory has loaded "no Xtream playlists" is not known
        // yet; settling here would end the first load before it started.
        effect(() => {
            if (!this.playlistsLoaded() || this.hasXtreamPlaylists()) {
                return;
            }

            this.setXtreamRecentlyAdded(null);
            this.xtreamRecentlyAddedLoadingState.set(false);
            this.xtreamRecentlyAddedLoadedState.set(true);
        });
    }

    readonly stats = computed(() => {
        const items = this.playlists();
        return {
            total: items.length,
            xtream: items.filter((item) => !!item.serverUrl).length,
            stalker: items.filter((item) => !!item.macAddress).length,
            m3u: items.filter((item) => !item.serverUrl && !item.macAddress)
                .length,
        };
    });

    readonly recentPlaylists = computed(() =>
        [...this.playlists()]
            .sort((a, b) => {
                const activityDelta =
                    this.getPlaylistActivityTimestamp(b) -
                    this.getPlaylistActivityTimestamp(a);
                if (activityDelta !== 0) {
                    return activityDelta;
                }

                const metadataDelta =
                    this.getRecentTimestamp(b) - this.getRecentTimestamp(a);
                if (metadataDelta !== 0) {
                    return metadataDelta;
                }

                return a._id.localeCompare(b._id);
            })
            .slice(0, 12)
    );

    async reloadGlobalRecentItems(): Promise<void> {
        if (!this.globalRecentLoaded()) {
            this.globalRecentLoadingState.set(true);
        }

        if (!this.hasPortalActivityStorage) {
            try {
                const recentItems = await this.loadPwaXtreamGlobalRecentItems();
                this.xtreamGlobalRecentItems.set(recentItems);
            } catch (err) {
                console.warn(
                    '[DashboardData] Failed to reload PWA recent items',
                    err
                );
            } finally {
                this.globalRecentDbLoadedState.set(true);
                this.finishInitialGlobalRecentLoadIfReady();
            }
            return;
        }

        try {
            const recentItems = await this.dbService.getGlobalRecentlyViewed();
            const normalized = recentItems.map((item) =>
                mapDbRecentToItem(item)
            );
            this.xtreamGlobalRecentItems.set(normalized);
        } catch (err) {
            console.warn(
                '[DashboardData] Failed to reload global recent items',
                err
            );
            this.xtreamGlobalRecentItems.set([]);
        } finally {
            this.globalRecentDbLoadedState.set(true);
            this.finishInitialGlobalRecentLoadIfReady();
        }
    }

    async reloadGlobalFavorites(): Promise<void> {
        if (!this.globalFavoritesLoaded()) {
            this.globalFavoritesLoadingState.set(true);
            this.xtreamGlobalFavoritesLoadedState.set(false);
            this.playlistBackedGlobalFavoritesLoadedState.set(false);
        }

        const xtreamReload = this.reloadXtreamGlobalFavorites().finally(() => {
            this.xtreamGlobalFavoritesLoadedState.set(true);
            this.finishInitialGlobalFavoritesLoadIfReady();
        });
        const m3uReload = this.reloadPlaylistBackedGlobalFavorites();

        await Promise.all([xtreamReload, m3uReload]);
        if (
            this.playlistsLoaded() &&
            !this.playlistBackedGlobalFavoritesLoadedState()
        ) {
            await this.reloadPlaylistBackedGlobalFavorites();
        }
        this.finishInitialGlobalFavoritesLoadIfReady();
        this.favoritesAutoRefreshEnabled.set(true);
    }

    async getGlobalRecentlyAddedItems(
        kind: DashboardRecentlyAddedFilterKind,
        limit = 200
    ): Promise<DashboardRecentlyAddedItem[]> {
        if (!this.hasPortalActivityStorage) {
            return [];
        }

        const items = await this.dbService.getGlobalRecentlyAdded(kind, limit);
        return items
            .map((item) => mapDbRecentlyAddedToItem(item))
            .sort((a, b) => toTimestamp(b.added_at) - toTimestamp(a.added_at));
    }

    /** The rails' limit of the last read of the newest titles. */
    private recentlyAddedLimit = 20;

    /** Only what the home page already loaded is read again. */
    private readAgainAfterRemoval(): void {
        if (this.globalRecentLoaded()) {
            void this.reloadGlobalRecentItems();
        }
        if (this.globalFavoritesLoaded()) {
            void this.reloadGlobalFavorites();
        }
        if (this.xtreamRecentlyAddedLoaded() && this.hasXtreamPlaylists()) {
            void this.reloadXtreamRecentlyAddedItems(this.recentlyAddedLimit);
        }
    }

    async reloadXtreamRecentlyAddedItems(limit = 20): Promise<void> {
        this.recentlyAddedLimit = limit;
        if (!this.xtreamRecentlyAddedLoaded()) {
            this.xtreamRecentlyAddedLoadingState.set(true);
        }

        if (!this.hasPortalActivityStorage) {
            this.setXtreamRecentlyAdded(await this.readPcRecentlyAdded(limit));
            this.xtreamRecentlyAddedLoadingState.set(false);
            this.xtreamRecentlyAddedLoadedState.set(true);
            return;
        }

        try {
            // Films and series asked for apart: the 'all' query already ran
            // these same two SQL reads inside the database, then merged them.
            const [movieRows, seriesRows] = await Promise.all([
                this.dbService.getGlobalRecentlyAdded('vod', limit, 'xtream'),
                this.dbService.getGlobalRecentlyAdded(
                    'series',
                    limit,
                    'xtream'
                ),
            ]);
            this.setXtreamRecentlyAdded(
                splitDashboardRecentlyAdded(movieRows, seriesRows)
            );
        } catch (err) {
            console.warn(
                '[DashboardData] Failed to reload Xtream recently added items',
                err
            );
            this.setXtreamRecentlyAdded(null);
        } finally {
            this.xtreamRecentlyAddedLoadingState.set(false);
            this.xtreamRecentlyAddedLoadedState.set(true);
        }
    }

    /**
     * 3R-TEL-ACCUEIL-NOUVEAUTES-F5 (Hugo, 10 Dec 2026 at 14:52: « j'ai pas
     * nouvelle série, nouveau film comme sur le PC »): the phone has no
     * database; it reads the newest its PC's Home reads — or, in the phone
     * app without a PC, the provider's lists' (3.42) —, under its own
     * « French only » box. None — a plain web page, the PC away or nothing
     * put yet —: no rows, as before.
     */
    private async readPcRecentlyAdded(
        limit: number
    ): Promise<DashboardRecentlyAddedLists | null> {
        try {
            const lists = await this.xtreamDataSource.getPcRecentlyAdded?.(
                this.frenchContentOnly()
            );
            if (!lists) return null;
            const rows = (list: readonly unknown[]) =>
                list.slice(0, limit) as GlobalRecentlyAddedItem[];
            return splitDashboardRecentlyAdded(
                rows(lists.movies),
                rows(lists.series)
            );
        } catch {
            return null;
        }
    }

    private setXtreamRecentlyAdded(
        lists: DashboardRecentlyAddedLists | null
    ): void {
        this.xtreamRecentlyAddedMoviesState.set(lists?.movies ?? []);
        this.xtreamRecentlyAddedSeriesState.set(lists?.series ?? []);
    }

    private async reloadXtreamGlobalFavorites(): Promise<void> {
        if (!this.hasPortalActivityStorage) {
            const favorites = await this.loadPwaXtreamGlobalFavorites();
            this.xtreamGlobalFavorites.set(favorites);
            return;
        }

        try {
            const stamp = this.seenFavorites.stamp();
            const favorites = await this.dbService.getAllGlobalFavorites();
            this.seenFavorites.keepAll(
                this.getXtreamPlaylists().map((playlist) => playlist._id),
                favorites,
                stamp
            );
            const normalized = favorites.map((item) =>
                mapDbFavoriteToItem(item)
            );
            this.xtreamGlobalFavorites.set(normalized);
        } catch (err) {
            console.warn(
                '[DashboardData] Failed to reload global favorites',
                err
            );
            this.xtreamGlobalFavorites.set([]);
        }
    }

    private async loadPwaXtreamGlobalRecentItems(): Promise<
        GlobalRecentItem[]
    > {
        const nested = await Promise.all(
            this.getXtreamPlaylists().map(async (playlist) => {
                const rows = await this.xtreamDataSource.getRecentItems(
                    playlist._id
                );
                return rows.map((item) =>
                    this.mapPwaXtreamRecentItem(item, playlist)
                );
            })
        );
        return nested.reduce<GlobalRecentItem[]>(
            (items, playlistItems) => items.concat(playlistItems),
            []
        );
    }

    private async loadPwaXtreamGlobalFavorites(): Promise<
        DashboardFavoriteItem[]
    > {
        const nested = await Promise.all(
            this.getXtreamPlaylists().map(async (playlist) => {
                const rows = await this.xtreamDataSource.getFavorites(
                    playlist._id
                );
                return rows.map((item) =>
                    this.mapPwaXtreamFavoriteItem(item, playlist)
                );
            })
        );
        return nested.reduce<DashboardFavoriteItem[]>(
            (items, playlistItems) => items.concat(playlistItems),
            []
        );
    }

    private getXtreamPlaylists(): PlaylistMeta[] {
        return this.playlists().filter(
            (playlist) => !!playlist.serverUrl && !playlist.macAddress
        );
    }

    private mapPwaXtreamRecentItem(
        item: XtreamRecentItem,
        playlist: PlaylistMeta
    ): GlobalRecentItem {
        return {
            id: item.id ?? `recent:${item.type}:${item.xtream_id}`,
            title: item.title,
            catalogStatus: item.catalog_status,
            type: this.normalizeXtreamActivityType(item.type),
            playlist_id: playlist._id,
            playlist_name: playlist.title || 'Xtream',
            viewed_at: item.viewed_at ?? '',
            category_id: item.category_id,
            xtream_id: item.xtream_id,
            poster_url: item.poster_url,
            backdrop_url: item.backdrop_url ?? undefined,
            ...readContentTmdbIdentity(item),
            source: 'xtream',
        };
    }

    private mapPwaXtreamFavoriteItem(
        item: import('@iptvnator/portal/xtream/data-access').XtreamFavoriteItem,
        playlist: PlaylistMeta
    ): DashboardFavoriteItem {
        return {
            id:
                item.id ??
                `favorite:${item.favorite_id ?? `${this.normalizeXtreamActivityType(item.type)}:${item.xtream_id}`}`,
            favorite_id: item.favorite_id,
            catalogStatus: item.catalog_status,
            title: item.title,
            type: this.normalizeXtreamActivityType(item.type),
            playlist_id: playlist._id,
            playlist_name: playlist.title || 'Xtream',
            added_at: item.added_at || item.added || new Date(0).toISOString(),
            category_id: item.category_id ?? '',
            xtream_id: item.xtream_id,
            poster_url: item.poster_url,
            backdrop_url: item.backdrop_url ?? undefined,
            source: 'xtream',
        };
    }

    private normalizeXtreamActivityType(type: string): PortalActivityType {
        if (type === 'live' || type === 'series') {
            return type;
        }
        return 'movie';
    }

    private async reloadPlaylistBackedGlobalFavorites(): Promise<void> {
        const loaded = await this.refreshPlaylistBackedGlobalFavorites();
        if (!loaded) {
            return;
        }

        this.playlistBackedGlobalFavoritesLoadedState.set(true);
        this.finishInitialGlobalFavoritesLoadIfReady();
    }

    private async refreshPlaylistBackedGlobalFavorites(): Promise<boolean> {
        if (!this.playlistsLoaded()) {
            return false;
        }

        await this.reloadM3uGlobalFavorites();
        return true;
    }

    private async reloadM3uGlobalFavorites(): Promise<void> {
        const m3uPlaylists = this.playlists().filter(
            (playlist) =>
                !playlist.serverUrl &&
                !playlist.macAddress &&
                Array.isArray(playlist.favorites) &&
                playlist.favorites.some(
                    (favorite): favorite is string =>
                        typeof favorite === 'string' &&
                        favorite.trim().length > 0
                )
        );

        const validIds = new Set(m3uPlaylists.map((p) => p._id));

        // Drop entries for M3U playlists no longer in the eligible set
        // (removed playlists or playlists whose favorites were cleared).
        this.m3uPlaylistFavoritesMap.update((prev) => {
            let next: Map<string, DashboardFavoriteItem[]> | null = null;
            for (const id of prev.keys()) {
                if (!validIds.has(id)) {
                    next ??= new Map(prev);
                    next.delete(id);
                }
            }
            return next ?? prev;
        });
        for (const id of Array.from(this.m3uFavoritesCache.keys())) {
            if (!validIds.has(id)) {
                this.m3uFavoritesCache.delete(id);
            }
        }

        if (m3uPlaylists.length === 0) {
            return;
        }

        // Stream per-playlist results into the map as each load resolves.
        // The favorites rail re-renders incrementally — a slow playlist no
        // longer pins the rest behind a Promise.all on the slowest one.
        await Promise.all(
            m3uPlaylists.map(async (playlist) => {
                let items: DashboardFavoriteItem[];
                try {
                    items = await this.loadM3uPlaylistFavorites(playlist);
                } catch (err) {
                    console.warn(
                        '[DashboardData] Failed to load M3U favorites for playlist',
                        playlist._id,
                        err
                    );
                    items = [];
                }

                this.m3uPlaylistFavoritesMap.update((prev) => {
                    const next = new Map(prev);
                    next.set(playlist._id, items);
                    return next;
                });
            })
        );
    }

    private finishInitialGlobalFavoritesLoadIfReady(): void {
        if (
            !this.playlistsLoaded() ||
            !this.xtreamGlobalFavoritesLoadedState() ||
            !this.playlistBackedGlobalFavoritesLoadedState()
        ) {
            return;
        }

        this.globalFavoritesLoadedState.set(true);
        this.globalFavoritesLoadingState.set(false);
    }

    private finishInitialGlobalRecentLoadIfReady(): void {
        if (!this.playlistsLoaded() || !this.globalRecentDbLoadedState()) {
            return;
        }

        this.globalRecentLoadedState.set(true);
        this.globalRecentLoadingState.set(false);
    }

    getRecentItemLink(item: GlobalRecentItem): string[] {
        return getRecentItemLinkUtil(item);
    }

    getRecentItemNavigationState(
        item: GlobalRecentItem
    ): WorkspaceNavigationTarget['state'] {
        return getRecentItemNavigationStateUtil(
            item,
            this.getPlaybackPositionForItem(item)
        );
    }

    getRecentItemDetailNavigationState(
        item: GlobalRecentItem
    ): WorkspaceNavigationTarget['state'] {
        return getRecentItemDetailNavigationStateUtil(
            item,
            this.getPlaybackPositionForItem(item)
        );
    }

    getRecentItemResumeNavigation(
        item: GlobalRecentItem
    ): WorkspaceNavigationTarget | null {
        return getRecentItemResumeNavigationUtil(
            item,
            this.getPlaybackPositionForItem(item)
        );
    }

    /**
     * Mark the item's tracked position as fully watched by maxing out the
     * existing row. Reusing the stored row keeps the provider-specific
     * identity fields (Stalker scoped episode ids included) intact; without
     * a row or a known duration there is nothing truthful to write, so the
     * action reports false and the caller hides/ignores it. Uses the strict
     * save boundary and rethrows persistence failures — the non-strict save
     * swallows them, and reloading an unchanged position while reporting
     * success would silently lie to the user.
     *
     * The row changes at the click (5-ACCUEIL-VU-AU-CLIC-F4: the database
     * may be busy for seconds): a movie leaves « Reprendre », a series goes
     * on with its next episode; a refused write gives the card back.
     */
    async markRecentItemWatched(item: GlobalRecentItem): Promise<boolean> {
        const position = this.getPlaybackPositionForItem(item);
        if (!position?.durationSeconds || position.durationSeconds <= 0) {
            return false;
        }

        const clicked: ClickedPlaybackPosition = {
            playlistId: item.playlist_id,
            position: {
                ...position,
                positionSeconds: position.durationSeconds,
                activitySessionId: undefined,
                activityAction: 'mark-watched',
                updatedAt: new Date().toISOString(),
            },
        };
        this.clickedPositions.update((rows) => [...rows, clicked]);
        try {
            await this.playbackPositions.savePlaybackPositionOrThrow(
                clicked.playlistId,
                clicked.position
            );
            // Written: it stays while the positions are read again.
            this.readPositionMaps.update((maps) =>
                withDashboardPlaybackPosition(maps, clicked)
            );
        } finally {
            this.clickedPositions.update((rows) =>
                rows.filter((row) => row !== clicked)
            );
        }
        await this.reloadPlaybackPositions();
        return true;
    }

    /**
     * « Tout retirer » (the old Aurora's, `accueil.md` 602-603): the rows
     * leave the Home page at once, before their marks are written
     * (`hideHeldGlobalRecentItems`); `releaseGlobalRecentItems` gives each
     * back untouched: its place, its date, its position.
     */
    holdGlobalRecentItems(items: readonly GlobalRecentItem[]): void {
        this.heldRecentKeys.update((held) => {
            const next = new Set(held);
            for (const item of items) next.add(heldRecentKey(item));
            return next;
        });
    }

    /** The held rows come back as they were. */
    releaseGlobalRecentItems(items: readonly GlobalRecentItem[]): void {
        this.heldRecentKeys.update((held) => {
            const next = new Set(held);
            for (const item of items) next.delete(heldRecentKey(item));
            return next;
        });
    }

    /**
     * « Retirer », written at once — C346 a (Hugo, 4 Dec 2026 at 02:54:
     * « Instantané + Annuler »): the other device's Home follows within
     * seconds, no more after the 10 s of « Annuler ». The held rows still
     * at their date in the history read again stay off the Home page, here
     * and across launches, and the history keeps every one of them — C137 b
     * (Hugo, 25 Nov 2026 at 15:52), the old Aurora's « Vider » (D1335:
     * `masquer(…, 'accueil')`, nothing erased). One watched again meanwhile
     * has a new date, and stays; a hidden one comes back once watched again.
     * Answers what « Annuler » takes back (`undoHiddenGlobalRecentItems`). A
     * mark that cannot be saved gives them all back.
     */
    async hideHeldGlobalRecentItems(
        items: readonly GlobalRecentItem[]
    ): Promise<HomeHiddenUndo> {
        try {
            await this.reloadGlobalRecentItems();
            const { store, undo } = marksAfterHiding(
                localStorage.getItem(DASHBOARD_HIDDEN_FROM_HOME_STORAGE_KEY),
                items,
                this.allGlobalRecentItems()
            );
            this.homeHiddenMarks.set(saveHomeHiddenMarks(store));
            return undo;
        } finally {
            this.releaseGlobalRecentItems(items);
        }
    }

    /**
     * « Annuler » (C346 a): the titles « Retirer » hid come back, here and —
     * through the sync, within seconds — on the other device; one that
     * device hid again since stays hidden. Throws when it cannot be saved.
     */
    undoHiddenGlobalRecentItems(undo: HomeHiddenUndo): void {
        this.homeHiddenMarks.set(
            saveHomeHiddenMarks(
                marksAfterUndo(
                    localStorage.getItem(
                        DASHBOARD_HIDDEN_FROM_HOME_STORAGE_KEY
                    ),
                    undo
                )
            )
        );
    }

    /** Throws when the database refuses: the page says so, the card stays. */
    private async removeXtreamRecentEntry(
        item: GlobalRecentItem
    ): Promise<void> {
        if (this.hasPortalActivityStorage) {
            const saved = await this.dbService.removeRecentItem(
                item.id as number,
                item.playlist_id
            );
            if (!saved) throw new Error('The history could not be saved');
            noteCollectionWrite('recent');
        } else {
            await this.xtreamDataSource.removeRecentItem(
                {
                    id: Number(item.id),
                    type: item.type as 'live' | 'movie' | 'series',
                    providerId: Number(item.xtream_id),
                },
                item.playlist_id
            );
        }
    }

    async removeGlobalRecentItem(item: GlobalRecentItem): Promise<void> {
        if (item.source === 'xtream') {
            await this.removeXtreamRecentEntry(item);
            await this.reloadGlobalRecentItems();
            return;
        }

        if (item.source === 'stalker') {
            const updatedPlaylist = await firstValueFrom(
                this.playlistsService.removeFromPortalRecentlyViewed(
                    item.playlist_id,
                    item.stalker_item ?? item.id
                )
            );

            this.store.dispatch(
                PlaylistActions.updatePlaylistMeta({
                    persist: false,
                    playlist: {
                        _id: item.playlist_id,
                        recentlyViewed: updatedPlaylist?.recentlyViewed ?? [],
                    } as unknown as PlaylistMeta,
                }) as any
            );
            return;
        }

        if (item.source === 'm3u') {
            const updatedPlaylist = await firstValueFrom(
                this.playlistsService.removeFromM3uRecentlyViewed(
                    item.playlist_id,
                    String(item.xtream_id ?? item.id)
                )
            );

            this.store.dispatch(
                PlaylistActions.updatePlaylistMeta({
                    persist: false,
                    playlist: {
                        _id: item.playlist_id,
                        recentlyViewed: updatedPlaylist?.recentlyViewed ?? [],
                    } as unknown as PlaylistMeta,
                }) as any
            );
        }
    }

    /**
     * The saved Xtream favorites, one key each: every star of the home page
     * — the showcase's and each poster's (4-7) — reads its state here at
     * once, rather than walking the whole list for every card.
     */
    readonly xtreamFavoriteKeys = computed<ReadonlySet<string>>(() =>
        this.clickedStars.over(
            new Set(this.xtreamGlobalFavorites().map(xtreamFavoriteKey))
        )
    );
    private readonly clickedStars = new ClickedStars();
    private readonly starNotes = inject(ClickedStarNotes);
    /** What the sheets and the pages show of a star before the base answers. */
    private readonly seenFavorites = inject(XtreamSeenFavorites);
    /** The star being written; the next click waits for it. */
    private starWriting: Promise<void> = Promise.resolve();
    private favoritesReload: Promise<void> = Promise.resolve();

    /**
     * Whether an Xtream film or series is among the saved favorites, read
     * from the favorites already loaded (no query): the showcase's star.
     */
    isXtreamFavorite(item: PortalActivityItem): boolean {
        if (item.source !== 'xtream' || item.type === 'live') return false;
        return this.xtreamFavoriteKeys().has(xtreamFavoriteKey(item));
    }

    /**
     * The showcase's star (the old Aurora's, Hugo's choice C51 A, 17 Nov
     * 2026), written as a detail page's star writes (`withFavorites`
     * toggleFavorite): the catalog row found by the provider's id — the
     * provider's id itself where favorites need no row (the phone) —,
     * its saved status read again, then the same data source call. Every open
     * view hears of the change; this one reloads its favorites on it.
     * Resolves with the new status, or the shown one when nothing could be
     * written, with the detail page's toast. The star itself turns at the
     * click and stays so until the favorites are read again (5-GESTES-F1); a
     * double click gives on then off, never the same write twice. What the
     * star shows is what is written: changed elsewhere since the page read
     * it, a title saved already stays saved.
     */
    async toggleXtreamFavorite(item: PortalActivityItem): Promise<boolean> {
        const shown = this.isXtreamFavorite(item);
        const xtreamId = Number(item.xtream_id);
        const playlistId = item.playlist_id;
        if (
            item.source !== 'xtream' ||
            item.type === 'live' ||
            !playlistId ||
            !Number.isFinite(xtreamId) ||
            xtreamId <= 0
        ) {
            return shown;
        }
        const type = item.type;
        const over = this.clickedStars.click(xtreamFavoriteKey(item), !shown);
        const noted = this.starNotes.note({
            playlistId,
            type,
            xtreamId,
            starred: !shown,
            backdropUrl: item.backdrop_url,
        });
        const previous = this.starWriting;
        let release: () => void = () => undefined;
        this.starWriting = new Promise((resolve) => (release = resolve));
        try {
            await previous;
            const sqlite = this.runtime.supportsXtreamSqliteDataSource;
            const content = await this.xtreamDataSource.getContentByXtreamId(
                xtreamId,
                playlistId,
                type
            );
            const contentId = content?.id ?? (sqlite ? null : xtreamId);
            if (contentId == null) {
                throw new Error('No catalog row for this favorite');
            }
            const target = { id: contentId, providerId: xtreamId, type };
            const saved = await this.xtreamDataSource.isFavorite(
                target,
                playlistId
            );
            if (saved && shown) {
                await this.xtreamDataSource.removeFavorite(target, playlistId);
            } else if (!saved && !shown) {
                await this.xtreamDataSource.addFavorite(
                    target,
                    playlistId,
                    item.backdrop_url
                );
            }
            window.dispatchEvent(new Event('iptvnator-favorites-changed'));
            void this.favoritesReload.finally(over);
            return !shown;
        } catch (err) {
            over();
            console.warn('[DashboardData] Failed to toggle a favorite', err);
            void this.snackBar.open(
                this.translate.instant('PORTALS.FAVORITE_SAVE_FAILED'),
                undefined,
                { duration: 6000 }
            );
            return shown;
        } finally {
            noted();
            release();
        }
    }

    getGlobalFavoriteLink(item: DashboardFavoriteItem): string[] {
        if (isCatalogUnavailable(item)) return ['/workspace/global-favorites'];
        return getGlobalFavoriteLinkUtil(item);
    }

    getGlobalFavoriteNavigationState(
        item: DashboardFavoriteItem
    ): WorkspaceNavigationTarget['state'] {
        if (isCatalogUnavailable(item)) {
            return {
                [COLLECTION_VIEW_STATE_KEY]: {
                    scope: 'all',
                    selectedContentType: item.type,
                },
            };
        }
        return getGlobalFavoriteNavigationStateUtil(item);
    }

    getRecentlyAddedLink(item: DashboardRecentlyAddedItem): string[] {
        return getRecentlyAddedLinkUtil(item);
    }

    getRecentlyAddedNavigationState(
        item: DashboardRecentlyAddedItem
    ): WorkspaceNavigationTarget['state'] {
        return getRecentlyAddedNavigationStateUtil(item);
    }

    private async loadM3uPlaylistFavorites(
        playlistMeta: PlaylistMeta
    ): Promise<DashboardFavoriteItem[]> {
        // Cache fingerprint covers what affects the result: the favorites
        // list itself and the playlist's update timestamp (changes mean
        // channels may have been added/removed by a refresh).
        const fingerprint = this.buildM3uFavoritesFingerprint(playlistMeta);
        const cached = this.m3uFavoritesCache.get(playlistMeta._id);
        if (cached && cached.fingerprint === fingerprint) {
            return cached.items;
        }

        const fastPathItems =
            await this.loadM3uPlaylistFavoritesFromResolvedChannels(
                playlistMeta,
                fingerprint
            );
        if (fastPathItems !== null) {
            return fastPathItems;
        }

        const playlist = (await this.favoriteSync.project(
            await firstValueFrom(
                this.playlistsService.getPlaylistById(playlistMeta._id)
            )
        )) as Playlist & {
            playlist?: {
                items?: Channel[];
            };
        };
        const favorites = Array.isArray(playlist?.favorites)
            ? playlist.favorites.filter(
                  (favorite): favorite is string =>
                      typeof favorite === 'string' && favorite.trim().length > 0
              )
            : [];

        if (favorites.length === 0) {
            this.m3uFavoritesCache.set(playlistMeta._id, {
                fingerprint,
                items: [],
            });
            return [];
        }

        const items: Channel[] = Array.isArray(playlist?.playlist?.items)
            ? (playlist.playlist.items as Channel[])
            : [];
        const fallbackTimestamp =
            this.getM3uFavoriteTimestamp(playlistMeta) ??
            new Date(0).toISOString();
        const favoritePositions = new Map<string, number>();

        favorites.forEach((favorite, index) => {
            if (!favoritePositions.has(favorite)) {
                favoritePositions.set(favorite, index);
            }
        });

        const computedItems = items.reduce<DashboardFavoriteItem[]>(
            (acc, channel) => {
                const channelId = String(channel.id ?? '').trim();
                const channelUrl = String(channel.url ?? '').trim();
                const channelIdFavoritePosition =
                    favoritePositions.get(channelId);
                const channelUrlFavoritePosition =
                    favoritePositions.get(channelUrl);
                const matchedFavoriteId =
                    channelIdFavoritePosition !== undefined &&
                    (channelUrlFavoritePosition === undefined ||
                        channelIdFavoritePosition <= channelUrlFavoritePosition)
                        ? channelId
                        : channelUrlFavoritePosition !== undefined
                          ? channelUrl
                          : null;

                if (!matchedFavoriteId) {
                    return acc;
                }

                acc.push(
                    this.createM3uFavoriteItem(
                        playlistMeta,
                        matchedFavoriteId,
                        channel,
                        fallbackTimestamp
                    )
                );
                return acc;
            },
            []
        );

        this.m3uFavoritesCache.set(playlistMeta._id, {
            fingerprint,
            items: computedItems,
        });
        return computedItems;
    }

    private async loadM3uPlaylistFavoritesFromResolvedChannels(
        playlistMeta: PlaylistMeta,
        fingerprint: string
    ): Promise<DashboardFavoriteItem[] | null> {
        let resolvedChannels: M3uFavoriteChannel[] | null;
        try {
            resolvedChannels = await firstValueFrom(
                this.playlistsService.getM3uFavoriteChannels(playlistMeta._id)
            );
        } catch (err) {
            console.warn(
                '[DashboardData] Failed to load resolved M3U favorites, falling back to full playlist payload',
                err
            );
            return null;
        }

        if (resolvedChannels === null) {
            return null;
        }

        const fallbackTimestamp =
            this.getM3uFavoriteTimestamp(playlistMeta) ??
            new Date(0).toISOString();
        const items = resolvedChannels
            .slice()
            .map((favorite) =>
                this.createM3uFavoriteItem(
                    playlistMeta,
                    favorite.favoriteId,
                    favorite.channel,
                    fallbackTimestamp
                )
            );

        this.m3uFavoritesCache.set(playlistMeta._id, {
            fingerprint,
            items,
        });
        return items;
    }

    private createM3uFavoriteItem(
        playlistMeta: PlaylistMeta,
        favoriteId: string,
        channel: Channel,
        fallbackTimestamp: string
    ): DashboardFavoriteItem {
        const channelId = String(channel.id ?? '').trim();

        return {
            id: favoriteId,
            title:
                channel.name?.trim() ||
                channel.tvg?.name?.trim() ||
                channelId ||
                favoriteId,
            type: 'live',
            playlist_id: playlistMeta._id,
            playlist_name: playlistMeta.title || playlistMeta.filename || 'M3U',
            added_at: fallbackTimestamp,
            category_id: 'live',
            xtream_id: favoriteId,
            poster_url: channel.tvg?.logo || undefined,
            epg_lookup_key:
                channel.tvg?.id?.trim() ||
                channel.tvg?.name?.trim() ||
                channel.name?.trim() ||
                undefined,
            source: 'm3u',
        };
    }

    private buildM3uFavoritesFingerprint(playlist: PlaylistMeta): string {
        // updateDate changes on refresh (channel list may have changed);
        // favorites JSON changes on add/remove. Together they cover every
        // way the result could differ.
        const favoritesPart = JSON.stringify(playlist.favorites ?? []);
        const updatePart = String(
            playlist.updateDate ?? playlist.importDate ?? ''
        );
        return `${updatePart}::${favoritesPart}`;
    }

    private getM3uFavoriteTimestamp(playlist: PlaylistMeta): string | null {
        if (playlist.updateDate) {
            return new Date(playlist.updateDate).toISOString();
        }

        return typeof playlist.importDate === 'string'
            ? playlist.importDate
            : null;
    }

    private getPlaylistActivityTimestamp(item: PlaylistMeta): number {
        return this.recentPlaylistActivityTimestamps().get(item._id) ?? 0;
    }

    private getRecentTimestamp(item: PlaylistMeta): number {
        return toTimestamp(item.updateDate) || toTimestamp(item.importDate);
    }

    private translateText(
        key: string,
        params?: Record<string, string | number>
    ): string {
        return this.translate.instant(key, params);
    }
}
