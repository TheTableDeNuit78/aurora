import {
    Component,
    createEnvironmentInjector,
    EnvironmentInjector,
    inject,
    type Injector,
    OnDestroy,
    signal,
    type Type,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TestBed } from '@angular/core/testing';
import {
    ActivatedRoute,
    ActivatedRouteSnapshot,
    provideRouter,
    Router,
    RouterOutlet,
    UrlSegment,
    UrlSegmentGroup,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { XtreamSheetPrefetch } from '@iptvnator/portal/xtream/data-access';
import { KEPT_TAB } from '@iptvnator/shared/interfaces';
import { Observable, of } from 'rxjs';
import {
    barPageLoaders,
    keepNewTitlesReady,
    loadBarPages,
} from './load-bar-pages';
import {
    createXtreamRoutes,
    warmXtreamSheets,
    XTREAM_PAGE_LOADERS,
    XTREAM_SHEET_LOADERS,
    xtreamSpaceWarmLoaders,
} from './xtream-feature.routes';

// The pages' and the sheets' own modules: a class each, the router's only need.
jest.mock('./xtream-content-gate.component', () => ({
    XtreamContentGateComponent: class {},
}));
jest.mock('@iptvnator/portal/catalog/feature', () => ({
    CategoryContentViewComponent: class {},
}));
jest.mock('./live-stream-layout/live-stream-layout.component', () => ({
    LiveStreamLayoutComponent: class {},
}));
jest.mock('./search-results/search-results.component', () => ({
    SearchResultsComponent: class {},
}));
jest.mock('./vod-details/vod-details-route.component', () => ({
    VodDetailsRouteComponent: class {},
}));
class MockSerialSheet {}
const mockSerialSheet = { failures: 0 };
jest.mock('./serial-details/serial-details.component', () => ({
    get SerialDetailsComponent() {
        if (mockSerialSheet.failures-- > 0) throw new Error('offline');
        return MockSerialSheet;
    },
}));

@Component({ template: '<router-outlet />', imports: [RouterOutlet] })
class ContentGateStubComponent {}

@Component({ template: '' })
class ListStubComponent {
    private readonly params = toSignal(inject(ActivatedRoute).paramMap);
    readonly category = () => this.params()?.get('categoryId') ?? null;
}

@Component({ template: '' })
class SheetStubComponent {
    readonly params = toSignal(inject(ActivatedRoute).params);
}

@Component({ template: '' })
class LiveLayoutStubComponent implements OnDestroy {
    readonly activePlayback = signal<string | null>(null);
    destroyed = false;

    ngOnDestroy(): void {
        this.destroyed = true;
    }
}

describe('createXtreamRoutes', () => {
    it('keeps import-driven routes behind the content gate and leaves collections outside it', () => {
        const [xtreamRoute] = createXtreamRoutes();
        const gateRoute = xtreamRoute.children?.find(
            (route) =>
                route.path === '' && typeof route.loadComponent === 'function'
        );

        expect(gateRoute?.children?.map((route) => route.path)).toEqual(
            expect.arrayContaining([
                'vod',
                'series',
                'search',
                'actor/:personId',
            ])
        );
        // R3 (C215 a): « Recently added » left; its old address leads home,
        // before the gate starts the account's catalogue.
        expect(gateRoute?.children?.map((route) => route.path)).not.toContain(
            'recently-added'
        );
        expect(
            xtreamRoute.children?.find(
                (route) => route.path === 'recently-added'
            )
        ).toEqual({
            path: 'recently-added',
            redirectTo: '/workspace/dashboard',
        });
        // C169 b (Hugo, 28 Nov 2026 at 21:35): the Discover page left the app.
        expect(gateRoute?.children?.map((route) => route.path)).not.toContain(
            'discover'
        );
        expect(
            gateRoute?.children?.filter((route) => route.matcher)
        ).toHaveLength(1);
        // DEFAUT-RECHERCHE-PLACE: Back from a sheet finds the results where
        // they were left.
        expect(
            gateRoute?.children?.find((route) => route.path === 'search')?.data
        ).toEqual({ workspaceKeepScrollOnBack: true });

        expect(
            xtreamRoute.children?.find((route) => route.path === 'favorites')
        ).toMatchObject({ path: 'favorites' });
        expect(
            xtreamRoute.children?.find((route) => route.path === 'recent')
        ).toMatchObject({ path: 'recent' });
        expect(
            xtreamRoute.children?.find((route) => route.path === 'downloads')
        ).toMatchObject({
            path: 'downloads',
            data: { workspaceKeepScrollOnBack: true },
        });
    });

    it.each([
        [[], null],
        [['vod'], null],
        [['live', '42', 'extra'], null],
        [['live'], undefined],
        [['live', '42'], '42'],
    ])(
        'matches only live URLs with an optional category: %j',
        (paths, categoryId) => {
            const gate = createXtreamRoutes()[0].children?.find(
                (route) => route.path === '' && route.loadComponent
            );
            const liveRoute = gate?.children?.find((route) => route.matcher);
            if (!liveRoute?.matcher)
                throw new Error('Shared live route is missing.');
            const segments = paths.map((path) => new UrlSegment(path, {}));
            const result = liveRoute.matcher(
                segments,
                new UrlSegmentGroup(segments, {}),
                liveRoute
            );
            if (categoryId === null) {
                expect(result).toBeNull();
            } else {
                expect(result?.consumed).toEqual(segments);
                expect(result?.posParams?.['categoryId']?.path).toBe(
                    categoryId
                );
            }
        }
    );

    // H26 4-7 (27 Nov 2026): the first sheet's click no longer waits for its
    // route's code; it is loaded at idle once the account's space is open.
    describe('the sheets warmed at idle', () => {
        function sheetRoute(section: 'vod' | 'series') {
            const gate = createXtreamRoutes()[0].children?.find(
                (route) => route.path === '' && route.loadComponent
            );
            return gate?.children
                ?.find((route) => route.path === section)
                ?.children?.find((route) => route.path?.includes('/'));
        }

        it("warms the very code of the film's and the series' sheet routes", () => {
            expect(sheetRoute('vod')?.path).toBe(':categoryId/:vodId');
            expect(sheetRoute('series')?.path).toBe(':categoryId/:serialId');
            expect(XTREAM_SHEET_LOADERS).toEqual([
                sheetRoute('vod')?.loadComponent,
                sheetRoute('series')?.loadComponent,
            ]);
        });

        it('loads each once the page has settled, and nothing before', async () => {
            const scheduled: Array<() => void> = [];
            const loaders = [
                jest.fn(() => Promise.resolve(class {})),
                jest.fn(() => Promise.resolve(class {})),
            ];
            warmXtreamSheets((run) => scheduled.push(run), loaders);
            expect(scheduled).toHaveLength(1);
            expect(loaders[0]).not.toHaveBeenCalled();

            scheduled[0]();
            await Promise.resolve();
            expect(loaders[0]).toHaveBeenCalledTimes(1);
            expect(loaders[1]).toHaveBeenCalledTimes(1);
        });

        it('waits one second, then the idle page (5 s at most)', () => {
            jest.useFakeTimers();
            const idle = jest.fn((run: () => void) => {
                run();
                return 1;
            });
            const scope = globalThis as { requestIdleCallback?: unknown };
            const before = scope.requestIdleCallback;
            scope.requestIdleCallback = idle;
            const load = jest.fn(() => Promise.resolve(class {}));
            try {
                warmXtreamSheets(undefined, [load]);
                jest.advanceTimersByTime(999);
                expect(idle).not.toHaveBeenCalled();

                jest.advanceTimersByTime(1);
                expect(idle).toHaveBeenCalledWith(expect.any(Function), {
                    timeout: 5000,
                });
            } finally {
                scope.requestIdleCallback = before;
                jest.useRealTimers();
            }
        });

        it('leaves a failed load to the click', async () => {
            const scheduled: Array<() => void> = [];
            const failing = jest.fn(() => Promise.reject(new Error('offline')));
            warmXtreamSheets((run) => scheduled.push(run), [failing]);

            expect(() => scheduled[0]()).not.toThrow();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(failing).toHaveBeenCalledTimes(1);
        });

        // 5-FICHES-1RE-OUVERTURE-IMPORT-DEJA-LA-F4: `import()` answers a task
        // later even once done, under the first click on each page or sheet.
        it('hands over at once the page or the sheet whose code is here, a failed one asked again', async () => {
            mockSerialSheet.failures = 1;
            const loaders = [...XTREAM_PAGE_LOADERS, ...XTREAM_SHEET_LOADERS];
            const serial = loaders[loaders.length - 1];
            await expect(serial()).rejects.toThrow('offline');

            const loaded = await Promise.all(loaders.map((load) => load()));
            expect(loaded[loaded.length - 1]).toBe(MockSerialSheet);
            expect(new Set(loaded).size).toBe(6);
            // The very components, not a promise of them.
            loaders.forEach((load, i) => expect(load()).toBe(loaded[i]));
        });

        it('subscribes a loader that answers with an Observable', async () => {
            const scheduled: Array<() => void> = [];
            let subscribed = 0;
            const sheet = class {};
            const answer = new Observable<typeof sheet>((subscriber) => {
                subscribed++;
                subscriber.next(sheet);
                subscriber.complete();
            });
            warmXtreamSheets((run) => scheduled.push(run), [() => answer]);
            expect(subscribed).toBe(0);

            scheduled[0]();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(subscribed).toBe(1);
        });

        it("adds the film sheet's own step, asking for the sheet prefetch only when it runs", async () => {
            const prefetch = {
                warmSheetCode: jest.fn(() => Promise.resolve()),
            };
            const made = jest.fn(() => prefetch);
            const injector = createEnvironmentInjector(
                [{ provide: XtreamSheetPrefetch, useFactory: made }],
                TestBed.inject(EnvironmentInjector)
            );
            const loaders = xtreamSpaceWarmLoaders(injector);
            expect(loaders).toHaveLength(XTREAM_SHEET_LOADERS.length + 1);
            expect(loaders.slice(0, XTREAM_SHEET_LOADERS.length)).toEqual([
                ...XTREAM_SHEET_LOADERS,
            ]);
            expect(made).not.toHaveBeenCalled();

            await loaders[loaders.length - 1]();
            expect(made).toHaveBeenCalledTimes(1);
            expect(prefetch.warmSheetCode).toHaveBeenCalledTimes(1);
            injector.destroy();
        });

        it("starts with the account space's injector, not when the routes are made", () => {
            jest.useFakeTimers();
            try {
                const providers = createXtreamRoutes()[0].providers ?? [];
                expect(jest.getTimerCount()).toBe(0);

                const made = jest.fn(() => ({ warmSheetCode: jest.fn() }));
                const injector = createEnvironmentInjector(
                    [
                        providers[providers.length - 1],
                        { provide: XtreamSheetPrefetch, useFactory: made },
                    ],
                    TestBed.inject(EnvironmentInjector)
                );
                expect(jest.getTimerCount()).toBe(1);
                // Nothing of the sheets' prefetch is made with the space.
                expect(made).not.toHaveBeenCalled();
                injector.destroy();
            } finally {
                jest.clearAllTimers();
                jest.useRealTimers();
            }
        });
    });

    // 5-PAGES-CODE-AU-REPOS-F3 (Hugo, 22 Dec 2026: « chaque temps de réponse
    // de l'application est réduit »): the first click on a page of the bar
    // read its code from the disk.
    describe('the pages of the bar loaded at idle', () => {
        const page = (path: string) => ({
            path,
            loadComponent: jest.fn(async () => class {}),
        });

        it('takes the very loaders of the routes, the gate and Films first', () => {
            const gate = createXtreamRoutes()[0].children?.find(
                (route) => route.path === '' && route.loadComponent
            );
            const at = (path: string) =>
                gate?.children?.find((route) => route.path === path);
            const settings = page(':section');
            const downloads = page('downloads');
            const favorites = page('global-favorites');
            const accounts = page('sources');
            const loaders = barPageLoaders([
                { path: '', pathMatch: 'full', redirectTo: 'workspace' },
                {
                    path: 'workspace',
                    children: [
                        page('dashboard'),
                        accounts,
                        favorites,
                        page('downloads/:downloadId'),
                        downloads,
                        {
                            path: 'settings',
                            children: [
                                { path: '', redirectTo: 'overview' },
                                settings,
                            ],
                        },
                    ],
                },
            ]);

            expect(loaders).toEqual([
                gate?.loadComponent,
                at('vod')?.children?.find((route) => route.matcher)
                    ?.loadComponent,
                gate?.children?.find((route) => route.matcher)?.loadComponent,
                at('search')?.loadComponent,
                ...XTREAM_SHEET_LOADERS,
                settings.loadComponent,
                downloads.loadComponent,
                favorites.loadComponent,
                accounts.loadComponent,
            ]);
            expect(loaders).not.toContain(undefined);
        });

        it('loads one per idle moment, a failed one and a missing one left to the click', async () => {
            const steps: string[] = [];
            const step = (name: string) => () => {
                steps.push(name);
                return Promise.resolve(class {});
            };
            const failing = () => {
                steps.push('fails');
                return Promise.reject(new Error('offline'));
            };
            const observable = () => {
                steps.push('observable');
                return of(class {});
            };
            const idle = async () => void steps.push('idle');

            await loadBarPages(
                [step('films'), failing, undefined, observable, step('last')],
                idle
            );

            expect(steps).toEqual([
                'idle',
                'films',
                'idle',
                'fails',
                'idle',
                'idle',
                'observable',
                'idle',
                'last',
            ]);
        });

        // The mobile app, 4.76: the phone may get hot on the way.
        it('loads and reads nothing ahead while the phone is hot or short of battery', async () => {
            const phone = globalThis as { AuroraPhone?: unknown };
            const say = (calm: boolean) => {
                phone.AuroraPhone = { tell: jest.fn(), calm };
                window.dispatchEvent(
                    new CustomEvent('aurora:app', { detail: { order: 'calm' } })
                );
            };
            const moments = async () => {
                for (let i = 0; i < 10; i++) {
                    await new Promise((resolve) => setTimeout(resolve, 0));
                }
            };
            const follow = jest.fn();
            const steps: string[] = [];
            try {
                const loading = loadBarPages([
                    async () => {
                        steps.push('films');
                        say(true);
                        return class {};
                    },
                    async () => {
                        steps.push('last');
                        return class {};
                    },
                ]);
                await moments();
                keepNewTitlesReady({
                    get: () => ({ follow }),
                } as unknown as Injector);
                const [rest] = follow.mock.calls[0] as [() => Promise<void>];
                const titles = rest().then(() => steps.push('titles'));
                await moments();
                expect(steps).toEqual(['films']);

                say(false);
                await Promise.all([loading, titles]);
                expect([...steps].sort()).toEqual(['films', 'last', 'titles']);
            } finally {
                delete phone.AuroraPhone;
            }
        });
    });

    // 5-FILMS-VITRINE-RENAIT-CATEGORIE-F6: built again between « Tout » and a
    // category, the page lost its showcase for 80 ms (22 Dec 2026).
    describe.each([
        ['vod', 'vodId'],
        ['series', 'serialId'],
    ])('the list page of %s', (section, sheetParam) => {
        const space = '/workspace/xtreams/playlist-1/';

        async function openPages() {
            const routes = createXtreamRoutes();
            routes[0].providers = [];
            const gate = routes[0].children?.find(
                (route) => route.path === '' && route.loadComponent
            );
            if (!gate) throw new Error('Xtream content gate is missing.');
            gate.loadComponent = async () => ContentGateStubComponent;
            for (const { path, children } of gate.children ?? []) {
                if (path !== 'vod' && path !== 'series') continue;
                for (const route of children ?? []) {
                    const sheet = route.path?.includes('/');
                    route.loadComponent = async () =>
                        sheet ? SheetStubComponent : ListStubComponent;
                    delete route.resolve;
                }
            }
            TestBed.configureTestingModule({
                providers: [
                    provideRouter([{ path: 'workspace', children: routes }]),
                ],
            });
            const harness = await RouterTestingHarness.create();
            return async (address: string) => {
                await harness.navigateByUrl(space + address);
                expect(TestBed.inject(Router).url).toBe(space + address);
                const shown = <T>(type: Type<T>): T | null =>
                    harness.routeDebugElement?.query(
                        (element) => element.componentInstance instanceof type
                    )?.componentInstance ?? null;
                return {
                    list: shown(ListStubComponent),
                    sheet: shown(SheetStubComponent),
                };
            };
        }

        it('stays the same page from « Tout » to a category, to another, and back', async () => {
            const open = await openPages();
            const { list } = await open(section);
            expect(list).toBeInstanceOf(ListStubComponent);
            expect(list?.category()).toBeNull();

            for (const [address, category] of [
                [`${section}/42`, '42'],
                [`${section}/43`, '43'],
                [section, null],
            ] as const) {
                expect((await open(address)).list).toBe(list);
                expect(list?.category()).toBe(category);
            }
        });

        // 5-TEL-ONGLETS-LENTS-F5: read by the app's route strategy.
        it('is kept aside on a phone, as Direct and the gate around them, a sheet never', () => {
            const gate = createXtreamRoutes()[0].children?.find(
                (route) => route.path === '' && route.loadComponent
            );
            const kept = (routes = gate?.children) =>
                routes?.map(({ data }) => data?.[KEPT_TAB]);
            expect(gate?.data?.[KEPT_TAB]).toBe(true);
            expect(
                kept(
                    gate?.children?.find(({ path }) => path === section)
                        ?.children
                )
            ).toEqual([true, undefined]);
            // Direct alone among the gate's own pages.
            expect(kept()?.filter(Boolean)).toHaveLength(1);
        });

        it('leaves its place to a sheet, and to the other section', async () => {
            const open = await openPages();
            const { list } = await open(`${section}/42`);

            const opened = await open(`${section}/42/7`);
            expect(opened.list).toBeNull();
            expect(opened.sheet?.params()).toEqual({
                id: 'playlist-1',
                categoryId: '42',
                [sheetParam]: '7',
            });

            const other = await open(section === 'vod' ? 'series' : 'vod');
            expect(other.list).toBeInstanceOf(ListStubComponent);
            expect(other.list).not.toBe(list);
        });
    });

    describe('Xtream live route lifecycle', () => {
        let router: Router;
        const guard = jest.fn((route: ActivatedRouteSnapshot) =>
            route.paramMap.get('categoryId') === '99'
                ? router.createUrlTree(['/workspace/xtreams/playlist-1/live'])
                : true
        );

        beforeEach(() => {
            guard.mockClear();
            const routes = createXtreamRoutes();
            const xtreamRoute = routes[0];
            xtreamRoute.providers = [];
            const gate = xtreamRoute.children?.find(
                (route) => route.path === '' && route.loadComponent
            );
            if (!gate) throw new Error('Xtream content gate is missing.');
            gate.loadComponent = async () => ContentGateStubComponent;
            for (const route of gate.children ?? []) {
                if (route.path?.startsWith('live') || route.matcher) {
                    route.loadComponent = async () => LiveLayoutStubComponent;
                    route.canActivate = [guard];
                }
            }
            TestBed.configureTestingModule({
                providers: [
                    provideRouter([{ path: 'workspace', children: routes }]),
                ],
            });
            router = TestBed.inject(Router);
        });

        async function openLive(harness: RouterTestingHarness, url: string) {
            await harness.navigateByUrl(url);
            const live = harness.routeDebugElement?.query(
                (element) =>
                    element.componentInstance instanceof LiveLayoutStubComponent
            )?.componentInstance;
            if (!(live instanceof LiveLayoutStubComponent)) {
                throw new Error('Live layout is not mounted.');
            }
            return live;
        }

        it('keeps playback mounted when clearing a category URL and preserves the query', async () => {
            const harness = await RouterTestingHarness.create();
            const original = await openLive(
                harness,
                '/workspace/xtreams/playlist-1/live/42?q=news&sort=name'
            );
            original.activePlayback.set('playing-channel');

            await router.navigate(['/workspace/xtreams/playlist-1/live'], {
                queryParamsHandling: 'merge',
                replaceUrl: true,
            });

            expect(original.destroyed).toBe(false);
            expect(await openLive(harness, router.url)).toBe(original);
            expect(original.activePlayback()).toBe('playing-channel');
            expect(router.url).toBe(
                '/workspace/xtreams/playlist-1/live?q=news&sort=name'
            );
        });

        it('reuses the layout and reruns the category guard when adding or changing a category', async () => {
            const harness = await RouterTestingHarness.create();
            const original = await openLive(
                harness,
                '/workspace/xtreams/playlist-1/live'
            );
            original.activePlayback.set('playing-channel');
            guard.mockClear();

            for (const categoryId of ['42', '43']) {
                expect(
                    await openLive(
                        harness,
                        `/workspace/xtreams/playlist-1/live/${categoryId}`
                    )
                ).toBe(original);
                expect(
                    guard.mock.calls.at(-1)?.[0].paramMap.get('categoryId')
                ).toBe(categoryId);
            }

            expect(guard).toHaveBeenCalledTimes(2);
            expect(original.destroyed).toBe(false);
            expect(original.activePlayback()).toBe('playing-channel');
        });

        it('retains playback when a refused category navigation redirects to the live root', async () => {
            const harness = await RouterTestingHarness.create();
            const original = await openLive(
                harness,
                '/workspace/xtreams/playlist-1/live/42'
            );
            original.activePlayback.set('playing-channel');

            expect(
                await openLive(harness, '/workspace/xtreams/playlist-1/live/99')
            ).toBe(original);
            expect(router.url).toBe('/workspace/xtreams/playlist-1/live');
            expect(original.destroyed).toBe(false);
            expect(original.activePlayback()).toBe('playing-channel');
        });
    });
});
