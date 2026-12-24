/** @jest-environment-options {"url":"file:///synthetic/web/workspace/global-favorites"} */
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    COLLECTION_RELOAD_STATE_KEY,
    DOWNLOAD_ON_ARRIVAL_STATE_KEY,
    PLAY_ON_ARRIVAL_STATE_KEY,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import {
    CollectionViewStateHistory,
    isCollectionDetailOverList,
    pushOpenCollectionDetailState,
    setupCollectionViewStateSync,
} from './unified-collection-history';

const storage = {
    removeItem: jest.fn(),
    setItem: jest.fn(),
};

beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(window, 'sessionStorage', {
        configurable: true,
        value: storage,
    });
    TestBed.configureTestingModule({});
    window.history.replaceState(
        {
            collectionViewState: {
                selectedContentType: 'movie',
                scope: 'all',
                extra: 'discard',
            },
            navigationId: 12,
            openCollectionDetailItem: { item: 'discard' },
            openLiveCollectionItem: { item: 'discard' },
        },
        ''
    );
});

afterEach(() => {
    TestBed.resetTestingModule();
    jest.restoreAllMocks();
});

function mount(list?: string): void {
    TestBed.runInInjectionContext(() =>
        setupCollectionViewStateSync({
            history: new CollectionViewStateHistory(),
            selectedContentType: signal('movie'),
            scope: signal('all'),
            ...(list
                ? { list: { opened: signal({ id: list }), open: jest.fn() } }
                : {}),
        })
    );
}

test('saves only validated context for this document on pagehide', () => {
    mount();
    window.dispatchEvent(new Event('pagehide'));
    expect(storage.setItem).toHaveBeenCalledWith(
        COLLECTION_RELOAD_STATE_KEY,
        JSON.stringify({
            href: window.location.href,
            collectionViewState: { selectedContentType: 'movie', scope: 'all' },
        })
    );
});

// Idea 122: one of his own lists, open on Favourites.
test('keeps the list open through a reload', () => {
    mount('potes');
    // The entry is written by an effect.
    TestBed.tick();
    window.dispatchEvent(new Event('pagehide'));
    expect(storage.setItem).toHaveBeenCalledWith(
        COLLECTION_RELOAD_STATE_KEY,
        JSON.stringify({
            href: window.location.href,
            collectionViewState: {
                selectedContentType: 'movie',
                scope: 'all',
                list: 'potes',
            },
        })
    );
});

test('opens the list of the entry the browser comes back to, none where it has none', () => {
    const open = jest.fn();
    const sync = TestBed.runInInjectionContext(() =>
        setupCollectionViewStateSync({
            history: new CollectionViewStateHistory(),
            selectedContentType: signal('movie'),
            scope: signal('all'),
            list: { opened: signal<{ id: string } | null>(null), open },
        })
    );
    for (const list of ['potes', 3, undefined]) {
        window.history.replaceState(
            { collectionViewState: { scope: 'all', list } },
            ''
        );
        sync.restore();
    }
    expect(open.mock.calls).toEqual([['potes'], [null], [null]]);
});

test('keeps reload usable when storage writes fail', () => {
    mount();
    storage.setItem.mockImplementationOnce(() => {
        throw new Error('Synthetic full storage');
    });
    expect(() => window.dispatchEvent(new Event('pagehide'))).not.toThrow();
});

test('clears stale handoffs and releases its listener on collection destruction', () => {
    const remove = jest.spyOn(window, 'removeEventListener');
    mount();
    expect(storage.removeItem).toHaveBeenCalledWith(
        COLLECTION_RELOAD_STATE_KEY
    );
    TestBed.resetTestingModule();
    expect(remove).toHaveBeenCalledWith('pagehide', expect.any(Function));
    window.dispatchEvent(new Event('pagehide'));
    expect(storage.setItem).not.toHaveBeenCalled();
});

// The home showcase's « Lire » (Hugo's choice C51 A, 17 Nov 2026) asks one
// title to play on arrival; a title clicked in the list afterwards never does.
it('never carries a play-on-arrival request into a title opened from the list', () => {
    window.history.replaceState(
        {
            navigationId: 12,
            [PLAY_ON_ARRIVAL_STATE_KEY]: true,
            // Films' download round, the same way.
            [DOWNLOAD_ON_ARRIVAL_STATE_KEY]: true,
        },
        ''
    );
    const item = {
        uid: 'xtream:p1:movie:7',
        name: 'Clicked Film',
        contentType: 'movie',
        sourceType: 'xtream',
        playlistId: 'p1',
    } as unknown as UnifiedCollectionItem;

    pushOpenCollectionDetailState(item);

    expect(window.history.state[PLAY_ON_ARRIVAL_STATE_KEY]).toBeUndefined();
    expect(window.history.state[DOWNLOAD_ON_ARRIVAL_STATE_KEY]).toBeUndefined();
    expect(window.history.state.navigationId).toBe(12);
    expect(window.history.state.openCollectionDetailItem.item).toEqual(
        expect.objectContaining({ uid: 'xtream:p1:movie:7' })
    );
    // Its list is right behind it; behind a title opened from it, itself.
    expect(isCollectionDetailOverList(window.history.state)).toBe(true);
    pushOpenCollectionDetailState(item);
    expect(isCollectionDetailOverList(window.history.state)).toBe(false);
    window.history.go(-2);
});
