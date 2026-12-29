import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    parseWorkspaceShellRoute,
    WorkspacePortalContext,
} from '@iptvnator/workspace/shell/util';
import { SettingsSearchService } from '@iptvnator/workspace/shell/util/settings-search';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchSyncService } from './workspace-shell-search-sync.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';

/**
 * C61 1 B (Hugo, 18 Nov 2026 at 12:55; 14:12: « quand on recherche
 * là-dedans, c'est dans toute l'application »): on Xtream's Films and Series
 * the page's own field filters the list, and the bar looks through the whole
 * account — Enter opens the account's search, as on the home page.
 */
describe('WorkspaceShellSearchService — the bar searches the whole account', () => {
    let service: WorkspaceShellSearchService;
    let navigate: jest.Mock;
    let setSearchTerm: jest.Mock;
    let searchAhead: jest.Mock;
    let syncInput: jest.Mock;
    let applySearchQuery: jest.Mock;
    const url = signal('/workspace/xtreams/pl-1/vod');
    // A factory for the route signal: `ReturnType<typeof signal>` is a signal
    // of `unknown` (signal is generic), this keeps the parsed route's type.
    const routeSignal = () => signal(parseWorkspaceShellRoute(url()));
    let route: ReturnType<typeof routeSignal>;
    beforeEach(() => {
        route = routeSignal();
    });
    const searchQuery = signal('');
    const appliedSearchQuery = signal('');
    /** The active account, which the rail gives the pages that have none. */
    const activeAccount = signal<WorkspacePortalContext | null>({
        provider: 'xtreams',
        playlistId: 'pl-9',
    });

    function goTo(next: string): void {
        url.set(next);
        route.set(parseWorkspaceShellRoute(next));
    }

    beforeEach(() => {
        navigate = jest.fn();
        setSearchTerm = jest.fn();
        searchAhead = jest.fn();
        syncInput = jest.fn();
        applySearchQuery = jest.fn();
        searchQuery.set('');
        appliedSearchQuery.set('');
        activeAccount.set({ provider: 'xtreams', playlistId: 'pl-9' });
        goTo('/workspace/xtreams/pl-1/vod');
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                WorkspaceShellSearchService,
                { provide: Router, useValue: { navigate } },
                {
                    provide: XtreamStore,
                    useValue: {
                        setSearchTerm,
                        searchAhead,
                    },
                },
                {
                    provide: StalkerStore,
                    useValue: {
                        itvFullListActive: signal(false),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: true },
                },
                {
                    provide: WorkspaceShellRouteStateService,
                    useValue: {
                        currentRoute: route,
                        currentUrl: url,
                        playlists: signal([]),
                        dashboardXtreamContext: signal(null),
                        currentContext: () => route().context,
                        railContext: () => route().context ?? activeAccount(),
                    },
                },
                {
                    provide: WorkspaceShellSearchSyncService,
                    useValue: {
                        searchQuery,
                        appliedSearchQuery,
                        onSearchInput: syncInput,
                        applySearchQuery,
                    },
                },
                { provide: SettingsSearchService, useValue: {} },
            ],
        });
        service = TestBed.inject(WorkspaceShellSearchService);
    });

    it.each([
        '/workspace/xtreams/pl-1/vod',
        '/workspace/xtreams/pl-1/vod/12',
        '/workspace/xtreams/pl-1/series',
        '/workspace/xtreams/pl-1/series/7',
        '/workspace/xtreams/pl-1/vod/12/345',
        // Direct too (C70 A, Hugo, 18 Nov 2026 at 20:05: « La loupe
        // permettrait de rechercher des choses dans tout »): its own field
        // filters the channels.
        '/workspace/xtreams/pl-1/live',
        '/workspace/xtreams/pl-1/live/3',
    ])('on %s the bar opens the account search', (path) => {
        goTo(path);

        expect(service.searchesWholeAccount()).toBe(true);
        expect(service.searchCapability()).toMatchObject({
            enabled: true,
            behavior: 'advanced-only',
            placeholderKey: 'WORKSPACE.SHELL.SEARCH_PLAYLIST_PLACEHOLDER',
            advancedRouteTarget: ['/workspace', 'xtreams', 'pl-1', 'search'],
        });
    });

    it('keeps what is typed in the bar apart from the list', () => {
        searchQuery.set('matrix');

        service.onSearchInput('dune');

        expect(service.barQuery()).toBe('dune');
        expect(syncInput).not.toHaveBeenCalled();
        expect(searchQuery()).toBe('matrix');
    });

    it('never shows the list term in the bar, and opens the account search on Enter, leaving that term alone', () => {
        searchQuery.set('matrix');
        expect(service.barQuery()).toBe('');
        service.onSearchInput(' dune ');

        service.onSearchEnter(' dune ');

        expect(setSearchTerm).toHaveBeenCalledWith('dune');
        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'pl-1', 'search'],
            { queryParams: { q: 'dune' } }
        );
        expect(applySearchQuery).not.toHaveBeenCalled();
        expect(searchQuery()).toBe('matrix');
        expect(service.barQuery()).toBe('');
        // Too late to ask ahead: the page being built asks (measured).
        expect(searchAhead).not.toHaveBeenCalled();
    });

    // 5-RECHERCHE-PREMIERE-FOIS-LENTE-F3: the answer is there at Enter.
    it('asks the account’s database once the typing pauses, from three letters, never at each one', () => {
        jest.useFakeTimers();
        try {
            for (const typed of ['du', 'dun', 'dune']) {
                service.onSearchInput(typed);
                jest.advanceTimersByTime(100);
            }
            expect(searchAhead).not.toHaveBeenCalled();
            jest.advanceTimersByTime(50);
            expect(searchAhead.mock.calls).toEqual([['pl-1', 'dune']]);

            service.onSearchInput('du');
            jest.advanceTimersByTime(1000);
            expect(searchAhead).toHaveBeenCalledTimes(1);

            // Enter leaves it to the page: the pause under way asks nothing.
            service.onSearchInput('dune 2');
            service.onSearchEnter('dune 2');
            jest.advanceTimersByTime(1000);
            expect(searchAhead).toHaveBeenCalledTimes(1);

            // The account Enter would open; Stalker's and lists: never.
            for (const path of [
                '/workspace/downloads',
                '/workspace/stalker/pl-1/itv',
                '/workspace/stalker/pl-1/vod',
                '/workspace/stalker/st-1/actor/976',
                '/workspace/playlists/pl-1/all',
            ]) {
                goTo(path);
                service.onSearchInput('alien');
                jest.advanceTimersByTime(1000);
            }
            expect(searchAhead.mock.calls.slice(1)).toEqual([
                ['pl-9', 'alien'],
            ]);
        } finally {
            jest.useRealTimers();
        }
    });

    it('starts the bar empty on another page or category', () => {
        service.onSearchInput('dune');

        goTo('/workspace/xtreams/pl-1/vod?q=abc');
        expect(service.barQuery()).toBe('dune');

        goTo('/workspace/xtreams/pl-1/vod/12');
        expect(service.barQuery()).toBe('');
    });

    it('gives the page a field that runs the list search the bar ran', () => {
        searchQuery.set('matrix');

        service.listSearch.input('alien');

        expect(syncInput).toHaveBeenCalledWith('alien');
        expect(service.listSearch.query()).toBe('matrix');
    });

    it.each([
        // Stalker's Direct keeps its bar (no list field there).
        ['/workspace/stalker/pl-1/itv', 'remote-search'],
        ['/workspace/stalker/pl-1/vod', 'remote-search'],
        ['/workspace/playlists/pl-1/all', 'local-filter'],
    ])('leaves %s as it was: the bar filters there', (path, behavior) => {
        goTo(path);
        searchQuery.set('matrix');

        expect(service.searchesWholeAccount()).toBe(false);
        expect(service.searchCapability().behavior).toBe(behavior);
        expect(service.barQuery()).toBe('matrix');

        service.onSearchInput('dune');
        expect(syncInput).toHaveBeenCalledWith('dune');
    });

    /*
     * C200 (Hugo, 29 Nov 2026 at 17:33: « quand je suis dans telechargement
     * et que je fais la loupe en haut a droite ca doit cherche par tout dans
     * l'app » ; 17:37: « ca doti chercher dans films , series , telechargement
     * , direct » ; 17:43: « Si je suis dans Favoris […] il faut que ça me dise
     * aussi ceux qui sont dans Favoris »): on Downloads, Favourites and
     * History the bar opens the active account's search too, and says which
     * page it came from (`depuis`), so the results put that page's matches
     * first.
     */
    it.each([
        ['/workspace/downloads', 'downloads'],
        ['/workspace/downloads?filter=movies', 'downloads'],
        ['/workspace/global-favorites', 'global-favorites'],
        ['/workspace/global-recent', 'global-recent'],
        // Accounts too (Hugo, 18:05: « qu'importe l'écran où je suis »).
        ['/workspace/sources', 'sources'],
    ])(
        'on %s the bar opens the active account search, from %s',
        (path, from) => {
            goTo(path);
            searchQuery.set('matrix');

            expect(service.searchesWholeAccount()).toBe(true);
            // C200 b (« Q2, oui »): the page shows its own field, which runs
            // the list search the bar ran there.
            expect(service.listSearch.pageField?.()).toBe(true);
            service.listSearch.input('beta');
            expect(syncInput).toHaveBeenCalledWith('beta');
            syncInput.mockClear();
            expect(service.searchCapability()).toMatchObject({
                enabled: true,
                behavior: 'advanced-only',
                placeholderKey: 'WORKSPACE.SHELL.SEARCH_PLAYLIST_PLACEHOLDER',
                advancedRouteTarget: [
                    '/workspace',
                    'xtreams',
                    'pl-9',
                    'search',
                ],
            });
            expect(service.barQuery()).toBe('');

            service.onSearchInput(' dune ');
            expect(syncInput).not.toHaveBeenCalled();
            expect(service.barQuery()).toBe(' dune ');

            service.onSearchEnter(' dune ');

            expect(setSearchTerm).toHaveBeenCalledWith('dune');
            expect(navigate).toHaveBeenCalledWith(
                ['/workspace', 'xtreams', 'pl-9', 'search'],
                { queryParams: { q: 'dune', depuis: from } }
            );
            expect(applySearchQuery).not.toHaveBeenCalled();
            expect(searchQuery()).toBe('matrix');
        }
    );

    it.each([
        ['no account', null],
        ['a Stalker account', { provider: 'stalker', playlistId: 'st-1' }],
        ['an M3U list', { provider: 'playlists', playlistId: 'm3u-1' }],
    ] as const)(
        'without an Xtream account active (%s), Downloads keeps its filter',
        (_label, account) => {
            activeAccount.set(account as WorkspacePortalContext | null);
            goTo('/workspace/downloads');
            searchQuery.set('matrix');

            expect(service.searchesWholeAccount()).toBe(false);
            expect(service.searchCapability().behavior).toBe('local-filter');
            expect(service.barQuery()).toBe('matrix');
            // No second field for the same `q` (defect #20).
            expect(service.listSearch.pageField?.()).toBe(false);

            service.onSearchInput('dune');
            expect(syncInput).toHaveBeenCalledWith('dune');
        }
    );

    // DEFAUT-NOUVEAUTES-LOUPE: the magnifier was off on « Nouveautés » (Hugo,
    // 29 Nov 2026 at 18:05: « qu'importe l'écran où je suis »). The page has
    // no list to filter: no field of its own, no `depuis` to put first.
    it('on Nouveautés the bar opens the active account search', () => {
        goTo('/workspace/new-titles');

        expect(service.canUseSearch()).toBe(true);
        expect(service.searchesWholeAccount()).toBe(true);
        expect(service.listSearch.pageField?.()).toBe(false);

        service.onSearchEnter(' dune ');

        expect(setSearchTerm).toHaveBeenCalledWith('dune');
        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'pl-9', 'search'],
            { queryParams: { q: 'dune' } }
        );
    });

    it('on Nouveautés the bar stays off without an Xtream account active', () => {
        activeAccount.set({ provider: 'playlists', playlistId: 'm3u-1' });
        goTo('/workspace/new-titles');

        expect(service.searchesWholeAccount()).toBe(false);
        expect(service.canUseSearch()).toBe(false);
    });

    // DEFAUT-ACTEUR-LOUPE: the magnifier was off on an actor's page, reached
    // from the search or a sheet. It searches the account the page is in, not
    // the active one; the page has no list to filter.
    it.each([
        ['/workspace/xtreams/pl-1/actor/976', 'xtreams', 1],
        ['/workspace/xtreams/pl-1/actor/976?from=movie-5', 'xtreams', 1],
        ['/workspace/stalker/st-1/actor/976', 'stalker', 0],
    ] as const)(
        'on an actor page (%s) the bar opens that account search',
        (path, provider, xtreamTerms) => {
            goTo(path);

            expect(service.canUseSearch()).toBe(true);
            expect(service.searchesWholeAccount()).toBe(true);
            expect(service.listSearch.pageField?.()).toBe(false);

            service.onSearchEnter(' dune ');

            expect(navigate).toHaveBeenCalledWith(
                [
                    '/workspace',
                    provider,
                    provider === 'xtreams' ? 'pl-1' : 'st-1',
                    'search',
                ],
                { queryParams: { q: 'dune' } }
            );
            // The Xtream store's term is the Xtream search's alone.
            expect(setSearchTerm).toHaveBeenCalledTimes(xtreamTerms);
        }
    );

    it.each([
        '/workspace/xtreams/pl-1/actor',
        '/workspace/playlists/pl-1/actor/976',
        '/workspace/stalker/st-1/radio',
    ])('keeps the bar off on %s, no page of the app', (path) => {
        goTo(path);

        expect(service.searchesWholeAccount()).toBe(false);
        expect(service.canUseSearch()).toBe(false);
    });

    // C203 (Hugo, 29 Nov 2026 at 18:13: « Quand on est réglage, on cherche
    // que dans réglage »): Settings keeps its own search.
    it.each(['/workspace/settings', '/workspace/settings/playback'])(
        'leaves %s as it was, the account active or not',
        (path) => {
            goTo(path);

            expect(service.searchesWholeAccount()).toBe(false);
            expect(service.searchCapability().behavior).toBe('local-filter');
            expect(service.listSearch.pageField?.()).toBe(false);
        }
    );

    // The same pages inside an Xtream account (« tout autre écran », 18:05):
    // that account's search, with the page's group first.
    it.each([
        ['/workspace/xtreams/pl-1/favorites', 'global-favorites', true],
        ['/workspace/xtreams/pl-1/recent', 'global-recent', true],
        ['/workspace/xtreams/pl-1/downloads', 'downloads', true],
    ] as const)(
        'on %s the bar opens that account search, from %s',
        (path, from, pageField) => {
            goTo(path);
            searchQuery.set('matrix');

            expect(service.searchesWholeAccount()).toBe(true);
            expect(service.listSearch.pageField?.()).toBe(pageField);
            expect(service.searchCapability().behavior).toBe('advanced-only');
            expect(service.barQuery()).toBe('');

            service.onSearchEnter('dune');

            expect(navigate).toHaveBeenCalledWith(
                ['/workspace', 'xtreams', 'pl-1', 'search'],
                {
                    queryParams: {
                        q: 'dune',
                        ...(from ? { depuis: from } : {}),
                    },
                }
            );
            expect(searchQuery()).toBe('matrix');
        }
    );

    it('shows no page field on Films, Series or Direct (their own field)', () => {
        for (const path of [
            '/workspace/xtreams/pl-1/vod',
            '/workspace/xtreams/pl-1/series',
            '/workspace/xtreams/pl-1/live',
        ]) {
            goTo(path);
            expect(service.listSearch.pageField?.()).toBe(false);
        }
    });
});
