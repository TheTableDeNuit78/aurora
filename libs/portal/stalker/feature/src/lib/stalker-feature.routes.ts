import { Route } from '@angular/router';
import { PORTAL_CATALOG_DETAIL_COMPONENT } from '@iptvnator/portal/shared/util';
import { WORKSPACE_KEEP_SCROLL_ON_BACK } from '@iptvnator/shared/interfaces';
import { StalkerCatalogDetailComponent } from './stalker-catalog-detail/stalker-catalog-detail.component';
import { provideStalkerCatalogFacade } from './stalker-catalog-facade.service';
import { provideStalkerWorkspaceRouteSession } from './stalker-workspace-route-session.service';

type ComponentLoader = NonNullable<Route['loadComponent']>;

const loadDownloadsComponent: ComponentLoader = () =>
    import('@iptvnator/portal/downloads/feature').then(
        (c) => c.DownloadsComponent
    );

const loadDownloadOfflineDetailComponent: ComponentLoader = () =>
    import('@iptvnator/portal/downloads/feature').then(
        (c) => c.DownloadOfflineDetailComponent
    );

const loadStalkerLiveStreamLayoutComponent: ComponentLoader = () =>
    import('./stalker-live-stream-layout/stalker-live-stream-layout.component').then(
        (c) => c.StalkerLiveStreamLayoutComponent
    );

const loadCategoryContentViewComponent: ComponentLoader = () =>
    import('@iptvnator/portal/catalog/feature').then(
        (c) => c.CategoryContentViewComponent
    );

const loadStalkerCollectionRouteComponent: ComponentLoader = () =>
    import('./stalker-collection-route.component').then(
        (c) => c.StalkerCollectionRouteComponent
    );

const loadStalkerSearchComponent: ComponentLoader = () =>
    import('./stalker-search/stalker-search.component').then(
        (c) => c.StalkerSearchComponent
    );

const loadStalkerActorRouteComponent: ComponentLoader = () =>
    import('./stalker-actor-route.component').then(
        (c) => c.StalkerActorRouteComponent
    );

export function createStalkerRoutes(): Route[] {
    return [
        {
            path: 'stalker/:id',
            providers: provideStalkerWorkspaceRouteSession(),
            children: [
                {
                    path: '',
                    redirectTo: 'vod',
                    pathMatch: 'full',
                },
                {
                    path: 'vod',
                    providers: [
                        ...provideStalkerCatalogFacade(),
                        {
                            provide: PORTAL_CATALOG_DETAIL_COMPONENT,
                            useValue: StalkerCatalogDetailComponent,
                        },
                    ],
                    children: [
                        {
                            path: '',
                            data: {
                                api: 'stalker',
                                contentType: 'vod',
                            },
                            loadComponent: loadCategoryContentViewComponent,
                        },
                        {
                            path: ':categoryId',
                            data: {
                                api: 'stalker',
                                contentType: 'vod',
                            },
                            loadComponent: loadCategoryContentViewComponent,
                        },
                    ],
                },
                {
                    path: 'itv',
                    loadComponent: loadStalkerLiveStreamLayoutComponent,
                },
                {
                    // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): a
                    // remembered radio address opens the live TV instead.
                    path: 'radio',
                    redirectTo: 'itv',
                    pathMatch: 'full',
                },
                {
                    path: 'series',
                    providers: [
                        ...provideStalkerCatalogFacade(),
                        {
                            provide: PORTAL_CATALOG_DETAIL_COMPONENT,
                            useValue: StalkerCatalogDetailComponent,
                        },
                    ],
                    children: [
                        {
                            path: '',
                            data: {
                                api: 'stalker',
                                contentType: 'series',
                            },
                            loadComponent: loadCategoryContentViewComponent,
                        },
                        {
                            path: ':categoryId',
                            data: {
                                api: 'stalker',
                                contentType: 'series',
                            },
                            loadComponent: loadCategoryContentViewComponent,
                        },
                    ],
                },
                {
                    path: 'favorites',
                    loadComponent: loadStalkerCollectionRouteComponent,
                    data: { mode: 'favorites', portalType: 'stalker' },
                },
                {
                    path: 'recent',
                    loadComponent: loadStalkerCollectionRouteComponent,
                    data: { mode: 'recent', portalType: 'stalker' },
                },
                {
                    path: 'search',
                    loadComponent: loadStalkerSearchComponent,
                },
                {
                    path: 'actor/:personId',
                    loadComponent: loadStalkerActorRouteComponent,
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
