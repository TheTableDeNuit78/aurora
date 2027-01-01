import {
    inject,
    Injector,
    provideEnvironmentInitializer,
    type Type,
} from '@angular/core';
import { Route, UrlMatcher } from '@angular/router';
import { XtreamSheetPrefetch } from '@iptvnator/portal/xtream/data-access';
import {
    KEPT_TAB,
    WORKSPACE_KEEP_SCROLL_ON_BACK,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom, isObservable } from 'rxjs';
import { provideXtreamCatalogFacade } from './xtream-catalog-facade.service';
import { provideXtreamWorkspaceRouteSession } from './xtream-workspace-route-session.service';
import { serialOpeningWaitResolver } from './serial-details/serial-opening-wait.resolver';

type ComponentLoader = NonNullable<Route['loadComponent']>;

/**
 * 5-FICHES-1RE-OUVERTURE-IMPORT-DEJA-LA-F4: a page whose code is here already
 * is handed to the router at once. The first opening of each route asks its
 * loader, and an `import()` answers a task later even once done: the click on
 * the first sheet of its kind left 7 ms without any work. A load that fails
 * keeps nothing: the click asks again.
 */
function keptOnceLoaded(load: () => Promise<Type<unknown>>): ComponentLoader {
    let loaded: Type<unknown> | undefined;
    return () =>
        loaded ??
        load().then((component) => {
            loaded = component;
            return component;
        });
}

const loadDownloadsComponent: ComponentLoader = () =>
    import('@iptvnator/portal/downloads/feature').then(
        (c) => c.DownloadsComponent
    );

const loadDownloadOfflineDetailComponent: ComponentLoader = () =>
    import('@iptvnator/portal/downloads/feature').then(
        (c) => c.DownloadOfflineDetailComponent
    );

const loadXtreamContentGateComponent = keptOnceLoaded(() =>
    import('./xtream-content-gate.component').then(
        (c) => c.XtreamContentGateComponent
    )
);

const loadLiveStreamLayoutComponent = keptOnceLoaded(() =>
    import('./live-stream-layout/live-stream-layout.component').then(
        (c) => c.LiveStreamLayoutComponent
    )
);

const matchLiveRoute: UrlMatcher = (segments) => {
    if (segments[0]?.path !== 'live' || segments.length > 2) {
        return null;
    }

    return {
        consumed: segments,
        ...(segments[1] ? { posParams: { categoryId: segments[1] } } : {}),
    };
};

/**
 * Films' and Series' list: « Tout » (`vod`) and a category
 * (`vod/:categoryId`) on one route, as Direct's. On two, the page was built
 * again between them, its showcase with it: the wide image left for 80 ms,
 * then came in again on another title (22 Dec 2026,
 * 5-FILMS-VITRINE-RENAIT-CATEGORIE-F6).
 */
const matchCatalogListRoute: UrlMatcher = (segments) => {
    if (segments.length > 1) {
        return null;
    }

    return {
        consumed: segments,
        ...(segments[0] ? { posParams: { categoryId: segments[0] } } : {}),
    };
};

const loadCategoryContentViewComponent = keptOnceLoaded(() =>
    import('@iptvnator/portal/catalog/feature').then(
        (c) => c.CategoryContentViewComponent
    )
);

const loadXtreamCollectionRouteComponent: ComponentLoader = () =>
    import('./xtream-collection-route.component').then(
        (c) => c.XtreamCollectionRouteComponent
    );

const loadSearchResultsComponent = keptOnceLoaded(() =>
    import('./search-results/search-results.component').then(
        (c) => c.SearchResultsComponent
    )
);

const loadVodDetailsRouteComponent = keptOnceLoaded(() =>
    import('./vod-details/vod-details-route.component').then(
        (c) => c.VodDetailsRouteComponent
    )
);

const loadSerialDetailsComponent = keptOnceLoaded(() =>
    import('./serial-details/serial-details.component').then(
        (c) => c.SerialDetailsComponent
    )
);

const loadXtreamActorRouteComponent: ComponentLoader = () =>
    import('./actor/xtream-actor-route.component').then(
        (c) => c.XtreamActorRouteComponent
    );

/**
 * What the first click on Films, Series, Direct or a search waits for: the
 * account's gate, then the page.
 */
export const XTREAM_PAGE_LOADERS: readonly ComponentLoader[] = [
    loadXtreamContentGateComponent,
    loadCategoryContentViewComponent,
    loadLiveStreamLayoutComponent,
    loadSearchResultsComponent,
];

/** The code of a film's sheet and of a series' sheet, each its own chunk. */
export const XTREAM_SHEET_LOADERS: readonly ComponentLoader[] = [
    loadVodDetailsRouteComponent,
    loadSerialDetailsComponent,
];

/**
 * A code the warm-up loads: a route's component (a loader may answer with a
 * Promise, an Observable or the component itself), or a module of its own.
 */
type CodeLoader = () => unknown;

/**
 * What the account's space warms: both sheets' route code, then the film
 * sheet's own step that draws the provider's answer — a chunk its first
 * opening fetched after the click, even with the route's code warm (the e2e
 * `aurora-sheet-code-warm` named it, 27 Nov 2026). The sheet prefetch is
 * asked for only when the warm-up runs, not when the space opens.
 */
export function xtreamSpaceWarmLoaders(
    injector: Injector
): readonly CodeLoader[] {
    return [
        ...XTREAM_SHEET_LOADERS,
        () => injector.get(XtreamSheetPrefetch).warmSheetCode(),
    ];
}

type IdleScheduler = (run: () => void, options: { timeout: number }) => number;

/** One second after, then when the page is idle (5 s at most). */
function afterSettling(run: () => void): void {
    const idle = (globalThis as { requestIdleCallback?: IdleScheduler })
        .requestIdleCallback;
    setTimeout(() => (idle ? idle(run, { timeout: 5000 }) : run()), 1000);
}

/**
 * H26 4-7 (27 Nov 2026): the first sheet after a start fetched its route's
 * code once clicked — chunks of 1.5 kB, asked 2.7 ms after the click and
 * there at 6.8 to 8.0 ms, of an address at 6 to 8 ms (trace of the exe). Once
 * the account's space has opened (Films, Series or Live) and its first page
 * has rendered, both sheets' code is loaded at idle: the click then finds it
 * in the module cache. Only their code — no route injector, no route
 * session, unlike the router's preloading (`xtreamSpaceWarmLoaders`). A
 * failed load is retried by the click.
 */
export function warmXtreamSheets(
    schedule: (run: () => void) => void = afterSettling,
    loaders: readonly CodeLoader[] = XTREAM_SHEET_LOADERS
): void {
    schedule(() => {
        for (const load of loaders) {
            Promise.resolve()
                .then(() => {
                    // A route loader may also answer with an Observable.
                    const loading = load();
                    return isObservable(loading)
                        ? firstValueFrom(loading)
                        : loading;
                })
                .catch(() => undefined);
        }
    });
}

export function createXtreamRoutes(): Route[] {
    return [
        {
            path: 'xtreams/:id',
            providers: [
                ...provideXtreamWorkspaceRouteSession(),
                provideEnvironmentInitializer(() =>
                    warmXtreamSheets(
                        afterSettling,
                        xtreamSpaceWarmLoaders(inject(Injector))
                    )
                ),
            ],
            children: [
                {
                    path: '',
                    redirectTo: 'vod',
                    pathMatch: 'full',
                },
                // R3 (Hugo, 29 Nov 2026 at 20:42 and 20:48, C215 a): the
                // « Recently added » page left the app. Its old address leads
                // to the home page, whose « Nouveautés » row shows its titles.
                {
                    path: 'recently-added',
                    redirectTo: '/workspace/dashboard',
                },
                {
                    path: '',
                    // On a phone, kept with its tabs' pages (`KeptTabPages`).
                    data: { [KEPT_TAB]: true },
                    loadComponent: loadXtreamContentGateComponent,
                    children: [
                        {
                            matcher: matchLiveRoute,
                            data: { [KEPT_TAB]: true },
                            loadComponent: loadLiveStreamLayoutComponent,
                        },
                        {
                            path: 'vod',
                            providers: provideXtreamCatalogFacade(),
                            children: [
                                {
                                    matcher: matchCatalogListRoute,
                                    data: { [KEPT_TAB]: true },
                                    loadComponent:
                                        loadCategoryContentViewComponent,
                                },
                                {
                                    path: ':categoryId/:vodId',
                                    loadComponent: loadVodDetailsRouteComponent,
                                },
                            ],
                        },
                        {
                            path: 'series',
                            providers: provideXtreamCatalogFacade(),
                            children: [
                                {
                                    matcher: matchCatalogListRoute,
                                    data: { [KEPT_TAB]: true },
                                    loadComponent:
                                        loadCategoryContentViewComponent,
                                },
                                {
                                    path: ':categoryId/:serialId',
                                    loadComponent: loadSerialDetailsComponent,
                                    // C156 b: the grid stays until the series
                                    // asked ahead can come whole, 150 ms at most.
                                    resolve: {
                                        openingWait: serialOpeningWaitResolver,
                                    },
                                },
                            ],
                        },
                        {
                            path: 'search',
                            // Back from a sheet: the results where they were
                            // left (DEFAUT-RECHERCHE-PLACE).
                            data: { [WORKSPACE_KEEP_SCROLL_ON_BACK]: true },
                            loadComponent: loadSearchResultsComponent,
                        },
                        {
                            path: 'actor/:personId',
                            loadComponent: loadXtreamActorRouteComponent,
                        },
                    ],
                },
                {
                    path: 'favorites',
                    loadComponent: loadXtreamCollectionRouteComponent,
                    data: { mode: 'favorites', portalType: 'xtream' },
                },
                {
                    path: 'recent',
                    loadComponent: loadXtreamCollectionRouteComponent,
                    data: { mode: 'recent', portalType: 'xtream' },
                },
                {
                    path: 'downloads/:downloadId',
                    loadComponent: loadDownloadOfflineDetailComponent,
                },
                {
                    path: 'downloads',
                    data: { [WORKSPACE_KEEP_SCROLL_ON_BACK]: true },
                    loadComponent: loadDownloadsComponent,
                },
            ],
        },
    ];
}
