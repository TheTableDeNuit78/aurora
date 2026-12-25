import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import {
    RENDERER_PERFORMANCE_PHASE_HOOK_KEY,
    type RendererPerformancePhaseEvent,
} from '@iptvnator/shared/logging';
import {
    announceContentLanguageChange,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { XTREAM_DATA_SOURCE } from '../../data-sources/xtream-data-source.interface';
import { withSearch } from './with-search.feature';

jest.mock('@iptvnator/portal/shared/util', () => ({
    createLogger: () => ({ error: jest.fn() }),
}));

const performanceHookSymbol = Symbol.for(RENDERER_PERFORMANCE_PHASE_HOOK_KEY);
const createTestSearchStore = () =>
    signalStore(withState({ playlistId: 'playlist-1' }), withSearch());
let TestSearchStore: ReturnType<typeof createTestSearchStore>;
beforeEach(() => {
    TestSearchStore = createTestSearchStore();
});

function createDeferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, reject, resolve };
}

function setPerformanceHook(
    hook: ((event: RendererPerformancePhaseEvent) => void) | null
): void {
    const target = globalThis as unknown as Record<symbol, unknown>;
    if (hook === null) {
        delete target[performanceHookSymbol];
    } else {
        target[performanceHookSymbol] = hook;
    }
}

describe('withSearch renderer performance markers', () => {
    let searchContent: jest.Mock;
    let store: InstanceType<typeof TestSearchStore>;

    beforeEach(() => {
        searchContent = jest.fn();
        TestBed.configureTestingModule({
            providers: [
                TestSearchStore,
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: { searchContent },
                },
            ],
        });
        store = TestBed.inject(TestSearchStore);
    });

    afterEach(() => setPerformanceHook(null));

    it('marks only the authoritative non-stale result publication', async () => {
        const events: RendererPerformancePhaseEvent[] = [];
        const first = createDeferred<unknown[]>();
        const second = createDeferred<unknown[]>();
        setPerformanceHook((event) => events.push(event));
        searchContent
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);

        const staleSearch = store.searchContent('old', ['live']);
        const authoritativeSearch = store.searchContent('new', ['live']);
        second.resolve([{ xtream_id: 2 }, { xtream_id: 3 }]);
        await authoritativeSearch;
        first.resolve([{ xtream_id: 1 }]);
        await staleSearch;

        expect(store.searchResults()).toEqual([
            { xtream_id: 2 },
            { xtream_id: 3 },
        ]);
        // The page writes « Aucun résultat pour … » with this term.
        expect(store.searchResultsTerm()).toBe('new');
        expect(
            events.map(({ boundary, metadata, outcome, phase }) => ({
                boundary,
                items: metadata?.items,
                outcome,
                phase,
            }))
        ).toEqual([
            {
                boundary: 'start',
                items: 2,
                outcome: undefined,
                phase: 'store.xtream-search-results',
            },
            {
                boundary: 'end',
                items: 2,
                outcome: 'success',
                phase: 'store.xtream-search-results',
            },
        ]);
    });

    it('does not mark an error-state reset', async () => {
        const events: RendererPerformancePhaseEvent[] = [];
        setPerformanceHook((event) => events.push(event));
        searchContent.mockRejectedValue(new Error('search failed'));

        await expect(store.searchContent('query', ['movie'])).resolves.toEqual(
            []
        );

        expect(store.searchResults()).toEqual([]);
        expect(events).toEqual([]);
    });
});

describe('withSearch results and errors', () => {
    let searchContent: jest.Mock;
    let store: InstanceType<typeof TestSearchStore>;

    beforeEach(() => {
        searchContent = jest.fn(async () => [{ xtream_id: 1 }]);
        TestBed.configureTestingModule({
            providers: [
                TestSearchStore,
                { provide: XTREAM_DATA_SOURCE, useValue: { searchContent } },
            ],
        });
        store = TestBed.inject(TestSearchStore);
    });

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19), and with
    // it its clearSearchResults and refreshSearchResults. A retry re-issues
    // the search. clearSearchResults came back with R3 (C215 a) for the
    // loupe's term that becomes too short: see the next test.
    it('retires a search still in flight when the results are reset', async () => {
        const pending = createDeferred<unknown[]>();
        searchContent.mockReturnValueOnce(pending.promise);
        const running = store.searchContent('news', ['live']);

        store.resetSearchResults();
        pending.resolve([{ xtream_id: 1 }]);
        await running;

        expect(store.searchResults()).toEqual([]);
    });

    it('empties the results but keeps the term and filters, and drops a search still in flight', async () => {
        await store.searchContent('news', ['live']);
        store.setSearchTerm('news');
        store.updateSearchFilter('movie', false);
        expect(store.searchResults()).toHaveLength(1);

        const pending = createDeferred<unknown[]>();
        searchContent.mockReturnValueOnce(pending.promise);
        const running = store.searchContent('newsroom', ['live']);
        expect(store.isSearching()).toBe(true);
        // The list on screen is still the one found for « news ».
        expect(store.searchResultsTerm()).toBe('news');

        store.clearSearchResults();
        expect(store.searchResults()).toEqual([]);
        expect(store.searchResultsTerm()).toBe('');
        expect(store.isSearching()).toBe(false);
        expect(store.searchError()).toBe(false);
        expect(store.searchTerm()).toBe('news');
        expect(store.searchFilters()).toEqual({
            live: true,
            movie: false,
            series: true,
        });

        pending.resolve([{ xtream_id: 7 }]);
        await running;
        expect(store.searchResults()).toEqual([]);
        expect(store.isSearching()).toBe(false);
    });

    it('clears the error once the same search succeeds on retry', async () => {
        const search = {
            term: 'news',
            types: ['live'],
            excludeHidden: true,
            nearly: true,
        };
        // The answer it had goes with the failure: nothing left to hold.
        await store.searchContent(search);
        expect(store.searchResultsTerm()).toBe('news');
        searchContent.mockRejectedValueOnce(new Error('offline'));
        await store.searchContent(search);
        expect(store.searchError()).toBe(true);
        expect(store.isSearching()).toBe(false);
        expect(store.searchResults()).toEqual([]);
        expect(store.searchResultsTerm()).toBeNull();

        await store.searchContent(search);
        expect(searchContent).toHaveBeenLastCalledWith(
            'playlist-1',
            'news',
            ['live'],
            true,
            true
        );
        expect(store.searchError()).toBe(false);
        expect(store.searchResults()).toHaveLength(1);
    });

    // 5-RECHERCHE-FILTRES-F3: a last answer now comes back on screen while
    // the next one is read. Hugo, 17 Nov 2026 at 20:30: « totu les trucs
    // etrangers se cache direct ».
    it('forgets what it found when "French content only" changes, whatever the page', async () => {
        TestBed.flushEffects();
        await store.searchContent('news', ['live']);
        expect(store.searchResultsTerm()).toBe('news');

        announceContentLanguageChange();
        TestBed.flushEffects();

        expect(store.searchResults()).toEqual([]);
        expect(store.searchResultsTerm()).toBeNull();
    });

    // 5-RECHERCHE-FILTRE-REMIS-F6: a type ticked back waited for the whole
    // question again, its titles found a moment before.
    it('shows at once what the same question found, asked again all the same', async () => {
        const film = { xtream_id: 1, type: 'movie' };
        const channel = { xtream_id: 2, type: 'live' };
        const ask = (term: string, ...types: string[]) =>
            store.searchContent({ term, types, nearly: true });
        /** What shows while the source has not answered yet. */
        const meanwhile = async (term: string, ...types: string[]) => {
            const late = createDeferred<unknown[]>();
            searchContent.mockReturnValueOnce(late.promise);
            const running = ask(term, ...types);
            const shown = store.searchResults();
            expect(store.isSearching()).toBe(true);
            late.resolve([film]);
            await running;
            // The source's word is the last.
            expect(store.searchResults()).toEqual([film]);
            return shown;
        };
        searchContent.mockResolvedValueOnce([film, channel]);
        await ask('news', 'live', 'movie');
        searchContent.mockResolvedValueOnce([film]);
        await ask('news', 'movie');

        expect(await meanwhile('news', 'movie', 'live')).toEqual([
            film,
            channel,
        ]);

        // Never under another term, nor once the language shown changed.
        searchContent.mockResolvedValueOnce([channel]);
        await ask('newsroom', 'live');
        expect(await meanwhile('newsroom', 'live', 'movie')).toEqual([channel]);
        searchContent.mockResolvedValueOnce([channel]);
        await ask('newsroom', 'live');
        TestBed.flushEffects();
        announceContentLanguageChange();
        TestBed.flushEffects();
        expect(await meanwhile('newsroom', 'live')).toEqual([]);

        // Nor what was asked before that change and answered after it.
        const late = createDeferred<unknown[]>();
        searchContent.mockReturnValueOnce(late.promise);
        const running = ask('newsroom', 'live');
        announceContentLanguageChange();
        TestBed.flushEffects();
        late.resolve([channel]);
        await running;
        searchContent.mockResolvedValueOnce([film]);
        await ask('newsroom', 'movie');
        expect(await meanwhile('newsroom', 'live')).toEqual([film]);

        // Nor after a failure, nor once the account's search starts afresh.
        searchContent.mockRejectedValueOnce(new Error('offline'));
        await ask('newsroom', 'movie');
        expect(await meanwhile('newsroom', 'live')).toEqual([]);
        store.resetSearchResults();
        expect(await meanwhile('newsroom', 'live')).toEqual([]);
    });

    it('does not publish a stale failure over a newer successful search', async () => {
        const old = createDeferred<unknown[]>();
        searchContent.mockReturnValueOnce(old.promise);
        const pending = store.searchContent('old', ['movie']);
        await store.searchContent('new', ['live']);
        old.reject(new Error('late failure'));
        await pending;
        expect(store.searchError()).toBe(false);
        expect(store.searchResults()).toHaveLength(1);
    });

    // 5-RECHERCHE-FILTRES-F3: a search per letter, 60 to 80 ms each on a
    // 153,344-title catalog (22 Dec 2026). A server's searches stay side by
    // side: the two tests above, on the web, would never end otherwise.
    it.each(['answers', 'fails'])(
        'asks the app’s own database one search at a time, then the last term only, when the first %s',
        async (outcome) => {
            jest.spyOn(
                TestBed.inject(RuntimeCapabilitiesService),
                'supportsXtreamSqliteDataSource',
                'get'
            ).mockReturnValue(true);
            const first = createDeferred<unknown[]>();
            searchContent.mockReturnValueOnce(first.promise);

            const searches = ['sta', 'star', 'star w'].map((term) =>
                store.searchContent(term, ['movie'])
            );
            expect(searchContent).toHaveBeenCalledTimes(1);
            expect(store.isSearching()).toBe(true);

            if (outcome === 'fails') first.reject(new Error('locked'));
            else first.resolve([{ xtream_id: 9 }]);
            await Promise.all(searches);

            expect(searchContent.mock.calls.map(([, term]) => term)).toEqual([
                'sta',
                'star w',
            ]);
            expect(store.searchResultsTerm()).toBe('star w');
            expect(store.searchResults()).toEqual([{ xtream_id: 1 }]);
            expect(store.isSearching()).toBe(false);
            expect(store.searchError()).toBe(false);
        }
    );

    // 5-TEL-RECHERCHE-REPLIE-TOUT-F8: the phone folds its titles ahead; the
    // PC's source has nothing to ready (its database has its index).
    it('readies the search of its account where the source can', () => {
        expect(() => store.prepareSearch()).not.toThrow();

        const prepareSearch = jest.fn();
        Object.assign(TestBed.inject(XTREAM_DATA_SOURCE), { prepareSearch });
        store.prepareSearch();
        expect(prepareSearch.mock.calls).toEqual([['playlist-1']]);
        expect(searchContent).not.toHaveBeenCalled();
    });

    // Idea 117: the source ranks what two letters find (the database its
    // French names among them, the web's in `pwa-title-search`).
    it.each([false, true])(
        'shows what two letters find as the source ranked it (database: %s)',
        async (database) => {
            jest.spyOn(
                TestBed.inject(RuntimeCapabilitiesService),
                'supportsXtreamSqliteDataSource',
                'get'
            ).mockReturnValue(database);
            const ranked = [
                { xtream_id: 1, name: 'FR - Jobs (2013)' },
                { xtream_id: 2, name: 'FR - Le Fils à Jo (2010)' },
                { xtream_id: 3, title: 'FR - Jo (1972)' },
            ];
            searchContent.mockResolvedValue(ranked);

            await store.searchContent('jo', ['movie']);

            expect(store.searchResults()).toEqual(ranked);
        }
    );

    it('clears a previous error when the query is cleared', async () => {
        searchContent.mockRejectedValueOnce(new Error('offline'));
        await store.searchContent('news', ['live']);
        await store.searchContent('', ['live']);
        expect(store.searchError()).toBe(false);
    });
});
