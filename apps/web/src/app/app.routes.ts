import { inject, Injector, type Type } from '@angular/core';
import { Router, Routes } from '@angular/router';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import {
    CATALOG_SHOWCASE,
    type CatalogShowcaseLoader,
} from '@iptvnator/portal/shared/util/tokens';
import {
    BAR_PAGE_AHEAD,
    type BarPageAhead,
    TOUCH_PHONE_MEDIA,
    WORKSPACE_KEEP_SCROLL_ON_BACK,
    WorkspaceStartupPreferencesService,
} from '@iptvnator/workspace/shell/util';
import { settingsUnsavedChangesGuard } from './settings/settings-unsaved-changes.guard';

// The workspace activates only once the settings are known.
const settingsReadyResolver = async () => {
    await inject(SettingsStore).loadSettings();
};

/** The phone app, on a phone or a tablet: its own page says so. */
const inPhoneApp = () => 'AuroraPhone' in window;

const workspaceEntryRedirect = async () =>
    inject(WorkspaceStartupPreferencesService).resolveInitialWorkspacePath();

const dashboardAccessGuard = async () => {
    const startupPreferences = inject(WorkspaceStartupPreferencesService);
    const router = inject(Router);
    const redirectPath = await startupPreferences.resolveDashboardPath();

    return redirectPath === '/workspace/dashboard'
        ? true
        : router.parseUrl(redirectPath);
};

/**
 * Films opens on the home page's showcase, as the old Aurora's did
 * (`CATALOG_SHOWCASE`): its code, loaded only when Films opens, from the
 * home page's chunk. Its titles come from the catalogue database, which only
 * the desktop app keeps, or from the account's store (`phone`) in the phone
 * app at any width — a tablet showed one title where the home page has five
 * (Hugo, 30 Dec 2026, #3303) — and on a phone held upright (T-CATALOGUE-A,
 * Hugo, 7 Dec 2026 at 19:53, #2170: « fait les autres ecrans de telephone »):
 * elsewhere — a PC's browser — the page keeps its featured title.
 * Once loaded it is kept (`loaded`): the shell warms it after the first page
 * has rendered, so Films shows it from its first render (R1).
 */
export function resolveCatalogShowcase(
    runtime: Pick<RuntimeCapabilitiesService, 'supportsPortalActivityStorage'>,
    phone = false
): CatalogShowcaseLoader | null {
    if (!runtime.supportsPortalActivityStorage && !phone) {
        return null;
    }
    let loaded: Type<unknown> | null = null;
    const load = () =>
        import('@iptvnator/workspace/dashboard/feature').then(
            (c) => (loaded = c.CatalogHeroComponent)
        );
    return Object.assign(load, { loaded: () => loaded });
}

/**
 * Favoris and Historique, read as the pointer reaches their tab
 * (`GlobalCollectionAhead`): that code and the page's own load then, not as the
 * app starts. The desktop app only: elsewhere no base of this PC answers.
 */
export function resolveBarPageAhead(
    runtime: Pick<RuntimeCapabilitiesService, 'supportsPortalActivityStorage'>,
    injector: Injector
): (page: BarPageAhead) => void {
    // What fails here is asked again by the click.
    const unheard = () => undefined;
    if (!runtime.supportsPortalActivityStorage) return unheard;
    return (page) => {
        if (page === 'catalog') {
            import('./catalog-tab-ahead')
                .then((c) => injector.get(c.CatalogTabAhead).ask())
                .catch(unheard);
            return;
        }
        import('./global-collection-route.component').catch(unheard);
        import('./global-collection-ahead')
            .then((c) => injector.get(c.GlobalCollectionAhead).ask(page))
            .catch(unheard);
    };
}

export const routes: Routes = [
    {
        path: '',
        pathMatch: 'full',
        redirectTo: 'workspace',
    },
    {
        path: 'workspace',
        providers: [
            {
                provide: CATALOG_SHOWCASE,
                // Asked once, as the workspace opens.
                useFactory: () =>
                    resolveCatalogShowcase(
                        inject(RuntimeCapabilitiesService),
                        inPhoneApp() ||
                            (typeof globalThis.matchMedia === 'function' &&
                                globalThis.matchMedia(TOUCH_PHONE_MEDIA)
                                    .matches)
                    ),
            },
            {
                provide: BAR_PAGE_AHEAD,
                useFactory: () =>
                    resolveBarPageAhead(
                        inject(RuntimeCapabilitiesService),
                        inject(Injector)
                    ),
            },
        ],
        resolve: {
            settingsReady: settingsReadyResolver,
        },
        loadComponent: () =>
            import('@iptvnator/workspace/shell/feature').then(
                (c) => c.WorkspaceShellComponent
            ),
        children: [
            {
                path: '',
                pathMatch: 'full',
                redirectTo: workspaceEntryRedirect,
            },
            {
                path: 'dashboard',
                canActivate: [dashboardAccessGuard],
                // Back from a detail: the page and its rails where they were
                // left (Hugo, 18 Nov 2026 at 02:13).
                data: { [WORKSPACE_KEEP_SCROLL_ON_BACK]: true },
                loadComponent: () =>
                    import('@iptvnator/workspace/dashboard/feature').then(
                        (c) => c.WorkspaceDashboardRailsComponent
                    ),
            },
            {
                path: 'sources',
                loadComponent: () =>
                    import('@iptvnator/workspace/shell/feature/sources').then(
                        (c) => c.WorkspaceSourcesComponent
                    ),
            },
            {
                path: 'playlists/:id',
                loadChildren: () =>
                    import('@iptvnator/playlist/m3u/feature-player').then((m) =>
                        m.createM3uWorkspaceRoutes()
                    ),
            },
            {
                path: 'global-favorites',
                data: {
                    mode: 'favorites',
                    defaultScope: 'all',
                },
                loadComponent: () =>
                    import('./global-collection-route.component').then(
                        (c) => c.GlobalCollectionRouteComponent
                    ),
            },
            {
                path: 'global-recent',
                data: {
                    mode: 'recent',
                    defaultScope: 'all',
                },
                loadComponent: () =>
                    import('./global-collection-route.component').then(
                        (c) => c.GlobalCollectionRouteComponent
                    ),
            },
            // 3R-NOUVEAUTES-ECRAN (C369 3 B, C371): the page the new titles'
            // message « Voir » opens.
            {
                path: 'new-titles',
                loadComponent: () =>
                    import('@iptvnator/portal/xtream/feature').then(
                        (c) => c.XtreamNewTitlesPageComponent
                    ),
            },
            // « Mes fichiers » (Hugo, 25 Dec 2026 at 16:08): the sheet of a
            // film or a series of the PC's disks, and its list, a tab of
            // Downloads; ahead of `downloads/:downloadId`, which would take
            // « files » for a download's id.
            {
                path: 'downloads/files/:key',
                loadComponent: () =>
                    import('@iptvnator/portal/downloads/feature').then(
                        (c) => c.PcLibrarySheetComponent
                    ),
            },
            {
                path: 'downloads/files',
                redirectTo: '/workspace/downloads?view=files',
            },
            {
                path: 'downloads/:downloadId',
                loadComponent: () =>
                    import('@iptvnator/portal/downloads/feature').then(
                        (c) => c.DownloadOfflineDetailComponent
                    ),
            },
            {
                path: 'downloads',
                // Back from a sheet: the list where it was left, « En cours »
                // or « Sur le disque ».
                data: { [WORKSPACE_KEEP_SCROLL_ON_BACK]: true },
                loadComponent: () =>
                    import('@iptvnator/portal/downloads/feature').then(
                        (c) => c.DownloadsComponent
                    ),
            },
            // Ahead of the two portals: the router tries the routes in their
            // order, and loads the children of an empty path before it can
            // tell they do not match. After them, the first opening of the
            // Settings read Xtream's code, then Stalker's (676 kB), before its
            // own (5-REGLAGES-SANS-DETOUR-F3, 22 Dec 2026).
            {
                path: 'settings',
                children: [
                    {
                        // The settings open on their summary (mock-up
                        // reglages.html, frame 1); an unknown section still
                        // leads to General (SettingsComponent).
                        path: '',
                        pathMatch: 'full',
                        redirectTo: 'overview',
                    },
                    {
                        // One routed component for every section: the same
                        // instance survives :section param changes (default
                        // route reuse), so the settings form — and its dirty
                        // state — persists while the user moves between
                        // section pages. The guard only intercepts leaving
                        // the settings area with unsaved edits.
                        path: ':section',
                        canDeactivate: [settingsUnsavedChangesGuard],
                        loadComponent: () =>
                            import('./settings/settings.component').then(
                                (c) => c.SettingsComponent
                            ),
                    },
                ],
            },
            // The two portals last: every address above is known without them.
            {
                path: '',
                loadChildren: () =>
                    import('@iptvnator/portal/xtream/feature').then((m) =>
                        m.createXtreamRoutes()
                    ),
            },
            {
                path: '',
                loadChildren: () =>
                    import('@iptvnator/portal/stalker/feature').then((m) =>
                        m.createStalkerRoutes()
                    ),
            },
        ],
    },
    {
        path: 'settings',
        redirectTo: '/workspace/settings',
        pathMatch: 'full',
    },
    // 6.4: the page the phone app opens at night, that nobody sees: neither
    // the shell, nor its showcase, nor a poster.
    {
        path: 'night',
        canMatch: [inPhoneApp],
        children: [],
    },
    // An address the app no longer has (a removed page such as Discover, C169
    // b; a stale bookmark) lands in the workspace. The redirect is absolute:
    // the router does not follow a relative redirect with another one, so the
    // former `redirectTo: ''` stopped on '' and stranded the window on the
    // startup splash. An absolute target also drops the stale query.
    {
        path: '**',
        redirectTo: '/workspace',
    },
];
