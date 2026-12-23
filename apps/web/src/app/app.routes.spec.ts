import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, type Route } from '@angular/router';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { CATALOG_SHOWCASE } from '@iptvnator/portal/shared/util/tokens';
import { TOUCH_PHONE_MEDIA } from '@iptvnator/workspace/shell/util';

type AppRoutesModule = typeof import('./app.routes');

class TestCatalogHero {}

@Component({ template: '' })
class TestPage {}

describe('app routes', () => {
    let workspaceRoute: import('@angular/router').Route | undefined;
    let topLevelRoutes: import('@angular/router').Route[] = [];
    let workspaceChildren: Array<{
        canActivate?: unknown[];
        data?: Record<string, unknown>;
        loadChildren?: unknown;
        loadComponent?: unknown;
        path?: string;
        redirectTo?: unknown;
    }> = [];
    let resolveGlobalSearchAddress: AppRoutesModule['resolveGlobalSearchAddress'];
    let resolveCatalogShowcase: AppRoutesModule['resolveCatalogShowcase'];
    let requestHomeCode: AppRoutesModule['requestHomeCode'];
    let HOME_CODE: AppRoutesModule['HOME_CODE'];

    beforeAll(async () => {
        jest.unstable_mockModule(
            '@iptvnator/playlist/m3u/feature-player',
            () => ({
                createM3uWorkspaceRoutes: () => [
                    {
                        path: '',
                        pathMatch: 'full',
                        redirectTo: 'all',
                    },
                    {
                        path: 'favorites',
                        data: {
                            mode: 'favorites',
                            portalType: 'm3u',
                            defaultScope: 'playlist',
                        },
                    },
                    {
                        path: 'recent',
                        data: {
                            mode: 'recent',
                            portalType: 'm3u',
                            defaultScope: 'playlist',
                        },
                    },
                    {
                        path: ':view',
                    },
                ],
            })
        );

        // The home page's chunk, for the Films showcase loader (R1).
        jest.unstable_mockModule(
            '@iptvnator/workspace/dashboard/feature',
            () => ({ CatalogHeroComponent: TestCatalogHero })
        );

        const appRoutes = await import('./app.routes');
        const { routes } = appRoutes;
        topLevelRoutes = routes;
        workspaceRoute = routes.find((route) => route.path === 'workspace');
        workspaceChildren = workspaceRoute?.children ?? [];
        resolveGlobalSearchAddress = appRoutes.resolveGlobalSearchAddress;
        resolveCatalogShowcase = appRoutes.resolveCatalogShowcase;
        requestHomeCode = appRoutes.requestHomeCode;
        HOME_CODE = appRoutes.HOME_CODE;
    });

    afterEach(() => {
        TestBed.resetTestingModule();
    });

    it('waits for settings before activating workspace children', async () => {
        let releaseSettings!: () => void;
        const settingsPending = new Promise<void>((resolve) => {
            releaseSettings = resolve;
        });
        const loadSettings = jest.fn(() => settingsPending);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { loadSettings },
                },
            ],
        });
        const settingsReadyResolver =
            workspaceRoute?.resolve?.['settingsReady'];

        expect(typeof settingsReadyResolver).toBe('function');
        if (typeof settingsReadyResolver !== 'function') {
            return;
        }

        const resolution = TestBed.runInInjectionContext(() =>
            Promise.resolve(
                (
                    settingsReadyResolver as import('@angular/router').ResolveFn<void>
                )(
                    {} as import('@angular/router').ActivatedRouteSnapshot,
                    {} as import('@angular/router').RouterStateSnapshot
                )
            )
        );
        let resolved = false;
        void resolution.then(() => {
            resolved = true;
        });

        await Promise.resolve();

        expect(loadSettings).toHaveBeenCalledTimes(1);
        expect(resolved).toBe(false);

        releaseSettings();

        await expect(resolution).resolves.toBeUndefined();
        expect(resolved).toBe(true);
    });

    it('lazy-loads M3U workspace routes through the feature boundary', async () => {
        const playlistRoute = workspaceChildren.find(
            (route) => route.path === 'playlists/:id'
        );
        const loadChildren = playlistRoute?.loadChildren as
            (() => Promise<typeof workspaceChildren>) | undefined;
        const m3uRoutes = (await loadChildren?.()) ?? [];
        const defaultRoute = m3uRoutes.find((route) => route.path === '');
        const favoritesRoute = m3uRoutes.find(
            (route) => route.path === 'favorites'
        );
        const recentRoute = m3uRoutes.find((route) => route.path === 'recent');
        const playerRoute = m3uRoutes.find((route) => route.path === ':view');

        expect(defaultRoute?.redirectTo).toBe('all');
        expect(favoritesRoute?.data).toEqual({
            mode: 'favorites',
            portalType: 'm3u',
            defaultScope: 'playlist',
        });
        expect(recentRoute?.data).toEqual({
            mode: 'recent',
            portalType: 'm3u',
            defaultScope: 'playlist',
        });

        expect(playerRoute).toBeDefined();
    });

    it('adds a shared /workspace/global-recent route', async () => {
        const globalRecentRoute = workspaceChildren.find(
            (route) => route.path === 'global-recent'
        );

        expect(globalRecentRoute?.data).toEqual({
            mode: 'recent',
            defaultScope: 'all',
        });
        expect(typeof globalRecentRoute?.loadComponent).toBe('function');
    });

    it('keeps /workspace/search only as an old address: no page behind it (R3, C215 a)', async () => {
        const oldSearchRoute = workspaceChildren.find(
            (route) => route.path === 'search'
        );

        expect(oldSearchRoute?.canActivate).toHaveLength(1);
        expect(oldSearchRoute?.loadComponent).toBeUndefined();
        expect(oldSearchRoute?.data).toBeUndefined();
    });

    it('leads the old global search address to the open account search, the term kept (R3, C215 a)', async () => {
        const createUrlTree = jest.fn(
            (commands: unknown[], extras?: unknown) => ({
                commands,
                extras,
            })
        );

        expect(
            resolveGlobalSearchAddress(
                { provider: 'xtreams', playlistId: 'xt' },
                'Claws',
                { createUrlTree } as never
            )
        ).toEqual({
            commands: ['/workspace', 'xtreams', 'xt', 'search'],
            extras: { queryParams: { q: 'Claws' } },
        });
        expect(
            resolveGlobalSearchAddress(
                { provider: 'stalker', playlistId: 'st' },
                null,
                { createUrlTree } as never
            )
        ).toEqual({
            commands: ['/workspace', 'stalker', 'st', 'search'],
            extras: {},
        });
        // An M3U playlist has no search page, and no open account none.
        for (const active of [
            { provider: 'playlists', playlistId: 'm3u' },
            { provider: null, playlistId: null },
        ]) {
            expect(
                resolveGlobalSearchAddress(active, 'Claws', {
                    createUrlTree,
                } as never)
            ).toEqual({
                commands: ['/workspace/dashboard'],
                extras: undefined,
            });
        }
    });

    // C125 (Hugo, 24 Nov 2026 at 18:32): the recordings are gone; both old
    // addresses of one lead to Downloads, ahead of `downloads/:downloadId`.
    it('sends the old recording addresses to Downloads and loads no page for them', () => {
        const paths = workspaceChildren.map((route) => route.path);
        for (const path of [
            'downloads/recording/:recordingId',
            'downloads/recording',
        ]) {
            const route = workspaceChildren.find((r) => r.path === path);
            expect(route?.redirectTo).toBe('downloads');
            expect(route?.loadComponent).toBeUndefined();
            expect(route?.canActivate).toBeUndefined();
            expect(paths.indexOf(path)).toBeLessThan(
                paths.indexOf('downloads/:downloadId')
            );
        }
    });

    // C531 (Hugo, 16 Dec 2026 at 17:58: « 531 fait tes avis » — « Jeton
    // d'accès requis » → « Remplacer par la case du code »).
    it('leads IPTVnator’s sign-in address to the code field and loads no page for it', () => {
        const route = topLevelRoutes.find((r) => r.path === 'server-sign-in');
        expect(route?.redirectTo).toBe('/workspace/settings/server');
        expect(route?.pathMatch).toBe('full');
        expect(route?.loadComponent).toBeUndefined();
        expect(route?.canActivate).toBeUndefined();
    });

    // The old Aurora's Films showcase (Hugo, 17 Nov 2026 at 13:22: "films
    // on garde comme l'ancien avec la vitrine"): loaded with Films, from the
    // home page's chunk, only where the catalogue database can fill it.
    it('hands Films the home page’s showcase where the catalogue database can fill it', () => {
        const provided = (workspaceRoute?.providers ?? []) as Array<{
            provide?: unknown;
            useFactory?: unknown;
        }>;

        expect(
            provided.some(
                (provider) =>
                    provider.provide === CATALOG_SHOWCASE &&
                    typeof provider.useFactory === 'function'
            )
        ).toBe(true);
        expect(
            resolveCatalogShowcase({ supportsPortalActivityStorage: false })
        ).toBeNull();
        expect(
            typeof resolveCatalogShowcase({
                supportsPortalActivityStorage: true,
            })
        ).toBe('function');
    });

    // R1 (18 Nov 2026): `import()` answers after the page's first frame even
    // when the code is there; once loaded, Films takes the showcase as is.
    it('keeps the Films showcase once loaded, for the page’s first render', async () => {
        const loader = resolveCatalogShowcase({
            supportsPortalActivityStorage: true,
        });

        expect(loader?.loaded?.()).toBeNull();
        await expect(loader?.()).resolves.toBe(TestCatalogHero);
        expect(loader?.loaded?.()).toBe(TestCatalogHero);
    });

    // T-CATALOGUE-A (Hugo, 7 Dec 2026 at 19:53, #2170: « fait les autres
    // ecrans de telephone »): the phone held upright has Films' showcase
    // too, its titles from the account's store; a PC's browser keeps its page.
    it('loads the Films showcase in the desktop app and on a phone held upright, nowhere else', () => {
        expect(
            resolveCatalogShowcase(
                { supportsPortalActivityStorage: false },
                true
            )
        ).not.toBeNull();
        expect(
            resolveCatalogShowcase(
                { supportsPortalActivityStorage: false },
                false
            )
        ).toBeNull();
        expect(
            resolveCatalogShowcase(
                { supportsPortalActivityStorage: true },
                false
            )
        ).not.toBeNull();
    });

    it('asks whether it is a phone held upright as the workspace opens', () => {
        const factory = (
            (workspaceRoute?.providers ?? []) as unknown as Array<{
                provide?: unknown;
                useFactory?: () => unknown;
            }>
        ).find((provider) => provider.provide === CATALOG_SHOWCASE)?.useFactory;
        const runtime: Pick<
            RuntimeCapabilitiesService,
            'supportsPortalActivityStorage'
        > = { supportsPortalActivityStorage: false };
        const kept = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
        let phone = true;
        Object.defineProperty(globalThis, 'matchMedia', {
            configurable: true,
            value: (query: string) => ({
                matches: phone && query === TOUCH_PHONE_MEDIA,
            }),
        });
        try {
            TestBed.configureTestingModule({
                providers: [
                    { provide: RuntimeCapabilitiesService, useValue: runtime },
                ],
            });

            expect(
                TestBed.runInInjectionContext(() => factory?.())
            ).not.toBeNull();
            phone = false;
            expect(TestBed.runInInjectionContext(() => factory?.())).toBeNull();
        } finally {
            if (kept) {
                Object.defineProperty(globalThis, 'matchMedia', kept);
            } else {
                delete (globalThis as { matchMedia?: unknown }).matchMedia;
            }
        }
    });

    // C169 b (Hugo, 28 Nov 2026: Discover removed « sans créer des
    // erreurs »): an address the app no longer has lands in the workspace.
    // The router does not chain a relative redirect into another one, so the
    // former `redirectTo: ''` stopped on '' and left the splash on screen
    // (aurora-discover-removed.e2e.ts plays it in a browser).
    it('sends an unknown address to the workspace with one absolute redirect', () => {
        const catchAll = topLevelRoutes.at(-1);

        expect(catchAll?.path).toBe('**');
        expect(catchAll?.redirectTo).toBe('/workspace');
    });

    // 5-REGLAGES-SANS-DETOUR-F3 (Hugo, 22 Dec 2026: « chaque temps de réponse
    // de l'application est réduit »): the app's own routes in their order,
    // each loader replaced by one that says it was asked.
    it('opens the Settings on their own code alone, neither portal’s first', async () => {
        const asked: string[] = [];
        const withStandIns = (route: Route): Route => ({
            ...route,
            canActivate: undefined,
            canDeactivate: undefined,
            children: route.children?.map(withStandIns),
            loadChildren: route.loadChildren
                ? async () => {
                      asked.push(`children of « ${route.path} »`);
                      return [];
                  }
                : undefined,
            loadComponent: route.loadComponent
                ? async () => {
                      asked.push(`page « ${route.path} »`);
                      return TestPage;
                  }
                : undefined,
        });
        TestBed.configureTestingModule({
            providers: [
                provideRouter([
                    {
                        path: 'workspace',
                        children: workspaceRoute?.children?.map(withStandIns),
                    },
                ]),
            ],
        });
        const router = TestBed.inject(Router);

        await router.navigateByUrl('/workspace/settings');

        expect(router.url).toBe('/workspace/settings/overview');
        expect(asked).toEqual(['page « :section »']);

        // The portals keep their own addresses, tried one after the other.
        await expect(
            router.navigateByUrl('/workspace/xtreams/1')
        ).rejects.toThrow();
        expect(asked.slice(1)).toEqual([
            'children of «  »',
            'children of «  »',
        ]);
    });

    describe('the home page’s code (5-LANCEMENT-CODE-ACCUEIL-DES-LE-DEPART-F4)', () => {
        const PC = 'file:///C:/Aurora/resources/app.asar/web/';
        const SERVER = 'http://192.168.1.20:3000/';
        const bar = (tabs: string[], restoresLastView = false) =>
            localStorage.setItem(
                'workspace-startup-bar-v1',
                JSON.stringify({ tabs, restoresLastView })
            );
        const asked = (page: string, base = PC) => {
            const code = [
                jest.fn(() => Promise.resolve()),
                jest.fn(() => Promise.reject(new Error('offline'))),
            ];
            requestHomeCode(`${base}${page}`, base, code);
            return code.map((load) => load.mock.calls.length);
        };
        beforeEach(() => localStorage.clear());
        afterAll(() => localStorage.clear());

        it.each([
            ['index.html', PC],
            ['', SERVER],
            ['?code=1234', SERVER],
            ['workspace', SERVER],
            ['workspace/', SERVER],
            ['workspace/dashboard', PC],
            ['workspace/dashboard?from=film', SERVER],
        ])(
            'is asked for at once when the app opens on it (%p)',
            (page, base) => {
                expect(asked(page, base)).toEqual([1, 1]);
                bar(['home', 'movies']);
                expect(asked(page, base)).toEqual([1, 1]);
            }
        );

        it.each(['workspace/sources', 'workspace/xtreams/a/vod', 'code', 'x'])(
            'is left alone when the app opens on another page (%p)',
            (page) => {
                expect(asked(page)).toEqual([0, 0]);
            }
        );

        it('is left alone when « Accueil » is hidden, or when the app reopens the last page', () => {
            bar(['movies', 'series']);
            expect(asked('index.html')).toEqual([0, 0]);
            expect(asked('workspace/dashboard')).toEqual([0, 0]);

            bar(['home', 'movies'], true);
            localStorage.setItem(
                'workspace-last-restorable-route-v1',
                '/workspace/downloads'
            );
            expect(asked('index.html')).toEqual([0, 0]);
            // A reload of the home page stays on it, whatever the setting.
            expect(asked('workspace/dashboard')).toEqual([1, 1]);
        });

        it('is the code the two routes load, the workspace’s then the page’s', async () => {
            expect(HOME_CODE.map(String)).toEqual([
                expect.stringContaining('@iptvnator/workspace/shell/feature'),
                expect.stringContaining(
                    '@iptvnator/workspace/dashboard/feature'
                ),
            ]);
        });
    });

    it('uses a dynamic redirect for the default /workspace child route', async () => {
        const workspaceDefaultRoute = workspaceChildren.find(
            (route) => route.path === ''
        );

        expect(typeof workspaceDefaultRoute?.redirectTo).toBe('function');
    });

    it('protects the dashboard route behind a visibility guard', async () => {
        const dashboardRoute = workspaceChildren.find(
            (route) => route.path === 'dashboard'
        );

        expect(dashboardRoute?.canActivate).toHaveLength(1);
    });

    it('keeps the home page’s place on a Back, and only the home page’s for now', () => {
        // Hugo, 18 Nov 2026 at 02:13: Back from a film's page lands where he was.
        const flagged = workspaceChildren
            .filter(
                (route) => route.data?.['workspaceKeepScrollOnBack'] === true
            )
            .map((route) => route.path);

        expect(flagged).toEqual(['dashboard']);
    });
});
