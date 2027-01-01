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
import { SEARCH_AHEAD_KEPT_MS } from './search-ahead';
import { SEARCH_EXCLUDE_HIDDEN_KEY, withSearch } from './with-search.feature';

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
            true,
            expect.any(AbortSignal)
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

    it('does not publish a stale failure over a newer successful search', async () => {
        const old = createDeferred<unknown[]>();
        searchContent.mockReturnValueOnce(old.promise);
        const pending = store.searchContent('old', ['movie']);
        // 5-TEL-TAPER-RECHERCHE-ATTENTE-F5: the lists in memory are searched
        // at each letter; the letter before is not searched to its end.
        const [stopped] = searchContent.mock.calls[0].slice(-1);
        expect(stopped.aborted).toBe(false);
        await store.searchContent('new', ['live']);
        expect(stopped.aborted).toBe(true);
        const [running] = searchContent.mock.calls[1].slice(-1);
        expect(running.aborted).toBe(false);
        store.clearSearchResults();
        expect(running.aborted).toBe(true);
        await store.searchContent('new', ['live']);
        old.reject(new Error('late failure'));
        await pending;
        expect(store.searchError()).toBe(false);
        expect(store.searchResults()).toHaveLength(1);
    });

    // 5-RECHERCHE-FILTRES-F3: a search per letter, 60 to 80 ms each on a
    // 153,344-title catalog (22 Dec 2026). Off the PC, the next one stops the
    // one before: the two tests above, on the web, would never end otherwise.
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

    // 5-TEL-TAPER-RECHERCHE-ATTENTE-F5: on a slow phone, an answer drawn at
    // each letter brought the last one later than the typing's pause did.
    it('follows the typing while the last answer was drawn in time, on the PC always', async () => {
        const askedWith = async (term: string) => {
            await store.searchContent(term, ['movie']);
            return searchContent.mock.calls.at(-1)?.slice(5);
        };
        const followsAfter = (drawnIn: number): boolean => {
            store.noteAnswerDrawn(drawnIn);
            return store.followsTyping();
        };
        expect(store.followsTyping()).toBe(true);
        expect(followsAfter(81)).toBe(false);
        // The page left and opened again: the phone is no faster.
        store.resetSearchResults();
        expect(store.followsTyping()).toBe(false);
        // No letter to let in between: the search is told to go in one go.
        const signal = expect.any(AbortSignal);
        expect(await askedWith('matrix')).toEqual([signal, true]);
        expect(followsAfter(80)).toBe(true);
        expect(await askedWith('matrix 2')).toEqual([signal]);

        jest.spyOn(
            TestBed.inject(RuntimeCapabilitiesService),
            'supportsXtreamSqliteDataSource',
            'get'
        ).mockReturnValue(true);
        expect(followsAfter(81)).toBe(true);
    });

    // 5-RECHERCHE-PREMIERE-FOIS-LENTE-F3: the bar asks the database before the
    // search page is built, which asked 29 to 44 ms after Enter.
    describe('asked ahead by the bar', () => {
        const TYPES = ['live', 'movie', 'series'];
        const QUESTION = {
            term: 'matrix',
            types: TYPES,
            excludeHidden: false,
            nearly: true,
        };
        let database: jest.SpyInstance;
        const answered = () => new Promise((done) => setTimeout(done));

        beforeEach(() => {
            database = jest
                .spyOn(
                    TestBed.inject(RuntimeCapabilitiesService),
                    'supportsXtreamSqliteDataSource',
                    'get'
                )
                .mockReturnValue(true);
        });

        afterEach(() => {
            jest.restoreAllMocks();
            localStorage.removeItem(SEARCH_EXCLUDE_HIDDEN_KEY);
        });

        it('shows at once the answer already there, once, and asks nothing more', async () => {
            store.searchAhead('playlist-1', 'matrix');
            // The pause of the typing, then Enter: one question.
            store.searchAhead('playlist-1', 'matrix');
            expect(searchContent.mock.calls).toEqual([
                ['playlist-1', 'matrix', TYPES, false, false],
            ]);
            await answered();

            const search = store.searchContent(QUESTION);
            // In the page's first image: no wait, no wheel.
            expect(store.searchResults()).toEqual([{ xtream_id: 1 }]);
            expect(store.searchResultsTerm()).toBe('matrix');
            expect(store.isSearching()).toBe(false);
            await search;
            expect(searchContent).toHaveBeenCalledTimes(1);

            // The lists just read: the page asks again, as before.
            await store.searchContent(QUESTION);
            expect(searchContent).toHaveBeenCalledTimes(2);
        });

        it('waits for the answer on its way, without a second question', async () => {
            const answer = createDeferred<unknown[]>();
            searchContent.mockReturnValueOnce(answer.promise);
            store.searchAhead('playlist-1', 'matrix');

            const search = store.searchContent(QUESTION);
            expect(store.isSearching()).toBe(true);
            answer.resolve([{ xtream_id: 5 }]);
            await search;

            expect(store.searchResults()).toEqual([{ xtream_id: 5 }]);
            expect(store.isSearching()).toBe(false);
            expect(searchContent).toHaveBeenCalledTimes(1);
        });

        const nothing = () => undefined;
        it.each<[string, string, Partial<typeof QUESTION>, () => void]>([
            ['another account', 'playlist-2', {}, nothing],
            ['another word', 'playlist-1', { term: 'matrices' }, nothing],
            ['a type less', 'playlist-1', { types: ['movie'] }, nothing],
            ['hidden left out', 'playlist-1', { excludeHidden: true }, nothing],
            [
                'an answer too old',
                'playlist-1',
                {},
                () => {
                    const later = Date.now() + SEARCH_AHEAD_KEPT_MS;
                    jest.spyOn(Date, 'now').mockReturnValue(later);
                },
            ],
            [
                'French content only, changed',
                'playlist-1',
                {},
                () => {
                    announceContentLanguageChange();
                    TestBed.flushEffects();
                },
            ],
        ])(
            'asks as before for %s',
            async (_what, account, changed, meanwhile) => {
                searchContent.mockResolvedValueOnce([{ xtream_id: 9 }]);
                store.searchAhead(account, 'matrix');
                await answered();
                meanwhile();

                await store.searchContent({ ...QUESTION, ...changed });

                expect(searchContent).toHaveBeenCalledTimes(2);
                expect(store.searchResults()).toEqual([{ xtream_id: 1 }]);
            }
        );

        it.each<[string, () => Promise<unknown[]>]>([
            ['found nothing as typed', async () => []],
            ['failed', () => Promise.reject(new Error('locked'))],
        ])(
            'asks for the nearest titles too when the question ahead %s',
            async (_what, answer) => {
                searchContent.mockImplementationOnce(answer);
                store.searchAhead('playlist-1', 'matrix');

                await store.searchContent(QUESTION);

                expect(searchContent).toHaveBeenCalledTimes(2);
                expect(searchContent).toHaveBeenLastCalledWith(
                    'playlist-1',
                    'matrix',
                    TYPES,
                    false,
                    true
                );
                expect(store.searchError()).toBe(false);
                expect(store.searchResults()).toEqual([{ xtream_id: 1 }]);
            }
        );

        it('asks with what the page has ticked, from two letters, never on the phone', () => {
            store.searchAhead('playlist-1', 'm');
            database.mockReturnValue(false);
            store.searchAhead('playlist-1', 'matrix');
            expect(searchContent).not.toHaveBeenCalled();

            database.mockReturnValue(true);
            store.updateSearchFilter('live', false);
            localStorage.setItem(SEARCH_EXCLUDE_HIDDEN_KEY, 'true');
            store.searchAhead('playlist-1', 'm6');
            expect(searchContent.mock.calls).toEqual([
                ['playlist-1', 'm6', ['movie', 'series'], true, false],
            ]);
        });
    });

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
