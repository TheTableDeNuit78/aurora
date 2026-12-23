import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import {
    AccountTitleCountriesService,
    OpenedSheetsService,
} from '@iptvnator/portal/shared/util';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { DialogService } from '@iptvnator/ui/components';
import {
    DEFAULT_DASHBOARD_RAILS_SETTINGS,
    normalizeStalkerDate,
    type DashboardRailsSettings,
} from '@iptvnator/shared/interfaces';
import { WORKSPACE_SHELL_ACTIONS } from '@iptvnator/workspace/shell/util';
import {
    DashboardDataService,
    DashboardRecommendationsService,
    DashboardTrendingService,
    DashboardUpcomingService,
    type DashboardRecentlyAddedItem,
    type GlobalRecentItem,
} from '@iptvnator/workspace/dashboard/data-access';
import { DashboardLiveEpgPresenter } from './dashboard-live-epg.presenter';
import { WorkspaceDashboardRailsComponent } from './workspace-dashboard-rails.component';

// The « Nouveautés » row as the old Aurora's: the title alone under the
// poster when one account feeds it (C49 A), and « NOUVEAU » on what the
// provider added lately and was never played (C46) — Hugo, 17 Nov 2026.
describe('dashboard « Nouveautés » cards', () => {
    // The catalog's `added` (epoch seconds), as the row really gets it:
    // `mapDbRecentlyAddedToItem` hands it on through `normalizeStalkerDate`,
    // an ISO date — not the seconds themselves, which hid (l) (23 Nov 2026).
    const addedAgo = (days: number) =>
        normalizeStalkerDate(
            String(Math.floor((Date.now() - days * 86_400_000) / 1000))
        );
    const added = (
        id: number,
        days: number,
        extra: Partial<DashboardRecentlyAddedItem> = {}
    ): DashboardRecentlyAddedItem => ({
        id,
        title: `Title ${id}`,
        type: 'movie',
        playlist_id: 'p1',
        playlist_name: 'Mock Xtream Portal',
        category_id: '1',
        xtream_id: id,
        added_at: addedAgo(days),
        ...extra,
    });

    function build(options: {
        accounts: number;
        items: DashboardRecentlyAddedItem[];
        history?: Partial<GlobalRecentItem>[];
        rails?: DashboardRailsSettings;
        /** D798: the account's titles a closing country tells apart. */
        apart?: ReadonlySet<string>;
        /** The home page's own rows read (`dashboardReady`). */
        ready?: ReturnType<typeof signal<boolean>>;
    }) {
        const history = signal(options.history ?? []);
        const apart = jest.fn<
            ReadonlySet<string> | null,
            [account: string, listing: string, type: string, ask: boolean]
        >(() => options.apart ?? null);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: AccountTitleCountriesService,
                    useValue: { apart },
                },
                ...[
                    MatSnackBar,
                    Router,
                    DialogService,
                    WORKSPACE_SHELL_ACTIONS,
                    RuntimeCapabilitiesService,
                    DashboardTrendingService,
                    DashboardRecommendationsService,
                    DashboardUpcomingService,
                ].map((provide) => ({ provide, useValue: {} })),
                {
                    provide: SettingsStore,
                    useValue: options.rails
                        ? { dashboardRails: signal(options.rails) }
                        : {},
                },
                {
                    provide: TranslateService,
                    useValue: {
                        onLangChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        instant: (key: string) =>
                            key === 'WORKSPACE.DASHBOARD.NEW_TITLE_BADGE'
                                ? 'NOUVEAU'
                                : key,
                    },
                },
                {
                    provide: DashboardDataService,
                    useValue: {
                        xtreamPlaylistCount: signal(options.accounts),
                        xtreamRecentlyAddedMovies: signal(
                            options.items.filter(
                                (item) => item.type === 'movie'
                            )
                        ),
                        xtreamRecentlyAddedSeries: signal(
                            options.items.filter(
                                (item) => item.type === 'series'
                            )
                        ),
                        globalRecentItems: history,
                        getRecentlyAddedLink: () => [],
                        getRecentlyAddedNavigationState: () => undefined,
                        playlists: signal([
                            { _id: 'p1', serverUrl: 'http://x', importDate: 1 },
                        ]),
                        reloadGlobalRecentItems: jest.fn(),
                        reloadGlobalFavorites: jest.fn(),
                        dashboardReady: options.ready,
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
        return { component, history, apart };
    }

    it('writes no account line, and keeps no room for one, with one account', () => {
        const { component } = build({ accounts: 1, items: [added(1, 40)] });

        expect(component.recentlyAddedShowsAccount()).toBe(false);
        expect(
            component.xtreamRecentlyAddedCards()[0].subtitle
        ).toBeUndefined();
    });

    it('names the account under each poster when several feed the row', () => {
        const { component } = build({ accounts: 2, items: [added(1, 40)] });

        expect(component.recentlyAddedShowsAccount()).toBe(true);
        expect(component.xtreamRecentlyAddedCards()[0].subtitle).toBe(
            'Mock Xtream Portal'
        );
    });

    // D798 (21 Nov 2026): a home card compares its title with its account's,
    // as its card on Films or Series does; the row itself writes it
    // (`dashboard-rail.component.spec.ts`).
    it("gives each card its account's titles told apart by a closing country", () => {
        const apart = new Set(['FR|love island']);
        const { component } = build({
            accounts: 1,
            items: [added(1, 40), added(2, 40, { type: 'series' })],
            apart,
        });
        const [film] = component.xtreamRecentMovieCards();
        const [series] = component.xtreamRecentSeriesCards();

        expect(film.titleCountries?.apart).toBe(apart);
        expect(series.titleCountries?.apart).toBe(apart);
    });

    // 3R-DEMARRAGE-PAYS-APRES-ACCUEIL-F1: the home page asks the database for
    // its countries only once its own rows are in — the database runs one
    // query at a time, and the account's first slice went ahead of the
    // favorites and the newest titles the showcase waits for.
    it('asks for the countries only once the home page’s rows are in', () => {
        const ready = signal(false);
        const { component, apart } = build({
            accounts: 1,
            items: [added(1, 40)],
            apart: new Set(['FR|title 1']),
            ready,
        });

        component.xtreamRecentMovieCards();
        expect(apart).toHaveBeenLastCalledWith(
            'p1',
            expect.any(String),
            'movie',
            false
        );

        ready.set(true);
        component.xtreamRecentMovieCards();
        expect(apart).toHaveBeenLastCalledWith(
            'p1',
            expect.any(String),
            'movie',
            true
        );
    });

    it('keeps the name as written on a card of an account that is not Xtream', () => {
        const { component } = build({
            accounts: 1,
            items: [added(1, 40, { playlist_id: 'm3u' })],
            apart: new Set(['FR|title 1']),
        });

        expect(component.xtreamRecentMovieCards()[0].titleCountries).toBeNull();
    });

    it('marks what was added in the last two weeks and never played', () => {
        const { component, history } = build({
            accounts: 1,
            items: [
                added(1, 2),
                added(2, 20),
                added(3, 5),
                added(4, 1, { type: 'series', xtream_id: 3 }),
            ],
            history: [{ playlist_id: 'p1', xtream_id: 3, type: 'movie' }],
        });

        expect(
            component.xtreamRecentlyAddedCards().map((card) => card.posterBadge)
        ).toEqual(['NOUVEAU', null, null, 'NOUVEAU']);

        // Played since: the mark goes with the next history.
        history.set([
            { playlist_id: 'p1', xtream_id: 3, type: 'movie' },
            { playlist_id: 'p1', xtream_id: 1, type: 'movie' },
        ]);
        expect(
            component.xtreamRecentlyAddedCards().map((card) => card.posterBadge)
        ).toEqual([null, null, null, 'NOUVEAU']);
    });

    // Idée 22, C106 A (Hugo, 22 Nov 2026 at 15:48): « NOUVEAU » leaves a
    // title as soon as its sheet is opened on its account, as on Films.
    it('drops the mark of a title whose sheet was opened on its account', () => {
        localStorage.clear();
        const { component } = build({
            accounts: 1,
            items: [
                added(1, 2),
                added(2, 2),
                added(4, 1, { type: 'series', xtream_id: 4 }),
            ],
        });
        const badges = () =>
            component
                .xtreamRecentlyAddedCards()
                .map((card) => card.posterBadge);
        const sheets = TestBed.inject(OpenedSheetsService);
        sheets.markOpened('p1', 'movie', 2);
        // Another account's sheet, or a film's sheet under the series' id.
        sheets.markOpened('p2', 'movie', 1);
        sheets.markOpened('p1', 'movie', 4);

        expect(badges()).toEqual(['NOUVEAU', null, 'NOUVEAU']);

        sheets.markOpened('p1', 'series', 4);
        expect(badges()).toEqual(['NOUVEAU', null, null]);
    });

    // Hugo's choice C48 A (17 Nov 2026, 19:46): the old Aurora's two rows,
    // « Nouveautés » the films and « Nouvelles séries », each with
    // « Tout voir › » to that account's Films or Séries.
    it('splits the films and the series into their own rows', () => {
        const { component } = build({
            accounts: 1,
            items: [
                added(1, 1),
                added(2, 2, { type: 'series' }),
                added(3, 3),
                added(4, 4, { type: 'series' }),
            ],
        });

        expect(component.xtreamRecentMovieCards().map((c) => c.title)).toEqual([
            'Title 1',
            'Title 3',
        ]);
        expect(component.xtreamRecentSeriesCards().map((c) => c.title)).toEqual(
            ['Title 2', 'Title 4']
        );
        expect(component.xtreamRecentlyAddedCards()).toHaveLength(4);
    });

    it("opens « Tout voir › » on the newest title's account, Films or Séries", () => {
        const { component } = build({
            accounts: 2,
            items: [
                added(1, 1, { playlist_id: 'p2' }),
                added(2, 2),
                added(3, 1, { type: 'series' }),
                added(4, 3, { type: 'series', playlist_id: 'p2' }),
            ],
        });

        expect(component.xtreamRecentMoviesSeeAllLink()).toEqual([
            '/workspace',
            'xtreams',
            'p2',
            'vod',
        ]);
        expect(component.xtreamRecentSeriesSeeAllLink()).toEqual([
            '/workspace',
            'xtreams',
            'p1',
            'series',
        ]);
    });

    // Hugo, 17 Nov 2026 at 21:13: « dans accueil ne jamais montre les
    // sources recement » — even with the old setting still switched on.
    it('never shows the recently used sources on the Home page', () => {
        const { component } = build({
            accounts: 1,
            items: [added(1, 1)],
            rails: {
                ...DEFAULT_DASHBOARD_RAILS_SETTINGS,
                tmdbTrending: false,
                recentSources: true,
            } as DashboardRailsSettings,
        });

        expect(component.dashboardRails()).toEqual({
            ...DEFAULT_DASHBOARD_RAILS_SETTINGS,
            tmdbTrending: false,
        });
        expect(component.railSkeletons).not.toHaveProperty('sources');
    });

    it('gives a row with no title no « Tout voir › »', () => {
        const { component } = build({ accounts: 1, items: [added(1, 1)] });

        expect(component.xtreamRecentSeriesCards()).toEqual([]);
        expect(component.xtreamRecentSeriesSeeAllLink()).toBeNull();
        expect(component.xtreamRecentMoviesSeeAllLink()).not.toBeNull();
    });
});
