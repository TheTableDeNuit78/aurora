import {
    DestroyRef,
    ENVIRONMENT_INITIALIZER,
    effect,
    inject,
    Injectable,
    Provider,
    signal,
    untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    PORTAL_SHEET_PREFETCH,
    PortalRailSection,
} from '@iptvnator/portal/shared/util';
import {
    XtreamCachedContentScope,
    PortalStatusType,
    XtreamSheetPrefetch,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { SourceActivityService } from '@iptvnator/services';
import { warmCatalogTitleKeysWhenIdle } from './catalog-title-keys.util';
import {
    toXtreamPlaylistData,
    hasPlaylistConnectionChanges,
    shouldBootstrapXtreamPlaylist,
} from './xtream-route-playlist';

/**
 * Sections whose content comes from the imported catalog, so a cold load
 * of one has to initialize it first.
 *
 * The parameter is a raw URL segment, not a rail section: `actor` has no
 * rail entry, yet it reads the catalog to decide whether a TMDB title is
 * "In your library". Without initialization a direct load of it answers
 * "no" for everything the user owns — a wrong claim rather than a missing
 * one.
 */
function isImportDrivenSection(section: string | null): boolean {
    return (
        section === 'vod' ||
        section === 'live' ||
        section === 'series' ||
        section === 'search' ||
        section === 'actor'
    );
}

function toContentInitBlockReason(
    portalStatus: PortalStatusType
): 'expired' | 'inactive' | 'unavailable' | null {
    switch (portalStatus) {
        case 'expired':
        case 'inactive':
        case 'unavailable':
            return portalStatus;
        default:
            return null;
    }
}

function toCachedContentScope(
    section: string | null
): XtreamCachedContentScope | null {
    switch (section) {
        case 'live':
        case 'vod':
        case 'series':
        case 'search':
            return section;
        // It reads no single content type: it matches TMDB titles against
        // the whole catalog, so it takes the aggregate scope search uses.
        // Without it an expired or offline portal skips hydration and the
        // page answers "not in your library" from an empty catalog.
        case 'actor':
            return 'search';
        default:
            return null;
    }
}

function getXtreamRouteTarget(url: string): {
    playlistId: string | null;
    section: PortalRailSection | null;
} {
    const match = url.match(/^\/workspace\/xtreams\/([^/?]+)(?:\/([^/?]+))?/);

    return {
        playlistId: match?.[1] ?? null,
        section: (match?.[2] as PortalRailSection | undefined) ?? null,
    };
}

function getXtreamRouteCategoryId(
    url: string,
    section: PortalRailSection | null
): number | null {
    if (section !== 'live' && section !== 'vod' && section !== 'series') {
        return null;
    }

    const path = url.split('?')[0] ?? '';
    const segments = path.split('/').filter(Boolean);
    const categorySegment = segments[4];

    if (!categorySegment) {
        return null;
    }

    const categoryId = Number(categorySegment);
    return Number.isNaN(categoryId) ? null : categoryId;
}

function getRoutePath(url: string): string {
    return url.split('?')[0] ?? url;
}

@Injectable()
export class XtreamWorkspaceRouteSession {
    private readonly destroyRef = inject(DestroyRef);
    private readonly playlistContext = inject(PlaylistContextFacade);
    private readonly router = inject(Router);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly activity = inject(SourceActivityService);
    /** Sources this sync loop holds busy, released when the loop settles. */
    private readonly heldSources = new Map<string, () => void>();

    private syncInFlight = false;
    private syncPending = false;
    private lastSyncedRoutePath: string | null = null;
    /** The page just opened waits its turn behind a sync or a busy source. */
    private readonly sectionWaits = signal(false);

    constructor() {
        effect(() => {
            const routeProvider = this.playlistContext.routeProvider();
            const routePlaylistId = this.playlistContext.routePlaylistId();
            const activePlaylist = this.playlistContext.activePlaylist();

            if (
                routeProvider !== 'xtreams' ||
                !routePlaylistId ||
                activePlaylist?._id !== routePlaylistId
            ) {
                return;
            }

            this.scheduleSyncRouteContext();
        });

        this.router.events
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((event) => {
                if (event instanceof NavigationStart) {
                    this.prepareTargetPlaylistLoading(event.url);
                }

                if (event instanceof NavigationEnd) {
                    this.scheduleSyncRouteContext();
                }
            });

        this.scheduleSyncRouteContext();

        // 3R-ONGLET-PENDANT-SYNCHRO-FILMS-SOUS-SERIES-F5 (20 Dec 2026): an
        // account's first load shows its films before its series; « Séries »
        // opened in between kept the films on screen until the load ended,
        // and a film clicked there asked the provider for a series by the
        // film's id (« Impossible de charger ce titre »). The page opened
        // takes its own section at once, its loading state included; what it
        // loads still waits its turn. A section not asked yet ('idle') waits
        // for the load to begin: it would read as an empty list.
        effect(() => {
            if (!this.sectionWaits()) return;
            const states = this.xtreamStore.contentLoadStateByType();
            const storePlaylistId = this.xtreamStore.playlistId();
            untracked(() => {
                const route = getXtreamRouteTarget(this.router.url);
                const section = route.section;
                if (
                    route.playlistId === storePlaylistId &&
                    (section === 'live' ||
                        section === 'vod' ||
                        section === 'series') &&
                    states[section] !== 'idle'
                ) {
                    this.syncRouteState(section);
                }
            });
        });

        // C145 d (26 Nov 2026): the catalogs' titles normalized when idle,
        // so a sheet opened with its TMDB part never waits for its Similar
        // rail to normalize them all (41 ms of its first image, traced).
        effect((onCleanup) => {
            const catalogs = [
                this.xtreamStore.vodStreams(),
                this.xtreamStore.serialStreams(),
            ];
            onCleanup(untracked(() => warmCatalogTitleKeysWhenIdle(catalogs)));
        });
    }

    private prepareTargetPlaylistLoading(url: string): void {
        const target = getXtreamRouteTarget(url);

        if (
            !target.playlistId ||
            target.playlistId === this.xtreamStore.playlistId() ||
            !isImportDrivenSection(target.section)
        ) {
            return;
        }

        this.xtreamStore.prepareContentLoading(
            toCachedContentScope(target.section)
        );
    }

    private scheduleSyncRouteContext(): void {
        this.holdRoutedSource();
        // Told at once, a load on its way included: it fills the open page
        // first (idea 111), and a retry asks for that page's lists.
        this.xtreamStore.setOpenScope(
            toCachedContentScope(getXtreamRouteTarget(this.router.url).section)
        );
        if (this.syncInFlight) {
            this.syncPending = true;
            this.sectionWaits.set(true);
            return;
        }

        this.syncInFlight = true;

        void (async () => {
            try {
                do {
                    this.syncPending = false;
                    await this.syncRouteContext();
                } while (this.syncPending);
            } finally {
                this.syncInFlight = false;
                this.xtreamStore.releaseWarmContentPrefetch();
                // C145 d1: after the catalog, the sheets kept on disk.
                this.xtreamStore.restoreKeptSheets();
                this.heldSources.forEach((release) => release());
                this.heldSources.clear();
            }
        })();
    }

    /**
     * Holds the routed source busy from the moment its route is reached
     * until the sync, and the import it awaits, settle. An Xtream refresh
     * releases its own hold when its navigation ends, and this one is taken
     * on that NavigationEnd, so removal never sees the source idle between
     * the catalog delete and the re-import.
     */
    private holdRoutedSource(): void {
        const playlistId = getXtreamRouteTarget(this.router.url).playlistId;
        if (playlistId && !this.heldSources.has(playlistId)) {
            this.heldSources.set(playlistId, this.activity.begin([playlistId]));
        }
    }

    private async syncRouteContext(): Promise<void> {
        const url = this.router.url;
        const targetId = getXtreamRouteTarget(url).playlistId;
        // Shared metadata can publish during an edit-time scan. Keep our own
        // cleanup hold, but wait before resetting the store or reading a cache
        // whose importing marker still belongs to that live scan.
        if (targetId && untracked(() => this.activity.isBusy(targetId, 1))) {
            this.sectionWaits.set(true);
            const { waitForSourceIdle } =
                await import('./xtream-route-activity-idle');
            await waitForSourceIdle(this.activity, targetId, 1);
        }
        if (this.destroyRef.destroyed || this.router.url !== url) return;
        // Read the latest playlist after waiting; navigation queues a new pass.
        const routeContext = this.playlistContext.syncFromUrl(this.router.url);
        const playlistId =
            routeContext.provider === 'xtreams'
                ? routeContext.playlistId
                : null;
        const routeSection =
            routeContext.provider === 'xtreams' ? routeContext.section : null;
        const routePlaylist =
            routeContext.provider === 'xtreams'
                ? toXtreamPlaylistData(this.playlistContext.activePlaylist())
                : null;
        const storePlaylistId = this.xtreamStore.playlistId();
        const currentPlaylist = this.xtreamStore.currentPlaylist();
        const shouldBootstrapPlaylist = shouldBootstrapXtreamPlaylist(
            playlistId,
            routePlaylist,
            storePlaylistId,
            currentPlaylist
        );
        if (
            !shouldBootstrapPlaylist &&
            currentPlaylist &&
            routePlaylist &&
            (currentPlaylist.name !== routePlaylist.name ||
                currentPlaylist.title !== routePlaylist.title)
        ) {
            this.xtreamStore.setCurrentPlaylist({
                ...currentPlaylist,
                name: routePlaylist.name,
                title: routePlaylist.title,
            });
        }
        const cacheScope = toCachedContentScope(routeSection);
        let portalStatus = this.xtreamStore.portalStatus();
        let didBootstrapPlaylist = false;
        let canUseCachedContent = false;
        let section = routeSection;

        if (playlistId && shouldBootstrapPlaylist) {
            this.xtreamStore.resetStore(playlistId);
            didBootstrapPlaylist = true;

            this.xtreamStore.setCurrentPlaylist(routePlaylist);
            this.xtreamStore.reconcilePendingRestoreBlock();
            section = this.syncRouteState(routeSection);
            if (isImportDrivenSection(section)) {
                this.xtreamStore.prepareContentLoading(cacheScope);
            }

            // 5-COMPTE-1RE-PAGE-SANS-ATTENDRE-LA-BASE-F7: the route already
            // knows how to reach the account. Its row is read beside what the
            // page waits for, no longer before.
            const row = this.xtreamStore.fetchXtreamPlaylist();
            if (routePlaylist?.id !== playlistId) await row;
            // A warm catalog is read from the database while the provider
            // answers (≈165 ms on Hugo's profile, fenêtre 4, 21 nov. 2026),
            // and the open page's own shows as soon as it is read
            // (5-FILMS-F3); the path chosen below takes the other reads.
            [portalStatus] = await Promise.all([
                this.xtreamStore.checkPortalStatus(),
                isImportDrivenSection(section) && cacheScope
                    ? this.xtreamStore
                          .prefetchWarmContent(cacheScope)
                          .then(() => this.xtreamStore.publishWarmContent())
                          .catch(() => undefined)
                    : undefined,
                row,
            ]);
            // The row names another connection: that one is asked.
            if (
                hasPlaylistConnectionChanges(
                    this.xtreamStore.currentPlaylist(),
                    routePlaylist
                )
            ) {
                portalStatus = await this.xtreamStore.checkPortalStatus();
            }
            canUseCachedContent =
                portalStatus !== 'active' && cacheScope
                    ? this.xtreamStore.isCachedContentScopeReady(cacheScope) ||
                      (await this.xtreamStore.hasUsableOfflineCache(cacheScope))
                    : false;
            const nextBlockReason = canUseCachedContent
                ? null
                : toContentInitBlockReason(portalStatus);
            const currentBlockReason =
                this.xtreamStore.contentInitBlockReason();

            if (
                nextBlockReason !== null ||
                currentBlockReason !== 'cancelled'
            ) {
                this.xtreamStore.setContentInitBlockReason(nextBlockReason);
            }
        }

        if (!didBootstrapPlaylist) {
            section = this.syncRouteState(routeSection);
        }

        if (portalStatus !== 'active' && !canUseCachedContent && cacheScope) {
            canUseCachedContent =
                this.xtreamStore.isCachedContentScopeReady(cacheScope) ||
                (await this.xtreamStore.hasUsableOfflineCache(cacheScope));
        }

        if (
            isImportDrivenSection(section) &&
            portalStatus !== 'active' &&
            !canUseCachedContent
        ) {
            return;
        }

        await this.initializeCurrentSectionContent(
            section,
            didBootstrapPlaylist,
            canUseCachedContent,
            cacheScope
        );
    }

    private syncRouteState(
        section: PortalRailSection | null
    ): PortalRailSection | null {
        this.sectionWaits.set(false);
        if (!section) {
            return null;
        }

        const routePath = getRoutePath(this.router.url);
        const isQueryOnlyNavigation = this.lastSyncedRoutePath === routePath;
        this.lastSyncedRoutePath = routePath;

        if (section === 'vod' || section === 'live' || section === 'series') {
            this.xtreamStore.setSelectedContentType(section);
        }

        const routeCategoryId = getXtreamRouteCategoryId(
            this.router.url,
            section
        );
        if (
            section === 'live' &&
            routeCategoryId === null &&
            isQueryOnlyNavigation
        ) {
            return section;
        }

        this.xtreamStore.setSelectedCategory(routeCategoryId);

        return section;
    }

    private async initializeCurrentSectionContent(
        section: PortalRailSection | null,
        didBootstrapPlaylist: boolean,
        canUseCachedContent: boolean,
        cacheScope: XtreamCachedContentScope | null
    ): Promise<void> {
        const playlist = this.xtreamStore.currentPlaylist();
        const playlistId = this.xtreamStore.playlistId();

        if (!playlist || playlist.id !== playlistId) {
            return;
        }

        if (isImportDrivenSection(section) && canUseCachedContent) {
            // A page shown before the status is ready but not initialized:
            // its hydration, which reads nothing again, says so. Only when the
            // account opens: later, a ready page beside a failed one keeps the
            // error that asks the other again once the network is back.
            if (
                cacheScope &&
                (!this.xtreamStore.isCachedContentScopeReady(cacheScope) ||
                    (didBootstrapPlaylist &&
                        !this.xtreamStore.isContentInitialized()))
            ) {
                await this.xtreamStore.hydrateCachedContent(cacheScope);
            }
            return;
        }

        const sectionLoadState =
            section === 'live' || section === 'vod' || section === 'series'
                ? this.xtreamStore.contentLoadStateByType()[section]
                : null;

        if (
            isImportDrivenSection(section) &&
            (didBootstrapPlaylist ||
                !this.xtreamStore.isContentInitialized() ||
                sectionLoadState !== 'ready')
        ) {
            await this.xtreamStore.initializeContent();
        }
    }
}

export function provideXtreamWorkspaceRouteSession(): Provider[] {
    return [
        XtreamWorkspaceRouteSession,
        // C145 d2: every card of the Xtream workspace asks its sheet ahead.
        { provide: PORTAL_SHEET_PREFETCH, useExisting: XtreamSheetPrefetch },
        {
            provide: ENVIRONMENT_INITIALIZER,
            multi: true,
            useValue: () => {
                inject(XtreamWorkspaceRouteSession);
            },
        },
    ];
}
