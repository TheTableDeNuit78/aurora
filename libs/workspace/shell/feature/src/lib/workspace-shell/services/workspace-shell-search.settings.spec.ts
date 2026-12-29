import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, NEVER } from 'rxjs';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { parseWorkspaceShellRoute } from '@iptvnator/workspace/shell/util';
import { SettingsRevealService } from '@iptvnator/workspace/shell/util/settings-reveal';
import { SEARCH_SETTINGS_PLACEHOLDER } from './helpers/workspace-shell-constants';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchSyncService } from './workspace-shell-search-sync.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';

describe('WorkspaceShellSearchService on settings routes', () => {
    let service: WorkspaceShellSearchService;
    let currentRoute: ReturnType<
        typeof signal<ReturnType<typeof parseWorkspaceShellRoute>>
    >;
    let searchSync: {
        searchQuery: ReturnType<typeof signal<string>>;
        appliedSearchQuery: ReturnType<typeof signal<string>>;
        applySearchQuery: jest.Mock;
    };
    let settingsReveal: { revealBest: jest.Mock };

    beforeEach(() => {
        currentRoute = signal(
            parseWorkspaceShellRoute('/workspace/settings/general')
        );
        searchSync = {
            searchQuery: signal(''),
            appliedSearchQuery: signal(''),
            applySearchQuery: jest.fn(),
        };
        settingsReveal = {
            revealBest: jest.fn((query: string) => query === 'theme'),
        };

        TestBed.configureTestingModule({
            providers: [
                WorkspaceShellSearchService,
                { provide: Router, useValue: { navigate: jest.fn() } },
                {
                    provide: XtreamStore,
                    useValue: {},
                },
                {
                    provide: StalkerStore,
                    useValue: {},
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        onLangChange: NEVER,
                        onDefaultLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: true },
                },
                {
                    provide: WorkspaceShellRouteStateService,
                    useValue: {
                        currentRoute,
                        playlists: signal([]),
                        dashboardXtreamContext: signal(null),
                        currentContext: signal(null),
                        // No account active: Sources keeps its filter (C200
                        // opens the account's search only from an Xtream one).
                        railContext: signal(null),
                    },
                },
                {
                    provide: WorkspaceShellSearchSyncService,
                    useValue: searchSync,
                },
                { provide: SettingsRevealService, useValue: settingsReveal },
            ],
        });
        service = TestBed.inject(WorkspaceShellSearchService);
    });

    it('enables a local settings filter with the settings placeholder', () => {
        expect(service.searchCapability()).toEqual(
            expect.objectContaining({
                enabled: true,
                behavior: 'local-filter',
                searchMode: 'local-filter',
                placeholderKey: SEARCH_SETTINGS_PLACEHOLDER,
            })
        );
        expect(service.canUseSearch()).toBe(true);
    });

    it('opens the best match on Enter without applying the term', () => {
        service.onSearchEnter('  theme ');

        expect(settingsReveal.revealBest).toHaveBeenCalledWith('theme');
        // Applying would start the `q` sync navigation and supersede the
        // reveal navigation.
        expect(searchSync.applySearchQuery).not.toHaveBeenCalled();
    });

    it('applies the term on Enter when nothing matches', () => {
        service.onSearchEnter('zzz ');

        expect(settingsReveal.revealBest).toHaveBeenCalledWith('zzz');
        expect(searchSync.applySearchQuery).toHaveBeenCalledWith('zzz');
    });

    it('leaves Enter on other routes to their own search', () => {
        currentRoute.set(parseWorkspaceShellRoute('/workspace/sources'));

        service.onSearchEnter('theme');

        expect(settingsReveal.revealBest).not.toHaveBeenCalled();
        expect(searchSync.applySearchQuery).toHaveBeenCalledWith('theme');
    });
});
