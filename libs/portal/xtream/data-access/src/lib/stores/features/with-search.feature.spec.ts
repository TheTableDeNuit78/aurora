import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import {
    RENDERER_PERFORMANCE_PHASE_HOOK_KEY,
    type RendererPerformancePhaseEvent,
} from '@iptvnator/shared/logging';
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

        store.clearSearchResults();
        expect(store.searchResults()).toEqual([]);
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
        };
        searchContent.mockRejectedValueOnce(new Error('offline'));
        await store.searchContent(search);
        expect(store.searchError()).toBe(true);
        expect(store.isSearching()).toBe(false);

        await store.searchContent(search);
        expect(searchContent).toHaveBeenLastCalledWith(
            'playlist-1',
            'news',
            ['live'],
            true
        );
        expect(store.searchError()).toBe(false);
        expect(store.searchResults()).toHaveLength(1);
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

    it('clears a previous error when the query is cleared', async () => {
        searchContent.mockRejectedValueOnce(new Error('offline'));
        await store.searchContent('news', ['live']);
        await store.searchContent('', ['live']);
        expect(store.searchError()).toBe(false);
    });
});
