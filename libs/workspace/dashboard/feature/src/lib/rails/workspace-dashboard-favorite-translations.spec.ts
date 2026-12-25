import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { DialogService } from '@iptvnator/ui/components';
import { WORKSPACE_SHELL_ACTIONS } from '@iptvnator/workspace/shell/util';
import {
    DashboardDataService,
    DashboardTrendingService,
    DashboardUpcomingService,
    DashboardRecommendationsService,
    type DashboardFavoriteItem,
} from '@iptvnator/workspace/dashboard/data-access';
import { DashboardLiveEpgPresenter } from './dashboard-live-epg.presenter';
import { WorkspaceDashboardRailsComponent } from './workspace-dashboard-rails.component';

describe('dashboard favorite status translations', () => {
    it.each([
        'onLangChange',
        'onDefaultLangChange',
        'onTranslationChange',
    ] as const)(
        'refreshes both rails on %s without reloading favorites',
        (event) => {
            let language = 'en';
            const events = {
                onLangChange: new Subject(),
                onDefaultLangChange: new Subject(),
                onTranslationChange: new Subject(),
            };
            const saved: DashboardFavoriteItem = {
                id: 1,
                favorite_id: 1,
                source: 'xtream',
                playlist_id: 'p',
                category_id: '1',
                xtream_id: 7,
                type: 'movie',
                title: 'Saved',
                added_at: '2026-01-01',
                catalogStatus: 'missing',
            };
            TestBed.configureTestingModule({
                providers: [
                    ...[
                        MatSnackBar,
                        Router,
                        DialogService,
                        WORKSPACE_SHELL_ACTIONS,
                        RuntimeCapabilitiesService,
                        SettingsStore,
                        DashboardTrendingService,
                        DashboardRecommendationsService,
                        DashboardUpcomingService,
                    ].map((provide) => ({ provide, useValue: {} })),
                    {
                        provide: TranslateService,
                        useValue: {
                            ...events,
                            instant: (key: string) => `${language}:${key}`,
                        },
                    },
                    {
                        provide: DashboardDataService,
                        useValue: {
                            globalFavoriteItems: signal([saved]),
                            globalFavoriteLiveItems: signal([
                                {
                                    ...saved,
                                    type: 'live',
                                    catalogStatus: 'unknown',
                                },
                            ]),
                            globalRecentLiveItems: signal([]),
                            getGlobalFavoriteLink: () => [],
                            getGlobalFavoriteNavigationState: () => undefined,
                            // D798: no Xtream account, names as written.
                            playlists: signal([]),
                            reloadGlobalRecentItems: jest.fn(),
                            reloadGlobalFavorites: jest.fn(),
                        },
                    },
                    {
                        provide: DashboardLiveEpgPresenter,
                        useValue: { connect: jest.fn() },
                    },
                ],
            });
            const component = TestBed.runInInjectionContext(
                () => new WorkspaceDashboardRailsComponent()
            );
            expect(component.liveFavoriteCards()[0].subtitle).toBe(
                'en:WORKSPACE.GLOBAL_FAVORITES.CATALOG_UNKNOWN'
            );
            expect(component.favoriteMoviesAndSeriesCards()[0].subtitle).toBe(
                'en:WORKSPACE.GLOBAL_FAVORITES.CATALOG_MISSING'
            );
            language = 'de';
            events[event].next({});
            expect(component.liveFavoriteCards()[0].subtitle).toBe(
                'de:WORKSPACE.GLOBAL_FAVORITES.CATALOG_UNKNOWN'
            );
            expect(component.favoriteMoviesAndSeriesCards()[0].subtitle).toBe(
                'de:WORKSPACE.GLOBAL_FAVORITES.CATALOG_MISSING'
            );
        }
    );
});
