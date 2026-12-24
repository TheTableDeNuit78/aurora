import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { Store } from '@ngrx/store';
import { of } from 'rxjs';
import {
    createCollectionSources,
    UnifiedCollectionDataService,
    UnifiedFavoritesDataService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import {
    buildCollectionDetailNavigation,
    buildCollectionPortalNavigation,
} from '@iptvnator/portal/shared/ui';
import {
    noteCollectionWrite,
    type UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import {
    SearchFilters,
    XtreamContentItem,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    type DownloadItem,
    DownloadsService,
    HeardFrenchTitles,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { SearchResultsComponent } from './search-results.component';

jest.mock('@iptvnator/portal/shared/ui', () => ({
    ContentCardComponent: class {},
    SearchLayoutComponent: class {},
    buildCollectionDetailNavigation: jest.fn(),
    buildCollectionPortalNavigation: jest.fn(),
}));

const detailNavigation = buildCollectionDetailNavigation as jest.Mock;
const portalNavigation = buildCollectionPortalNavigation as jest.Mock;

class MockXtreamStore {
    readonly playlistId = signal<string | null>('p1');
    readonly searchTerm = signal('');
    readonly searchFilters = signal<SearchFilters>({
        live: true,
        movie: true,
        series: true,
    });
    readonly searchResults = signal<XtreamContentItem[]>([]);
    readonly searchResultsTerm = signal<string | null>(null);
    readonly isSearching = signal(false);
    readonly searchError = signal(false);
    readonly isLoadingContent = signal(false);
    readonly isLoadingCategories = signal(false);
    readonly isImporting = signal(false);

    setSearchTerm = jest.fn((term: string) => this.searchTerm.set(term));
    updateSearchFilter = jest.fn();
    resetSearchResults = jest.fn();
    clearSearchResults = jest.fn();
    forgetSearchAnswer = jest.fn();
    searchContent = jest.fn();
    prepareSearch = jest.fn();
    setSelectedContentType = jest.fn();
}

const DOWNLOADS = [
    {
        id: 1,
        playlistId: 'p1',
        xtreamId: 10,
        contentType: 'vod',
        title: 'Dune',
        posterUrl: 'http://x/dune.jpg',
        keptImages: { 'http://x/dune.jpg': 'file:///dune' },
        status: 'completed',
    },
    {
        id: 2,
        playlistId: 'p1',
        xtreamId: 20,
        contentType: 'episode',
        seriesXtreamId: 42,
        title: 'Dune Prophecy - S01E01 - Pilote',
        status: 'completed',
    },
    {
        id: 3,
        playlistId: 'p2',
        xtreamId: 30,
        contentType: 'vod',
        title: 'Dune',
        status: 'completed',
    },
] as DownloadItem[];

const FAVORITES = [
    {
        uid: 'xtream::p1::7',
        name: 'Dune : deuxième partie',
        contentType: 'movie',
        sourceType: 'xtream',
        playlistId: 'p1',
        playlistName: 'Compte 1',
        xtreamId: 7,
    },
    {
        uid: 'm3u::m1::x',
        name: 'Dune TV',
        contentType: 'live',
        sourceType: 'm3u',
        playlistId: 'm1',
        playlistName: 'Ma liste',
    },
    {
        uid: 'xtream::p1::8',
        name: 'Alien',
        contentType: 'movie',
        sourceType: 'xtream',
        playlistId: 'p1',
        playlistName: 'Compte 1',
        xtreamId: 8,
    },
] as UnifiedCollectionItem[];

const ACCOUNTS = [
    { _id: 's1', title: 'Dune portail', macAddress: '00:1A', portalUrl: 'u' },
    { _id: 'x2', title: 'Autre', serverUrl: 'http://s', username: 'a' },
] as PlaylistMeta[];

describe('SearchResultsComponent — C200 account groups', () => {
    let navigate: jest.Mock;
    let getFavorites: jest.Mock;
    let getRecentItems: jest.Mock;

    function setUp(
        params: Record<string, string>,
        collection?: readonly UnifiedCollectionItem[],
        extraProviders: unknown[] = []
    ) {
        navigate = jest.fn();
        getFavorites = jest.fn().mockResolvedValue(collection ?? FAVORITES);
        getRecentItems = jest
            .fn()
            .mockResolvedValue(collection ?? FAVORITES.slice(0, 1));
        detailNavigation.mockReset();
        portalNavigation.mockReset();
        const paramMap = convertToParamMap(params);
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamStore, useClass: MockXtreamStore },
                {
                    provide: Router,
                    useValue: { navigate, url: '/workspace/xtreams/p1/search' },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {
                            data: {},
                            queryParamMap: paramMap,
                        },
                        queryParamMap: of(paramMap),
                    },
                },
                {
                    provide: DownloadsService,
                    useValue: { settledDownloads: signal(DOWNLOADS) },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: true },
                },
                {
                    provide: Store,
                    useValue: { selectSignal: () => signal(ACCOUNTS) },
                },
                {
                    provide: UnifiedFavoritesDataService,
                    useValue: {
                        getFavorites,
                        membershipUid: (row: UnifiedCollectionItem) => row.uid,
                        isXtreamFavorite: async () => true,
                    },
                },
                {
                    provide: UnifiedRecentDataService,
                    useValue: { getRecentItems },
                },
                ...(extraProviders as never[]),
            ],
        });
        return openSearch();
    }

    function openSearch(): SearchResultsComponent {
        const component = TestBed.runInInjectionContext(
            () => new SearchResultsComponent()
        );
        TestBed.flushEffects();
        return component;
    }

    /** Favoris (or Historique) shows its rows, then is left for the search. */
    async function visitPage(
        mode: 'favorites' | 'recent',
        scope: 'all' | 'playlist' = 'all'
    ): Promise<void> {
        const [page, sources] = TestBed.runInInjectionContext(() => [
            new UnifiedCollectionDataService(),
            createCollectionSources(signal(mode))(),
        ]);
        // The route names the open account whatever the scope.
        await page.load({
            mode,
            scope,
            playlistId: 'p1',
            portalType: 'xtream',
            sources,
        });
        await page.heartsRead();
    }

    async function settle(): Promise<void> {
        await new Promise((resolve) => setTimeout(resolve, 0));
        TestBed.flushEffects();
    }

    function shape(component: SearchResultsComponent) {
        return component.extraGroups().map((group) => ({
            kind: group.kind,
            leads: group.leads,
            ids: [
                ...group.cards.map((card) => card.id),
                ...group.rows.map((row) => row.id),
            ],
        }));
    }

    it('without an origin, adds this account’s downloads after Direct, Films and Séries', () => {
        const component = setUp({ q: 'dune' });

        expect(shape(component)).toEqual([
            {
                kind: 'downloads',
                leads: false,
                ids: ['download-series:42', 'download:1'],
            },
        ]);
        // The film's poster kept on this PC (idea 138).
        expect(component.extraGroups()[0].cards[1].poster_url).toBe(
            'file:///dune'
        );
        expect(component.leadingGroups()).toEqual([]);
        expect(component.trailingGroups().length).toBe(1);
        expect(component.extraResultsCount()).toBe(2);
        expect(getFavorites).not.toHaveBeenCalled();
        expect(getRecentItems).not.toHaveBeenCalled();
    });

    it('from Téléchargements, puts the downloads first', () => {
        const component = setUp({ q: 'dune', depuis: 'downloads' });

        expect(shape(component)).toEqual([
            {
                kind: 'downloads',
                leads: true,
                ids: ['download-series:42', 'download:1'],
            },
        ]);
    });

    it('opens a downloaded series on its window, a file on its sheet', () => {
        const component = setUp({ q: 'dune' });
        const [series, file] = component.extraGroups()[0].cards;

        component.selectItem(series);
        component.selectItem(file);

        expect(navigate.mock.calls).toEqual([
            [
                ['/workspace', 'xtreams', 'p1', 'downloads'],
                { queryParams: { serie: '42' } },
            ],
            [
                ['/workspace', 'xtreams', 'p1', 'downloads', '1'],
                { state: { returnUrl: '/workspace/xtreams/p1/search' } },
            ],
        ]);
    });

    it('from Favoris, reads the favorites of every account and puts the matches first', async () => {
        const component = setUp({ q: 'dune', depuis: 'global-favorites' });
        await settle();

        expect(getFavorites).toHaveBeenCalledWith('all');
        expect(shape(component)).toEqual([
            {
                kind: 'favorites',
                leads: true,
                ids: [
                    'global-favorites:xtream::p1::7',
                    'global-favorites:m3u::m1::x',
                ],
            },
            {
                kind: 'downloads',
                leads: false,
                ids: ['download-series:42', 'download:1'],
            },
        ]);
    });

    // 5-RECHERCHE-GROUPE-FAVORIS-DES-LA-1RE-IMAGE-F3 (24 Dec 2026): read at
    // each opening, the group came after the results and pushed them down.
    describe.each([
        ['global-favorites', 'favorites'],
        ['global-recent', 'recent'],
    ] as const)('from %s, just shown', (depuis, mode) => {
        const reader = () =>
            mode === 'favorites' ? getFavorites : getRecentItems;
        const ids = (component: SearchResultsComponent) =>
            shape(component)
                .filter(({ kind }) => kind === mode)
                .flatMap((group) => group.ids);
        const film = `${depuis}:xtream::p1::7`;
        const channel = `${depuis}:m3u::m1::x`;

        beforeEach(() => {
            setUp({ q: 'dune', depuis }, FAVORITES);
        });

        it('has its group at once; the base, read behind, has the last word', async () => {
            await visitPage(mode);
            let answer: (rows: UnifiedCollectionItem[]) => void = () =>
                undefined;
            reader().mockReturnValueOnce(
                new Promise((resolve) => (answer = resolve))
            );
            const component = openSearch();
            const groups = component.extraGroups();
            expect(ids(component)).toEqual([film, channel]);
            answer(FAVORITES.map((row) => ({ ...row })));
            await settle();
            // The same rows: the cards on screen are not made again.
            expect(component.extraGroups()).toBe(groups);

            reader().mockResolvedValueOnce(FAVORITES.slice(0, 1));
            const next = openSearch();
            expect(ids(next)).toEqual([film, channel]);
            await settle();
            expect(ids(next)).toEqual([film]);

            // Nothing read: what the page showed stays.
            reader().mockRejectedValueOnce(new Error('busy'));
            const unread = openSearch();
            await settle();
            expect(ids(unread)).toEqual([film, channel]);
        });

        // With an account open, the page opens on that account's list.
        it('has the open account’s rows at once, the others’ behind', async () => {
            reader().mockResolvedValueOnce(FAVORITES.slice(0, 1));
            await visitPage(mode, 'playlist');
            const component = openSearch();
            expect(ids(component)).toEqual([film]);
            await settle();
            expect(ids(component)).toEqual([film, channel]);

            // Every account's list, once shown, is the fuller one.
            await visitPage(mode);
            reader().mockResolvedValueOnce(FAVORITES.slice(0, 1));
            await visitPage(mode, 'playlist');
            expect(ids(openSearch())).toEqual([film, channel]);
        });

        it('waits for the base once a favorite changed since', async () => {
            await visitPage(mode);
            noteCollectionWrite('favorites');
            const component = openSearch();
            expect(ids(component)).toEqual([]);
            await settle();
            expect(ids(component)).toEqual([film, channel]);
        });
    });

    it('opens a favorite as the Favoris page does, or on that page', async () => {
        const component = setUp({ q: 'dune', depuis: 'global-favorites' });
        await settle();
        const [film, channel] = component.extraGroups()[0].cards;
        detailNavigation.mockReturnValueOnce({
            link: ['/workspace', 'global-favorites'],
            state: { open: 7 },
        });
        detailNavigation.mockReturnValueOnce(null);
        portalNavigation.mockReturnValueOnce(null);

        component.selectItem(film);
        component.selectItem(channel);

        expect(detailNavigation.mock.calls.map(([mode]) => mode)).toEqual([
            'favorites',
            'favorites',
        ]);
        expect(portalNavigation).toHaveBeenCalledWith(
            FAVORITES[1],
            '/workspace/xtreams/p1/search'
        );
        expect(navigate.mock.calls).toEqual([
            [['/workspace', 'global-favorites'], { state: { open: 7 } }],
            [['/workspace', 'global-favorites']],
        ]);
    });

    it('from Historique, reads the history of every account, in « recent » mode', async () => {
        const component = setUp({ q: 'dune', depuis: 'global-recent' });
        await settle();

        expect(getRecentItems).toHaveBeenCalledWith('all');
        expect(shape(component)[0]).toEqual({
            kind: 'recent',
            leads: true,
            ids: ['global-recent:xtream::p1::7'],
        });
        detailNavigation.mockReturnValueOnce(null);
        portalNavigation.mockReturnValueOnce({
            link: ['/workspace', 'xtreams', 'p1', 'vod', '7'],
            state: {},
        });
        component.selectItem(component.extraGroups()[0].cards[0]);
        expect(detailNavigation).toHaveBeenCalledWith('recent', FAVORITES[0]);
        expect(navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'p1', 'vod', '7'],
            { state: {} }
        );
    });

    // C56 B (Hugo, 18 Nov 2026 at 01:07: « Tu peux me cacher les favoris, les
    // reprises, etc. ») and C142 a (25 Nov at 16:15: « je ne veux pas cacher
    // un film en fr »): a row its own page hides stays out of its group. Seen
    // in the exe on 29 Nov 2026 at 18:53: « AR - Resident Evil » in the
    // Favoris group, « Rien en favori » on the Favoris page.
    it.each([
        ['global-favorites', 'favorites'],
        ['global-recent', 'recent'],
    ])(
        'from %s, leaves out a foreign title its page hides, keeps one heard in French, shows all unticked',
        async (depuis, kind) => {
            const frenchOnly = signal(true);
            const row = (xtreamId: number, name: string) =>
                ({
                    uid: `xtream::p1::${xtreamId}`,
                    name,
                    contentType: 'movie',
                    sourceType: 'xtream',
                    playlistId: 'p1',
                    playlistName: 'Compte 1',
                    xtreamId,
                }) as UnifiedCollectionItem;
            const has = jest.fn(
                (playlistId: string, type: string, xtreamId: number) =>
                    playlistId === 'p1' && type === 'movie' && xtreamId === 11
            );
            const component = setUp(
                { q: 'dune', depuis },
                [
                    row(7, 'Dune : deuxième partie'),
                    row(9, 'AR - Dune (2021)'),
                    row(11, 'EN - Dune Part Two'),
                ],
                [
                    {
                        provide: SettingsStore,
                        useValue: {
                            showFrenchContentOnly: frenchOnly,
                            showLiveSectionTitles: signal(false),
                        },
                    },
                    { provide: HeardFrenchTitles, useValue: { has } },
                ]
            );
            await settle();

            expect(shape(component)[0]).toEqual({
                kind,
                leads: true,
                ids: [`${depuis}:xtream::p1::7`, `${depuis}:xtream::p1::11`],
            });
            frenchOnly.set(false);
            expect(shape(component)[0].ids).toEqual([
                `${depuis}:xtream::p1::7`,
                `${depuis}:xtream::p1::9`,
                `${depuis}:xtream::p1::11`,
            ]);
        }
    );

    // Hugo, 3 Dec 2026 at 15:08 (« je l'a vois pas sur mon tel »): the row's
    // category goes with the question, so a title the PC ranged under
    // « Aussi en français » stays in its group on the phone too.
    it('asks with the row category, so « Aussi en français » keeps a foreign title in the group', async () => {
        const row = (xtreamId: number, name: string, categoryId: string) =>
            ({
                uid: `xtream::p1::${xtreamId}`,
                name,
                contentType: 'movie',
                sourceType: 'xtream',
                playlistId: 'p1',
                playlistName: 'Compte 1',
                xtreamId,
                categoryId,
            }) as UnifiedCollectionItem;
        const has = jest.fn(
            (
                _playlistId: string,
                _type: string,
                _xtreamId: number,
                _title: string,
                categoryId?: unknown
            ) => categoryId === '2000000001'
        );
        const component = setUp(
            { q: 'dune', depuis: 'global-recent' },
            [
                row(9, 'AR - Dune (2021)', '2000000001'),
                row(10, 'AR - Dune 2 (2024)', '5'),
            ],
            [
                {
                    provide: SettingsStore,
                    useValue: {
                        showFrenchContentOnly: signal(true),
                        showLiveSectionTitles: signal(false),
                    },
                },
                { provide: HeardFrenchTitles, useValue: { has } },
            ]
        );
        await settle();

        expect(shape(component)[0].ids).toEqual([
            'global-recent:xtream::p1::9',
        ]);
        expect(has).toHaveBeenCalledWith(
            'p1',
            'movie',
            9,
            'AR - Dune (2021)',
            '2000000001'
        );
    });

    it('from Comptes, lists the matching accounts first, opened as the Comptes page does', () => {
        const component = setUp({ q: 'dune', depuis: 'sources' });
        const [accounts] = component.extraGroups();

        expect(accounts.kind).toBe('sources');
        expect(accounts.leads).toBe(true);
        expect(
            accounts.rows.map(({ title, subtitle }) => [title, subtitle])
        ).toEqual([['Dune portail', 'Stalker']]);
        accounts.rows[0].open();
        expect(navigate).toHaveBeenCalledWith(['/workspace', 'stalker', 's1']);
    });

    // Idea 117: two letters start a name (« un » is inside « Dune »).
    it.each([
        ['du', ['s1'], ['download-series:42', 'download:1']],
        ['un', [], []],
        ['d', [], []],
    ])(
        'finds by « %s » only the names that start with it, in each group',
        (q, accounts, downloads) => {
            const found = shape(setUp({ q, depuis: 'sources' }));
            const idsOf = (kind: string) =>
                found.find((group) => group.kind === kind)?.ids ?? [];

            expect(idsOf('sources')).toEqual(accounts);
            expect(idsOf('downloads')).toEqual(downloads);
        }
    );
});
