import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { PlaybackPositionsState } from './with-playback-positions.feature';
import { sortLiveByMode } from './with-selection-content.util';
import { withSelection } from './with-selection.feature';
import {
    XtreamLiveSortMode,
    XtreamSelectionItem,
} from './with-selection.models';

// The provider's order (the base's `ORDER BY id`): 1, 2, 3… The last ones
// added come last from the provider but carry the newest `added` stamp, as the
// NETFLIX channels Hugo saw on top of « Tout » (19 nov. 2026 at 16:51).
// Numbered « 0001 » to « 0060 », a counter: « Chaîne 01 » to « 60 » would be
// one channel multiplied 60 times, which « Tout » sinks (1-m).
const channels = [
    ...Array.from({ length: 60 }, (_, i) => ({
        xtream_id: i + 1,
        category_id: i % 2 ? '2' : '1',
        title: `Chaîne ${String(i + 1).padStart(4, '0')}`,
        added: String(100 + i),
    })),
    { xtream_id: 61, category_id: '1', title: 'NETFLIX ACTION', added: '9000' },
    { xtream_id: 62, category_id: '2', title: 'arte', added: '9001' },
];
const createTestStore = () =>
    signalStore(
        { protectedState: false },
        withState({
            liveStreams: channels,
            liveCategories: [{ category_id: '1' }, { category_id: '2' }],
        }),
        withState<
            PlaybackPositionsState & { currentPlaylist: { id: string } | null }
        >({
            currentPlaylist: { id: 'a' },
            playbackPositions: new Map(),
            seriesPositions: new Map(),
            positionsPlaylistId: 'a',
            positionsLoadState: 'ready',
        }),
        withSelection()
    );
let TestStore: ReturnType<typeof createTestStore>;
beforeEach(() => {
    TestStore = createTestStore();
});

describe('Direct: one sort for the grid and the list (C64 A)', () => {
    let store: InstanceType<typeof TestStore>;
    const ids = () => store.getPaginatedContent().map((row) => row.xtream_id);
    const allIds = () =>
        store.selectItemsFromSelectedCategory().map((row) => row.xtream_id);

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                TestStore,
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: true },
                },
            ],
        });
        store = TestBed.inject(TestStore);
        store.setSelectedContentType('live');
    });

    it('lists « Tout » in the provider order, the old « Numéro de chaîne », not the newest first', () => {
        expect(store.liveSortMode()).toBe('server');
        expect(ids().slice(0, 3)).toEqual([1, 2, 3]);
        expect(allIds().slice(-2)).toEqual([61, 62]);
    });

    it('sorts « Tout » by name either way, then back to the provider order', () => {
        store.setLiveSortMode('name-asc');
        // The channel list's collator: case and accents aside, numbers whole.
        expect(allIds().slice(0, 2)).toEqual([62, 1]);
        expect(allIds().slice(-1)).toEqual([61]);

        store.setLiveSortMode('name-desc');
        expect(allIds().slice(0, 2)).toEqual([61, 60]);
        expect(allIds().slice(-1)).toEqual([62]);

        store.setLiveSortMode('server');
        expect(allIds().slice(0, 3)).toEqual([1, 2, 3]);
    });

    it('sorts a category the same way', () => {
        store.setSelectedCategory(2);
        expect(allIds().slice(0, 2)).toEqual([2, 4]);

        store.setLiveSortMode('name-asc');
        expect(allIds().slice(0, 2)).toEqual([62, 2]);
    });

    it("leaves the header's whole account alone: a sort hands it the same array", () => {
        store.setSelectedCategory(2);
        const account = store.liveRootContent();
        expect(account).toHaveLength(62);

        for (const mode of ['name-asc', 'name-desc', 'server'] as const) {
            store.setLiveSortMode(mode);
            expect(store.liveRootContent()).toBe(account);
        }
    });

    it('starts the window anew on a new sort, and leaves Films alone', () => {
        store.loadMoreContent();
        expect(store.visibleCount()).toBe(100);

        store.setLiveSortMode('server');
        expect(store.visibleCount()).toBe(100);

        store.setLiveSortMode('name-desc');
        expect(store.visibleCount()).toBe(50);
        expect(store.contentSortMode()).toBe('date-desc');
    });

    it('never restores a scroll spot saved under another sort', () => {
        store.loadMoreContent();
        store.saveCatalogScrollState(900);
        store.setLiveSortMode('name-asc');
        expect(store.consumeCatalogScrollState()).toBeNull();

        store.setLiveSortMode('server');
        expect(store.consumeCatalogScrollState()).toBe(900);
    });
});

// Idea 7, C104 A (Hugo, 22 Nov 2026 at 14:56: « cadres sup »): the tile
// writes « NO EVENT STREAMING… » without its « - »; A-Z files it under N.
describe('Direct: A-Z reads the name as the tile writes it (idea 7)', () => {
    const rows = [
        { xtream_id: 1, title: '- NO EVENT STREAMING - | 8K EXCLUSIVE' },
        { xtream_id: 2, title: 'FR - TF1 FHD ◉' },
        { xtream_id: 3, title: 'ARTE' },
        { xtream_id: 4, title: '##### LIVE EVENT #####' },
        { xtream_id: 5, title: 'FR - TF1 FHD' },
    ] as unknown as XtreamSelectionItem[];
    const order = (mode: XtreamLiveSortMode) =>
        sortLiveByMode(rows, mode).map((row) => row.xtream_id);

    it('files a framed name under its first word, ties in the provider order', () => {
        expect(order('name-asc')).toEqual([3, 2, 5, 4, 1]);
        expect(order('name-desc')).toEqual([1, 4, 2, 5, 3]);
        expect(sortLiveByMode(rows, 'server')).toBe(rows);
    });
});
