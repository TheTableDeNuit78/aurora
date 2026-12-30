import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { parseWorkspaceShellRoute } from '@iptvnator/workspace/shell/util';
import { SettingsSearchService } from '@iptvnator/workspace/shell/util/settings-search';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchSyncService } from './workspace-shell-search-sync.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';

describe('WorkspaceShellSearchService Stalker search status', () => {
    let service: WorkspaceShellSearchService;
    let translate: TranslateService;
    const itvFullListActive = signal(false);

    beforeEach(() => {
        itvFullListActive.set(false);
        const route = parseWorkspaceShellRoute('/workspace/stalker/pl-1/itv');
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                WorkspaceShellSearchService,
                { provide: Router, useValue: { navigate: jest.fn() } },
                { provide: XtreamStore, useValue: {} },
                { provide: StalkerStore, useValue: { itvFullListActive } },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: true },
                },
                {
                    provide: WorkspaceShellRouteStateService,
                    useValue: {
                        currentRoute: signal(route),
                        playlists: signal([]),
                        dashboardXtreamContext: signal(null),
                        currentContext: signal(route.context),
                    },
                },
                {
                    provide: WorkspaceShellSearchSyncService,
                    useValue: {
                        searchQuery: signal('news'),
                        appliedSearchQuery: signal('news'),
                    },
                },
                { provide: SettingsSearchService, useValue: {} },
            ],
        });
        translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            WORKSPACE: {
                SHELL: { SEARCH_STATUS_LOADED_ONLY: 'Loaded channels only' },
            },
        });
        translate.setTranslation('fr', {
            WORKSPACE: {
                SHELL: { SEARCH_STATUS_LOADED_ONLY: 'Chaînes chargées' },
            },
        });
        translate.use('en');
        service = TestBed.inject(WorkspaceShellSearchService);
    });

    it('re-words the loaded-only status after a language switch', () => {
        expect(service.searchStatusLabel()).toBe('Loaded channels only');

        translate.use('fr');

        expect(service.searchStatusLabel()).toBe('Chaînes chargées');
    });

    it('drops the status once the full channel list is there', () => {
        expect(service.searchStatusLabel()).toBe('Loaded channels only');

        itvFullListActive.set(true);

        expect(service.searchStatusLabel()).toBe('');
    });
});
