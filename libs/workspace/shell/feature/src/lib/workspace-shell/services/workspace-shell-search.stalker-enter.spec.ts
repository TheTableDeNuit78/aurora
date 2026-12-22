import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { parseWorkspaceShellRoute } from '@iptvnator/workspace/shell/util';
import { SettingsSearchService } from '@iptvnator/workspace/shell/util/settings-search';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchSyncService } from './workspace-shell-search-sync.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';

/**
 * C217 a (Hugo, 29 Nov 2026 at 23:20: « Choix 217A »): a Stalker portal's bar
 * does as an Xtream account's — typing still filters the page open, and Enter
 * opens the portal's whole search, Films and Series together, with the term:
 * its only door since « Recherche avancée » left « ⋯ » (R3).
 */
describe('WorkspaceShellSearchService Enter on a Stalker portal (C217 a)', () => {
    let navigate: jest.Mock;
    let applySearchQuery: jest.Mock;

    function setUp(url: string): WorkspaceShellSearchService {
        const route = parseWorkspaceShellRoute(url);
        navigate = jest.fn().mockResolvedValue(true);
        applySearchQuery = jest.fn();
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                WorkspaceShellSearchService,
                { provide: Router, useValue: { navigate } },
                {
                    provide: XtreamStore,
                    useValue: {
                        getSelectedCategory: () => null,
                        selectedCategoryId: () => null,
                        setSearchTerm: jest.fn(),
                    },
                },
                {
                    provide: StalkerStore,
                    useValue: {
                        getSelectedCategoryLabel: signal({
                            name: '',
                            labelKey: null,
                        }),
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
                        currentRoute: signal(route),
                        currentUrl: signal(url),
                        railContext: signal(null),
                        playlists: signal([]),
                        dashboardXtreamContext: signal(null),
                        currentContext: signal(route.context),
                    },
                },
                {
                    provide: WorkspaceShellSearchSyncService,
                    useValue: {
                        searchQuery: signal(''),
                        appliedSearchQuery: signal(''),
                        applySearchQuery,
                        onSearchInput: jest.fn(),
                    },
                },
                { provide: SettingsSearchService, useValue: {} },
            ],
        });
        return TestBed.inject(WorkspaceShellSearchService);
    }

    it('opens the portal search on Films, with the term, from Films', () => {
        setUp('/workspace/stalker/pl-1/vod').onSearchEnter('  Matrix ');

        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'stalker', 'pl-1', 'search'],
            { queryParams: { q: 'Matrix', kind: 'vod' } }
        );
        expect(applySearchQuery).toHaveBeenCalledWith('Matrix');
    });

    it('opens it on Series from Series', () => {
        setUp('/workspace/stalker/pl-1/series').onSearchEnter('Dark');

        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'stalker', 'pl-1', 'search'],
            { queryParams: { q: 'Dark', kind: 'series' } }
        );
    });

    it('opens it from Direct, on its first family', () => {
        setUp('/workspace/stalker/pl-1/itv').onSearchEnter('Arte');

        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'stalker', 'pl-1', 'search'],
            { queryParams: { q: 'Arte' } }
        );
    });

    it('opens it empty on an empty Enter, as an Xtream account does', () => {
        setUp('/workspace/stalker/pl-1/vod').onSearchEnter('   ');

        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'stalker', 'pl-1', 'search'],
            { queryParams: { kind: 'vod' } }
        );
    });

    it('stays on the portal search page, where Enter applies the term', () => {
        setUp('/workspace/stalker/pl-1/search').onSearchEnter('Matrix');

        expect(navigate).not.toHaveBeenCalled();
        expect(applySearchQuery).toHaveBeenCalledWith('Matrix');
    });
});
