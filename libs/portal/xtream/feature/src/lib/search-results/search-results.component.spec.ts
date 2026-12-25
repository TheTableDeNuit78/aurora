import { computed, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    ActivatedRoute,
    NavigationStart,
    Router,
    convertToParamMap,
} from '@angular/router';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { announceContentLanguageChange } from '@iptvnator/services';
import { injectDrawnResults } from './search-drawn-results';
import { SearchResultsComponent } from './search-results.component';
import {
    HIDDEN_TITLES_STORAGE_KEY,
    hiddenTitleKeysOf,
    SearchFilters,
    XtreamContentItem,
    XtreamHiddenTitlesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import {
    ACCOUNT_SEARCH_INITIAL,
    PORTAL_SHEET_PREFETCH,
    RecentSearchesService,
} from '@iptvnator/portal/shared/util';

/** What waits for the picture to be painted. */
const mockPainted: (() => void)[] = [];
jest.mock('@iptvnator/portal/shared/ui', () => ({
    ContentCardComponent: class {},
    SearchLayoutComponent: class {},
    oncePainted: (_view: Window, task: () => void) => {
        mockPainted.push(task);
        return () => undefined;
    },
}));

const DEFAULT_SEARCH_FILTERS: SearchFilters = {
    live: true,
    movie: true,
    series: true,
};

function createSearchItem(
    overrides: Partial<XtreamContentItem> = {}
): XtreamContentItem {
    return {
        id: 1,
        category_id: 123,
        title: 'Matrix',
        rating: '0',
        added: '0',
        poster_url: '',
        xtream_id: 456,
        type: 'movie',
        ...overrides,
    };
}

function createDeferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });

    return { promise, resolve, reject };
}

class MockXtreamStore {
    readonly searchTerm = signal('');
    readonly searchFilters = signal(DEFAULT_SEARCH_FILTERS);
    readonly searchResults = signal<XtreamContentItem[]>([]);
    readonly searchResultsTerm = signal<string | null>(null);
    readonly isSearching = signal(false);
    readonly searchError = signal(false);
    readonly isLoadingContent = signal(false);
    readonly isLoadingCategories = signal(false);
    readonly isImporting = signal(false);
    private readonly hidden = inject(XtreamHiddenTitlesService);
    readonly hiddenTitleKeys = computed(() =>
        hiddenTitleKeysOf(this.hidden.titles())
    );

    setSearchTerm = jest.fn((term: string) => {
        this.searchTerm.set(term);
    });
    updateSearchFilter = jest.fn();
    resetSearchResults = jest.fn();
    clearSearchResults = jest.fn(() => {
        this.searchResults.set([]);
        this.searchResultsTerm.set('');
        this.isSearching.set(false);
    });
    forgetSearchAnswer = jest.fn(() => {
        this.searchResults.set([]);
        this.searchResultsTerm.set(null);
    });
    searchContent = jest.fn();
    prepareSearch = jest.fn();
    setSelectedContentType = jest.fn();
}

// The global search left the app (R3, C215 a, Hugo, 29 Nov 2026 at 20:48):
// this page is the account's search, the bar's loupe.
describe('SearchResultsComponent account search', () => {
    let routerNavigateMock: jest.Mock;
    const prefetchMock = jest.fn();

    beforeEach(() => {
        routerNavigateMock = jest.fn();
        prefetchMock.mockClear();

        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PORTAL_SHEET_PREFETCH,
                    useValue: { prefetch: prefetchMock },
                },
                {
                    provide: XtreamStore,
                    useClass: MockXtreamStore,
                },
                {
                    provide: Router,
                    useValue: {
                        navigate: routerNavigateMock,
                    },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {
                            data: {},
                            queryParamMap: convertToParamMap({ q: '' }),
                        },
                        queryParamMap: of(convertToParamMap({ q: '' })),
                    },
                },
            ],
        });
    });

    it('clears the account search term when the route q param is empty', () => {
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        store.searchTerm.set('matrix');

        const component = TestBed.runInInjectionContext(
            () => new SearchResultsComponent()
        );
        TestBed.flushEffects();

        expect(store.setSearchTerm).toHaveBeenCalledWith('');
        expect(component.searchTerm()).toBe('');
    });

    // C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
    // ect »): a film or series result rested on, or pressed, asks ahead for
    // its sheet with its account; a channel asks nothing.
    it('asks ahead for the sheet of a film or series result, with its account', () => {
        const component = TestBed.runInInjectionContext(
            () => new SearchResultsComponent()
        );

        component.prefetchItem(
            createSearchItem({ playlist_id: 'playlist-1' }),
            false
        );
        component.prefetchItem(
            createSearchItem({
                playlist_id: 'playlist-2',
                type: 'series',
                xtream_id: 9,
                category_id: 4,
            }),
            true
        );
        component.prefetchItem(
            createSearchItem({ playlist_id: 'playlist-1', type: 'live' }),
            true
        );

        expect(prefetchMock.mock.calls).toEqual([
            [
                {
                    kind: 'vod',
                    id: 456,
                    categoryId: 123,
                    playlistId: 'playlist-1',
                },
                false,
            ],
            [
                {
                    kind: 'series',
                    id: 9,
                    categoryId: 4,
                    playlistId: 'playlist-2',
                },
                true,
            ],
        ]);
    });

    it('navigates a selection to its account’s xtream route', () => {
        const component = TestBed.runInInjectionContext(
            () => new SearchResultsComponent()
        );

        component.selectItem(
            createSearchItem({
                playlist_id: 'playlist-1',
            })
        );

        expect(routerNavigateMock).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'playlist-1', 'vod', '123', '456'],
            {
                state: undefined,
            }
        );
    });
});

describe('SearchResultsComponent in-portal result window', () => {
    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: XtreamStore,
                    useClass: MockXtreamStore,
                },
                {
                    provide: Router,
                    useValue: { navigate: jest.fn() },
                },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {
                            data: {},
                            queryParamMap: convertToParamMap({ q: '' }),
                        },
                        queryParamMap: of(convertToParamMap({ q: '' })),
                    },
                },
            ],
        });
    });

    it('windows the full result set, reveals further chunks, and resets on a new result set', () => {
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        const component = TestBed.runInInjectionContext(
            () => new SearchResultsComponent()
        );
        const items = Array.from({ length: 130 }, (_, index) =>
            createSearchItem({
                id: index + 1,
                xtream_id: index + 1,
                title: `Item ${index + 1}`,
            })
        );
        store.searchResults.set(items);

        expect(component.visibleInPortalResults()).toHaveLength(60);
        expect(component.renderedSearchResultsCount()).toBe(60);
        expect(component.hasMoreSearchResults()).toBe(true);

        component.onResultsNearEnd();
        expect(component.visibleInPortalResults()).toHaveLength(120);
        // The layout re-measures on the RENDERED count — it must follow the
        // window, not the constant 130-item total.
        expect(component.renderedSearchResultsCount()).toBe(120);

        component.onResultsNearEnd();
        expect(component.visibleInPortalResults()).toHaveLength(130);
        expect(component.hasMoreSearchResults()).toBe(false);

        // Growing past the total is a no-op.
        component.onResultsNearEnd();
        expect(component.visibleInPortalResults()).toHaveLength(130);

        // The same question answered again (Back, the catalog refreshed)
        // keeps the window: the list never shortens under the reader
        // (DEFAUT-RECHERCHE-PLACE).
        store.searchResults.set([...items]);
        expect(component.visibleInPortalResults()).toHaveLength(130);

        // Another question's answer resets it to the first chunk.
        store.searchTerm.set('item');
        store.searchResults.set(items.slice(0, 90));
        expect(component.visibleInPortalResults()).toHaveLength(60);
        expect(component.hasMoreSearchResults()).toBe(true);
    });

    // 5-RECHERCHE-RETOUR-L-ECRAN-D-ABORD-F6: a Back drew its sixty titles
    // before its first picture, eighteen of them on screen.
    it('comes back on the titles of the screen left, the others once painted', () => {
        const events = new Subject<unknown>();
        let trigger = 'imperative';
        TestBed.overrideProvider(Router, {
            useValue: { events, currentNavigation: () => ({ trigger }) },
        });
        const box = (top: number, bottom: number) =>
            ({ top, bottom }) as DOMRect;
        const page = document.createElement('div');
        page.innerHTML = `<div data-search-titles>${'<i></i>'.repeat(60)}</div>`;
        jest.spyOn(page, 'getBoundingClientRect').mockReturnValue(box(0, 800));
        // Six a row, a row every 300 px.
        page.querySelectorAll('i').forEach((title, index) => {
            const top = Math.floor(index / 6) * 300;
            jest.spyOn(title, 'getBoundingClientRect').mockReturnValue(
                box(top, top + 284)
            );
        });
        Object.defineProperty(page.firstElementChild, 'offsetHeight', {
            value: 3016,
        });
        const open = (whole = false) => {
            const results = TestBed.runInInjectionContext(() =>
                injectDrawnResults(
                    () => question(),
                    () => page,
                    () => whole
                )
            );
            // As the page: its question is a field written further down.
            const question = () => 'ive';
            TestBed.tick();
            return results;
        };

        const typed = open();
        expect([typed.shown(), typed.height()]).toEqual([60, null]);
        expect(mockPainted).toHaveLength(0);

        events.next(new NavigationStart(1, '/sheet', 'imperative'));
        trigger = 'popstate';
        const back = open();
        expect([back.shown(), back.height()]).toEqual([18, 3016]);
        // The window itself is whole: nothing more is asked for.
        expect(back.count()).toBe(60);
        mockPainted.splice(0).forEach((task) => task());
        expect([back.shown(), back.height()]).toEqual([60, null]);

        // The phone's groups come back whole.
        expect(open(true).shown()).toBe(60);

        // « À la télé » gone down to before that picture: every title first.
        const hurried = open();
        expect(hurried.shown()).toBe(18);
        hurried.count.set(90);
        expect(hurried.shown()).toBe(90);
    });

    it('windows the results without Direct’s section titles (idea 7)', () => {
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        const component = TestBed.runInInjectionContext(
            () => new SearchResultsComponent()
        );
        const live = (id: number, title: string) =>
            createSearchItem({ id, xtream_id: id, type: 'live', title });
        store.searchResults.set([
            live(1, '##### GENERAL #####'),
            live(2, 'FR - TF1 FHD ◉'),
            live(3, '##### SPORT #####'),
        ]);
        expect(
            component.visibleInPortalResults().map((item) => item.title)
        ).toEqual(['FR - TF1 FHD ◉']);
        expect(component.renderedSearchResultsCount()).toBe(1);
        expect(component.hasMoreSearchResults()).toBe(false);
    });

    it('takes an unticked type off the screen before the database answers (5-RECHERCHE-FILTRES-F3)', () => {
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        const component = TestBed.runInInjectionContext(
            () => new SearchResultsComponent()
        );
        const rows = ['movie', 'series', 'live', 'movie'].map((type, index) =>
            createSearchItem({ id: index + 1, xtream_id: index + 1, type })
        );
        const shown = () => component.shownSearchResults().map((row) => row.id);
        store.searchResults.set(rows);
        // Nothing to take off: the same list, its window not reset.
        expect(component.shownSearchResults()).toBe(rows);

        store.searchFilters.set({ live: true, movie: false, series: true });
        expect(shown()).toEqual([2, 3]);
        store.searchFilters.set({ live: false, movie: false, series: true });
        expect(shown()).toEqual([2]);

        // Nothing would stay: the rows wait for the answer, which alone says
        // « Aucun résultat ».
        store.searchFilters.set({ live: false, movie: false, series: false });
        expect(shown()).toEqual([1, 2, 3, 4]);
        store.searchResults.set([]);
        expect(shown()).toEqual([]);
    });

    it('leaves out the films and series hidden by hand where « Sans ce que tu as caché » is ticked (C637)', () => {
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        const hidden = TestBed.inject(XtreamHiddenTitlesService);
        const component = TestBed.runInInjectionContext(
            () => new SearchResultsComponent()
        );
        const rows = (
            [
                ['movie', 'AMÉLIE'],
                ['series', 'Amélie'],
                ['live', 'Amélie'],
                ['movie', 'Amélie 2'],
                ['series', 'Wild Cards'],
                ['movie', 'Wild Cards'],
            ] as const
        ).map(([type, title], index) =>
            createSearchItem({
                id: index + 1,
                xtream_id: index + 1,
                type,
                title,
            })
        );
        const shown = () => component.shownSearchResults().map((row) => row.id);
        store.searchResults.set(rows);
        try {
            component.toggleExcludeHidden(true);
            // Nothing hidden: the same list, its window not reset.
            expect(component.shownSearchResults()).toBe(rows);

            hidden.hide('vod', 'Amelie');
            hidden.hide('series', 'Wild Cards');
            expect(shown()).toEqual([2, 3, 4, 6]);
            // Found all the same: no « Me prévenir quand il arrive ».
            expect(component.foundSearchResults()).toBe(rows);

            component.toggleExcludeHidden(false);
            expect(component.shownSearchResults()).toBe(rows);
        } finally {
            localStorage.removeItem('xtream-search-exclude-hidden');
            localStorage.removeItem(HIDDEN_TITLES_STORAGE_KEY);
        }
    });

    it('changes the reset identity on filter-only transitions', () => {
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        const component = TestBed.runInInjectionContext(
            () => new SearchResultsComponent()
        );

        const initialIdentity = component.searchResetIdentity();

        // Same term, different type filters — the result set is replaced, so
        // the identity feeding the layout's near-end latch must change.
        store.searchFilters.set({ live: false, movie: true, series: true });
        expect(component.searchResetIdentity()).not.toBe(initialIdentity);

        const filteredIdentity = component.searchResetIdentity();
        try {
            component.toggleExcludeHidden(true);
            expect(component.searchResetIdentity()).not.toBe(filteredIdentity);
        } finally {
            // toggleExcludeHidden persists; do not leak into other tests.
            localStorage.removeItem('xtream-search-exclude-hidden');
        }
    });
});

describe('SearchResultsComponent search trigger', () => {
    let queryParams: BehaviorSubject<ReturnType<typeof convertToParamMap>>;

    function setUp(initialQuery: string): void {
        queryParams = new BehaviorSubject(
            convertToParamMap({ q: initialQuery })
        );
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamStore, useClass: MockXtreamStore },
                { provide: Router, useValue: { navigate: jest.fn() } },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {
                            data: {},
                            queryParamMap: queryParams.value,
                        },
                        queryParamMap: queryParams.asObservable(),
                    },
                },
            ],
        });
    }

    function searchedTerms(): string[] {
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        return store.searchContent.mock.calls.map(
            ([params]) => (params as { term: string }).term
        );
    }

    afterEach(() => {
        jest.useRealTimers();
    });

    it('queries an applied term at once, without a second debounce', () => {
        // The shell already debounces typing; a second timer here only added
        // 300 ms to every search.
        jest.useFakeTimers();
        setUp('');
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        TestBed.runInInjectionContext(() => new SearchResultsComponent());
        TestBed.flushEffects();

        store.setSearchTerm('system');
        TestBed.flushEffects();

        expect(searchedTerms()).toEqual(['system']);
        expect(jest.getTimerCount()).toBe(0);
    });

    // Hugo, 17 Nov 2026 at 20:30: « totu les trucs etrangers se cache
    // direct » ; « partout ».
    it('runs the same search again when "French content only" changes', () => {
        setUp('');
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        TestBed.runInInjectionContext(() => new SearchResultsComponent());
        TestBed.flushEffects();

        announceContentLanguageChange();
        TestBed.flushEffects();
        expect(searchedTerms()).toEqual([]);

        store.setSearchTerm('system');
        TestBed.flushEffects();
        announceContentLanguageChange();
        TestBed.flushEffects();

        expect(searchedTerms()).toEqual(['system', 'system']);
    });

    it('queries only the route term when the store still holds an older one', () => {
        setUp('system');
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        store.searchTerm.set('matrix');

        TestBed.runInInjectionContext(() => new SearchResultsComponent());
        TestBed.flushEffects();

        expect(searchedTerms()).toEqual(['system']);
    });

    // 5-RECHERCHE-FILTRES-F3: a card's sheet, then Back. The list found
    // before is drawn while the same search runs again; another term's never.
    it.each([
        { left: 'system', waits: false },
        { left: 'matrix', waits: true },
    ])(
        'opens « system » on what « $left » found: the spinner is $waits',
        ({ left, waits }) => {
            jest.useFakeTimers();
            setUp('system');
            const store = TestBed.inject(
                XtreamStore
            ) as unknown as MockXtreamStore;
            store.searchTerm.set(left);
            store.searchResults.set([createSearchItem()]);
            store.searchResultsTerm.set(left);
            store.searchContent.mockImplementation(() =>
                store.isSearching.set(true)
            );

            const component = TestBed.runInInjectionContext(
                () => new SearchResultsComponent()
            );
            TestBed.flushEffects();

            expect(searchedTerms()).toEqual(['system']);
            expect(component.isWaitShown()).toBe(waits);
            expect(component.shownSearchResults()).toHaveLength(waits ? 0 : 1);
        }
    );

    it('keeps a term applied ahead of the URL instead of re-querying the stale q', () => {
        // The shell sets the store term first and writes `q` afterwards; the
        // route sync must not snap the store back to the previous `q`.
        setUp('syst');
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        TestBed.runInInjectionContext(() => new SearchResultsComponent());
        TestBed.flushEffects();
        store.searchContent.mockClear();

        store.setSearchTerm('system');
        TestBed.flushEffects();
        // It searches at each letter: the `q` of the letter before lands late.
        queryParams.next(convertToParamMap({ q: 'syste' }));
        TestBed.flushEffects();
        queryParams.next(convertToParamMap({ q: 'system' }));
        TestBed.flushEffects();

        expect(searchedTerms()).toEqual(['system']);
        expect(store.searchTerm()).toBe('system');
    });

    // An older query that resolves after a newer term is the store's to drop
    // (its request versions: with-search.feature.spec.ts).
    it('empties the results, not the term, when the term becomes too short', () => {
        setUp('');
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        TestBed.runInInjectionContext(() => new SearchResultsComponent());
        TestBed.flushEffects();

        store.setSearchTerm('system');
        TestBed.flushEffects();
        store.searchResults.set([createSearchItem({ title: 'System' })]);
        store.clearSearchResults.mockClear();

        // Two letters still search (idea 117: « M6 »), one does not.
        store.setSearchTerm('sy');
        TestBed.flushEffects();
        expect(store.clearSearchResults).not.toHaveBeenCalled();
        store.setSearchTerm('s');
        TestBed.flushEffects();

        expect(searchedTerms()).toEqual(['system', 'sy']);
        expect(store.clearSearchResults).toHaveBeenCalledTimes(1);
        expect(store.searchResults()).toEqual([]);
        expect(store.searchTerm()).toBe('s');
    });
});

describe('SearchResultsComponent in-portal search and catalog loading', () => {
    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamStore, useClass: MockXtreamStore },
                { provide: Router, useValue: { navigate: jest.fn() } },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {
                            data: {},
                            queryParamMap: convertToParamMap({ q: 'matrix' }),
                        },
                        queryParamMap: of(convertToParamMap({ q: 'matrix' })),
                    },
                },
            ],
        });
    });

    function searchedTerms(store: MockXtreamStore): string[] {
        return store.searchContent.mock.calls.map(
            ([params]) => (params as { term: string }).term
        );
    }

    it('runs a prefilled search again once the catalog has loaded', () => {
        // The in-portal search reads the loaded catalog, so a term applied
        // while it loads would otherwise stay without results.
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        store.isLoadingContent.set(true);
        store.searchContent.mockImplementation(() =>
            store.isSearching.set(true)
        );
        const component = TestBed.runInInjectionContext(
            () => new SearchResultsComponent()
        );
        TestBed.flushEffects();
        expect(searchedTerms(store)).toEqual(['matrix']);
        // 5-TEL-RECHERCHE-REPLIE-TOUT-F8: nothing to ready before the lists.
        expect(store.prepareSearch).not.toHaveBeenCalled();

        // Nothing found yet, and nothing said of it: the page waits, never
        // « Aucun résultat » for a title about to come.
        store.isSearching.set(false);
        store.searchResultsTerm.set('matrix');
        TestBed.flushEffects();
        expect(component.isWaitShown()).toBe(true);
        // Nor once another letter is searched.
        store.isSearching.set(true);
        expect(component.isWaitShown()).toBe(true);
        store.isSearching.set(false);

        store.isLoadingContent.set(false);
        TestBed.flushEffects();

        expect(searchedTerms(store)).toEqual(['matrix', 'matrix']);
        expect(component.isWaitShown()).toBe(true);
        expect(store.prepareSearch).toHaveBeenCalledTimes(1);

        // Two letters keep the start of the page all along (idea 117): no
        // spinner between it and itself.
        store.isLoadingContent.set(true);
        store.setSearchTerm('m6');
        TestBed.flushEffects();
        store.isSearching.set(false);
        store.searchResultsTerm.set('m6');
        expect(component.isWaitShown()).toBe(false);
        store.isLoadingContent.set(false);
        TestBed.flushEffects();

        expect(searchedTerms(store).slice(2)).toEqual(['m6', 'm6']);
        expect(component.isWaitShown()).toBe(false);
    });

    it('searches once when a new term and the loaded catalog arrive together', () => {
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        store.isLoadingContent.set(true);
        TestBed.runInInjectionContext(() => new SearchResultsComponent());
        TestBed.flushEffects();
        store.searchContent.mockClear();

        store.setSearchTerm('matrix reloaded');
        store.isLoadingContent.set(false);
        TestBed.flushEffects();

        expect(searchedTerms(store)).toEqual(['matrix reloaded']);
    });

    it('searches once when the catalog is already loaded', () => {
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;
        TestBed.runInInjectionContext(() => new SearchResultsComponent());
        TestBed.flushEffects();

        expect(searchedTerms(store)).toEqual(['matrix']);
        expect(store.prepareSearch).toHaveBeenCalledTimes(1);
    });
});

// C218 a (Hugo, 29 Nov 2026 at 23:20: « choix 218. A »): the loupe's page
// shows « Avant même de taper », lent by the app.
describe('SearchResultsComponent « Avant même de taper » on the account search', () => {
    class BeforeTypingStub {}
    const recent = { settle: jest.fn(), flush: jest.fn() };

    function configure(
        data: Record<string, unknown>,
        loader: (() => Promise<unknown>) | null,
        q = 'matrix'
    ): void {
        recent.settle.mockClear();
        recent.flush.mockClear();
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamStore, useClass: MockXtreamStore },
                { provide: Router, useValue: { navigate: jest.fn() } },
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {
                            data,
                            queryParamMap: convertToParamMap({ q }),
                        },
                        queryParamMap: of(convertToParamMap({ q })),
                    },
                },
                { provide: ACCOUNT_SEARCH_INITIAL, useValue: loader },
                { provide: RecentSearchesService, useValue: recent },
            ],
        });
    }

    it('gives the layout its own start from the first frame, then shows the app’s once loaded', async () => {
        const loading = createDeferred<unknown>();
        const loader = jest.fn(() => loading.promise);
        configure({}, loader);

        const component = TestBed.runInInjectionContext(
            () => new SearchResultsComponent()
        );

        // No generic « nothing searched » message while it loads.
        expect(component.hasOwnInitialState()).toBe(true);
        expect(component.accountInitial()).toBeNull();
        expect(loader).toHaveBeenCalledTimes(1);

        loading.resolve(BeforeTypingStub);
        await loading.promise;
        await Promise.resolve();

        expect(component.accountInitial()).toBe(BeforeTypingStub);
    });

    it('brings the generic message back when the start cannot load', async () => {
        const loading = createDeferred<unknown>();
        configure({}, () => loading.promise);
        const component = TestBed.runInInjectionContext(
            () => new SearchResultsComponent()
        );

        loading.reject(new Error('chunk failed'));
        await loading.promise.catch(() => undefined);
        await Promise.resolve();

        expect(component.accountInitial()).toBeNull();
        expect(component.hasOwnInitialState()).toBe(false);
    });

    it('keeps the applied term as a last search, and keeps the waiting one on leaving', () => {
        configure({}, () => Promise.resolve(BeforeTypingStub));
        TestBed.runInInjectionContext(() => new SearchResultsComponent());
        TestBed.flushEffects();

        expect(recent.settle.mock.calls).toEqual([['matrix']]);
        expect(recent.flush).not.toHaveBeenCalled();

        TestBed.resetTestingModule();

        expect(recent.flush).toHaveBeenCalledTimes(1);
    });

    // The global search left the app (R3, C215 a): a route that still says
    // `isGlobalSearch` gets the account's search, its start and its last
    // searches like any other.
    it('treats a route still flagged isGlobalSearch as the account search', () => {
        const loader = jest.fn(() => Promise.resolve(BeforeTypingStub));
        configure({ isGlobalSearch: true }, loader);
        const component = TestBed.runInInjectionContext(
            () => new SearchResultsComponent()
        );
        TestBed.flushEffects();
        const store = TestBed.inject(XtreamStore) as unknown as MockXtreamStore;

        expect(loader).toHaveBeenCalledTimes(1);
        expect(component.hasOwnInitialState()).toBe(true);
        expect(recent.settle.mock.calls).toEqual([['matrix']]);
        expect(store.searchContent).toHaveBeenCalledWith(
            expect.objectContaining({ term: 'matrix' })
        );
    });

    it('keeps the generic message when the app lends no start', () => {
        configure({}, null);
        const component = TestBed.runInInjectionContext(
            () => new SearchResultsComponent()
        );
        TestBed.flushEffects();

        expect(component.hasOwnInitialState()).toBe(false);
        expect(recent.settle).not.toHaveBeenCalled();
    });
});
