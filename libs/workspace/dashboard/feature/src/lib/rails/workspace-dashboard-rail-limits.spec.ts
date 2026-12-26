import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import {
    RuntimeCapabilitiesService,
    SettingsStore,
    tellTmdbTitleChoice,
    tmdbMatchTitleKey,
    type TmdbMatchChoice,
} from '@iptvnator/services';
import { DialogService } from '@iptvnator/ui/components';
import { WORKSPACE_SHELL_ACTIONS } from '@iptvnator/workspace/shell/util';
import {
    DashboardDataService,
    DashboardTrendingService,
    DashboardUpcomingService,
    DashboardRecommendationsService,
    type DashboardFavoriteItem,
    type GlobalRecentItem,
} from '@iptvnator/workspace/dashboard/data-access';
import { DashboardHeroTmdbService } from './dashboard-hero-tmdb.service';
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
            poster_url: `https://p/poster-${n}.jpg`,
            backdrop_url: `https://p/wide-${n}.jpg`,
            viewed_at: '2026-01-01',
        }) as unknown as GlobalRecentItem;
    const many = <T>(make: (n: number) => T) =>
        Array.from({ length: MANY }, (_, i) => make(i + 1));

    function rails(tmdb = {}): WorkspaceDashboardRailsComponent {
        TestBed.configureTestingModule({
            providers: [
                { provide: DashboardHeroTmdbService, useValue: tmdb },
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
                        hasNewEpisode: () => false,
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

    // DEFAUT-VITRINE-IMAGE-DE-L-ANCIEN-FILM-F7: a row keeps the wide image of
    // the first match, the one he then put right on the sheet.
    it('wears in « Reprendre » the wide image of the film chosen on the sheet', () => {
        const chosen = { backdropUrl: 'https://tmdb/chosen.jpg' };
        const component = rails({
            answers: new Map([['Title 1', chosen]]),
            isEnabled: () => true,
            keyFor: ({ title }: { title: string }) => title,
        });
        const images = () =>
            component
                .continueWatchingCards()
                .slice(0, 2)
                .map((card) => card.imageUrl);
        const choose = (choice: TmdbMatchChoice | null) => {
            const key = tmdbMatchTitleKey('movie', 'Title 1') as string;
            if (choice) localStorage.setItem(key, JSON.stringify(choice));
            else localStorage.removeItem(key);
            const title = 'Title 1';
            tellTmdbTitleChoice({ mediaType: 'movie', title, choice });
        };
        const second = 'https://p/wide-2.jpg';
        expect(images()).toEqual(['https://p/wide-1.jpg', second]);
        choose({ mode: 'manual', tmdbId: 2, title: 'Chosen' });
        expect(images()).toEqual(['https://tmdb/chosen.jpg', second]);
        choose({ mode: 'provider' });
        expect(images()).toEqual(['https://p/poster-1.jpg', second]);
        choose(null);
        expect(images()).toEqual(['https://p/wide-1.jpg', second]);
    });
});
