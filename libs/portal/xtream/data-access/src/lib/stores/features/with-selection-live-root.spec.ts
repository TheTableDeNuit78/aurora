import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { PlaybackPositionsState } from './with-playback-positions.feature';
import { withSelection } from './with-selection.feature';

// C63 A (Hugo, 18 Nov 2026 at 12:55; started 19 Nov at 17:12): a category of
// Direct keeps the page — its header counts the whole account, as the old
// header did (LivePage.tsx:59-68), whatever the category or the search.
const channels = [
    { xtream_id: 1, category_id: '1', title: 'TF1' },
    { xtream_id: 2, category_id: '2', title: 'DISNEY+ 1' },
    { xtream_id: 3, category_id: '1', title: 'France 2' },
    { xtream_id: 4, category_id: '3', title: 'Hidden' },
];
const createTestStore = () =>
    signalStore(
        { protectedState: false },
        withState({
            liveStreams: channels,
            vodStreams: [{ xtream_id: 9, category_id: '5', title: 'A film' }],
            liveCategories: [
                { category_id: '1', category_name: '|FR| GENERAL' },
                { category_id: '2', category_name: '|EU| DISNEY+ PPV' },
                { category_id: '3', category_name: 'Hidden one', hidden: true },
            ],
            vodCategories: [{ category_id: '5', category_name: 'Films' }],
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

describe("Direct's whole account, for its header (C63 A)", () => {
    let store: InstanceType<typeof TestStore>;
    const root = () => store.liveRootContent().map((row) => row.xtream_id);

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

    it("is « Tout »'s list, platforms last and hidden categories left out", () => {
        expect(root()).toEqual([1, 3, 2]);
    });

    it('does not follow the open category nor the search', () => {
        store.setSelectedCategory(2);
        store.setCategorySearchTerm('disney');
        expect(
            store.selectItemsFromSelectedCategory().map((row) => row.xtream_id)
        ).toEqual([2]);
        expect(root()).toEqual([1, 3, 2]);
    });

    it('is empty outside Direct', () => {
        store.setSelectedContentType('vod');
        expect(root()).toEqual([]);
    });
});
