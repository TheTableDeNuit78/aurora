import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { PlaylistRefreshActionService } from '@iptvnator/playlist/shared/ui';
import {
    PlaylistDeleteActionService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { DialogService } from '@iptvnator/ui/components';
import { WORKSPACE_SHELL_ACTIONS } from '@iptvnator/workspace/shell/util';
import {
    DashboardDataService,
    DashboardSourceExpiryService,
    DashboardTrendingService,
    DashboardRecommendationsService,
    type DashboardFavoriteItem,
    type GlobalRecentItem,
} from '@iptvnator/workspace/dashboard/data-access';
import { DashboardLiveEpgPresenter } from './dashboard-live-epg.presenter';
import {
    CONTINUE_WATCHING_RAIL_LIMIT,
    RAIL_ITEM_LIMIT,
} from './dashboard-rail.utils';
import { WorkspaceDashboardRailsComponent } from './workspace-dashboard-rails.component';

// The old home page's rows (accueil.md, « Les rangées »; HomePage.tsx:265,
// 266, 519, 785, 819): 24 cards at most — the newest films and series, the
// channels watched last, the favourite channels and the favourite titles.
// « Reprendre » alone stops at 20 (MAX_REPRENDRE, reprendre.ts:20).
describe('dashboard rail lengths', () => {
    const MANY = 30;
    const favorite = (n: number, type: 'movie' | 'live') =>
        ({
            id: n,
            favorite_id: n,
            source: 'xtream',
            playlist_id: 'p',
            category_id: '1',
            xtream_id: n,
            type,
            title: `Title ${n}`,
            added_at: '2026-01-01',
        }) as DashboardFavoriteItem;
    const recent = (n: number, type: 'movie' | 'live') =>
        ({
            id: n,
            source: 'xtream',
            playlist_id: 'p',
            category_id: '1',
            xtream_id: n,
            type,
            title: `Title ${n}`,
            viewed_at: '2026-01-01',
        }) as unknown as GlobalRecentItem;
    const many = <T>(make: (n: number) => T) =>
        Array.from({ length: MANY }, (_, i) => make(i + 1));

    function rails(): WorkspaceDashboardRailsComponent {
        TestBed.configureTestingModule({
            providers: [
                ...[
                    MatDialog,
                    MatSnackBar,
                    Router,
                    Store,
                    DialogService,
                    PlaylistDeleteActionService,
                    PlaylistRefreshActionService,
                    WORKSPACE_SHELL_ACTIONS,
                    RuntimeCapabilitiesService,
                    SettingsStore,
                    DashboardTrendingService,
                    DashboardRecommendationsService,
                ].map((provide) => ({ provide, useValue: {} })),
                {
                    provide: TranslateService,
                    useValue: {
                        onLangChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        instant: (key: string) => key,
                    },
                },
                {
                    provide: DashboardDataService,
                    useValue: {
                        globalFavoriteItems: signal(
                            many((n) => favorite(n, 'movie'))
                        ),
                        globalFavoriteLiveItems: signal(
                            many((n) => favorite(n, 'live'))
                        ),
                        globalRecentLiveItems: signal(
                            many((n) => recent(n, 'live'))
                        ),
                        continueWatchingItems: signal(
                            many((n) => recent(n, 'movie'))
                        ),
                        getGlobalFavoriteLink: () => [],
                        getGlobalFavoriteNavigationState: () => undefined,
                        getPlaybackPositionForItem: () => null,
                        getRecentItemLink: () => [],
                        getRecentItemDetailNavigationState: () => undefined,
                        getRecentItemResumeNavigation: () => null,
                        playlists: signal([]),
                        reloadGlobalRecentItems: jest.fn(),
                        reloadGlobalFavorites: jest.fn(),
                    },
                },
                {
                    provide: DashboardLiveEpgPresenter,
                    useValue: { connect: jest.fn() },
                },
                {
                    provide: DashboardSourceExpiryService,
                    useValue: { facts: signal(new Map()) },
                },
            ],
        });
        return TestBed.runInInjectionContext(
            () => new WorkspaceDashboardRailsComponent()
        );
    }

    it('shows 24 cards in every row but « Reprendre », which keeps 20', () => {
        expect(RAIL_ITEM_LIMIT).toBe(24);
        expect(CONTINUE_WATCHING_RAIL_LIMIT).toBe(20);
        const component = rails();
        expect(component.favoriteMoviesAndSeriesCards()).toHaveLength(24);
        expect(component.liveFavoriteCards()).toHaveLength(24);
        expect(component.recentLiveCards()).toHaveLength(24);
        expect(component.continueWatchingCards()).toHaveLength(20);
    });
});
