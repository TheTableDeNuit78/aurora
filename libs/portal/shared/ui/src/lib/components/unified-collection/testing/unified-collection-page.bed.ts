import { Provider, signal, Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
    ActivatedRoute,
    convertToParamMap,
    Event as RouterEvent,
    Navigation,
    Router,
} from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';
import { BehaviorSubject, Subject } from 'rxjs';
import { DialogService } from '@iptvnator/ui/components';
import {
    CollectionScope,
    ScopeToggleService,
} from '@iptvnator/portal/shared/util';
import {
    UnifiedFavoritesDataService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { UnifiedCollectionPageComponent } from '../unified-collection-page.component';
import { UnifiedFavoritesFamiliesComponent } from '../unified-favorites-families.component';
import { UnifiedGridTabComponent } from '../unified-grid-tab.component';
import { UnifiedLiveTabComponent } from '../unified-live-tab.component';
import {
    StubUnifiedFavoritesFamiliesComponent,
    StubUnifiedGridTabComponent,
    StubUnifiedLiveTabComponent,
} from './unified-collection-tab-stubs';

type ParamMap = ReturnType<typeof convertToParamMap>;

type CollectionPageRoute = ActivatedRoute & {
    snapshot: {
        paramMap: ParamMap;
        queryParamMap: ParamMap;
        queryParams: Record<string, unknown>;
        params: Record<string, unknown>;
        data: Record<string, unknown>;
        parent: null;
    };
    paramMap: ReturnType<BehaviorSubject<ParamMap>['asObservable']>;
    queryParamMap: ReturnType<BehaviorSubject<ParamMap>['asObservable']>;
    pathFromRoot: ActivatedRoute[];
};

function toParamMapRecord(
    values: Record<string, unknown>
): Record<string, string> {
    return Object.fromEntries(
        Object.entries(values)
            .filter(([, value]) => value != null)
            .map(([key, value]) => [key, String(value)])
    );
}

/**
 * The page suite's test bed — its mocks, its route and its `TestBed` — shared
 * by `unified-collection-page.component.spec.ts` and the specs split off it to
 * keep each under the file-length budget. Call `setUp()` in a `beforeEach`.
 * `extraProviders` come last, so they win over the bed's own.
 */
export function unifiedCollectionPageBed(
    extraImports: Type<unknown>[] = [],
    extraProviders: Provider[] = []
) {
    let route!: CollectionPageRoute;
    let routeParamMap$!: BehaviorSubject<ParamMap>;
    let routeQueryParamMap$!: BehaviorSubject<ParamMap>;
    let workspaceParamMap$!: BehaviorSubject<ParamMap>;
    const playlistsLoaded = signal(false);
    const playlists = signal<PlaylistMeta[]>([]);
    const favoritesData = {
        isXtreamFavorite: jest.fn().mockResolvedValue(true),
        membershipUid: (item: { uid: string }) => item.uid,
        addFavorite: jest.fn().mockResolvedValue(undefined),
        getFavorites: jest.fn().mockResolvedValue([]),
        clearFavorites: jest.fn().mockResolvedValue(undefined),
        removeFavorite: jest.fn().mockResolvedValue(undefined),
        reorder: jest.fn().mockResolvedValue(undefined),
    };
    const recentData = {
        getRecentItems: jest.fn().mockResolvedValue([]),
        removeRecentItem: jest.fn(),
        removeRecentItemsBatch: jest.fn(),
        clearRecentItems: jest.fn(),
    };
    const dialogService = {
        openConfirmDialog: jest.fn(),
    };
    const snackBar = { open: jest.fn() };
    const startUrl = '/workspace/global-favorites';
    const routerEvents = new Subject<RouterEvent>();
    const currentNavigation = signal<Navigation | null>(null);
    const router = {
        navigate: jest.fn().mockResolvedValue(true),
        navigateByUrl: jest.fn().mockResolvedValue(true),
        url: startUrl,
        events: routerEvents.asObservable(),
        currentNavigation: currentNavigation.asReadonly(),
    };

    /** The router tells its event, the navigation it is about still current. */
    function routerSays(
        event: RouterEvent,
        navigation: Partial<Navigation>
    ): void {
        currentNavigation.set({ extras: {}, ...navigation } as Navigation);
        routerEvents.next(event);
        currentNavigation.set(null);
    }

    function setRouteParams(params: Record<string, unknown>): void {
        const nextParamMap = convertToParamMap(toParamMapRecord(params));
        route.snapshot.params = params;
        route.snapshot.paramMap = nextParamMap;
        routeParamMap$.next(nextParamMap);
    }

    function setRouteQueryParams(queryParams: Record<string, unknown>): void {
        const nextQueryParamMap = convertToParamMap(
            toParamMapRecord(queryParams)
        );
        route.snapshot.queryParams = queryParams;
        route.snapshot.queryParamMap = nextQueryParamMap;
        routeQueryParamMap$.next(nextQueryParamMap);
    }

    async function setUp(): Promise<
        ComponentFixture<UnifiedCollectionPageComponent>
    > {
        playlistsLoaded.set(false);
        playlists.set([]);
        // The router outlives each case: a case that moves its address must
        // not open the next case's details as another provider's (shuffled
        // order, 3O-MELANGE-15-SUITES-DEPENDENT-ORDRE-F2).
        router.url = startUrl;
        jest.clearAllMocks();
        routeParamMap$ = new BehaviorSubject(convertToParamMap({}));
        routeQueryParamMap$ = new BehaviorSubject(convertToParamMap({}));
        workspaceParamMap$ = new BehaviorSubject(convertToParamMap({}));

        const workspaceRoute = {
            snapshot: {
                paramMap: convertToParamMap({}),
                params: {},
            },
            paramMap: workspaceParamMap$.asObservable(),
        } as unknown as ActivatedRoute;

        route = {
            snapshot: {
                paramMap: convertToParamMap({}),
                queryParamMap: convertToParamMap({}),
                queryParams: {},
                params: {},
                data: {},
                parent: null,
            },
            paramMap: routeParamMap$.asObservable(),
            queryParamMap: routeQueryParamMap$.asObservable(),
            pathFromRoot: [],
        } as unknown as CollectionPageRoute;
        route.pathFromRoot = [workspaceRoute, route];

        await TestBed.configureTestingModule({
            imports: [
                ...extraImports,
                UnifiedCollectionPageComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: MatSnackBar, useValue: snackBar },
                {
                    provide: ActivatedRoute,
                    useValue: route,
                },
                {
                    provide: Router,
                    useValue: router,
                },
                {
                    provide: Store,
                    useValue: {
                        selectSignal: jest.fn((selector: unknown) => {
                            if (selector === selectAllPlaylistsMeta) {
                                return playlists;
                            }
                            if (selector === selectPlaylistsLoadingFlag) {
                                return playlistsLoaded;
                            }
                            return signal(null);
                        }),
                    },
                },
                {
                    provide: ScopeToggleService,
                    useValue: {
                        getScope: jest.fn(() => signal<CollectionScope>('all')),
                        setScope: jest.fn(),
                    },
                },
                {
                    provide: UnifiedFavoritesDataService,
                    useValue: favoritesData,
                },
                {
                    provide: UnifiedRecentDataService,
                    useValue: recentData,
                },
                {
                    provide: DialogService,
                    useValue: dialogService,
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: {
                        supportsEpg: false,
                    },
                },
                ...extraProviders,
            ],
        })
            .overrideComponent(UnifiedCollectionPageComponent, {
                remove: {
                    imports: [
                        UnifiedFavoritesFamiliesComponent,
                        UnifiedGridTabComponent,
                        UnifiedLiveTabComponent,
                    ],
                },
                add: {
                    imports: [
                        StubUnifiedFavoritesFamiliesComponent,
                        StubUnifiedGridTabComponent,
                        StubUnifiedLiveTabComponent,
                    ],
                },
            })
            .compileComponents();

        window.history.replaceState({}, document.title);
        const fixture = TestBed.createComponent(UnifiedCollectionPageComponent);
        fixture.componentRef.setInput('mode', 'favorites');
        fixture.componentRef.setInput('defaultScope', 'all');
        return fixture;
    }

    return {
        playlistsLoaded,
        playlists,
        favoritesData,
        recentData,
        dialogService,
        snackBar,
        router,
        routerSays,
        setRouteParams,
        setRouteQueryParams,
        setUp,
    };
}
