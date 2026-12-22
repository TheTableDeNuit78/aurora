import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { PlaybackPositionsState } from './with-playback-positions.feature';
import { withSelection } from './with-selection.feature';

// Hugo's account (19 Nov 2026 at 17:42): even in the provider's order its 80
// « DISNEY+ » channels stand at places 96 to 175 of « Tout ». C84 A (17:50):
// the channels of the platforms' categories go to the bottom of « Tout ».
const channels = [
    { xtream_id: 1, category_id: '1', title: 'TF1' },
    { xtream_id: 2, category_id: '2', title: 'DISNEY+ 1' },
    { xtream_id: 3, category_id: '2', title: 'DISNEY+ 2' },
    { xtream_id: 4, category_id: '1', title: 'France 2' },
    { xtream_id: 5, category_id: '3', title: 'NETFLIX ACTION' },
    { xtream_id: 6, category_id: '4', title: 'HBO' },
    { xtream_id: 7, category_id: '1', title: 'arte' },
];
const createTestStore = () =>
    signalStore(
        { protectedState: false },
        withState({
            liveStreams: channels,
            liveCategories: [
                { category_id: '1', category_name: '|FR| GENERAL' },
                { category_id: '2', category_name: '|EU| DISNEY+ PPV' },
                { category_id: '3', category_name: '|UK| NETFLIX PPV' },
                // A TV channel called « HBO » in a country's category stays.
                { category_id: '4', category_name: '|NA| USA MOVIES' },
            ],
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

describe("Direct: the platforms' channels at the bottom of « Tout » (C84 A)", () => {
    let store: InstanceType<typeof TestStore>;
    const names = () =>
        store.selectItemsFromSelectedCategory().map((row) => row.title);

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

    it('lists them last in the provider order, the others in theirs', () => {
        expect(names()).toEqual([
            'TF1',
            'France 2',
            'HBO',
            'arte',
            'DISNEY+ 1',
            'DISNEY+ 2',
            'NETFLIX ACTION',
        ]);
        expect(store.getPaginatedContent().map((row) => row.xtream_id)).toEqual(
            [1, 4, 6, 7, 2, 3, 5]
        );
    });

    it('keeps them last in both name sorts', () => {
        store.setLiveSortMode('name-asc');
        expect(names()).toEqual([
            'arte',
            'France 2',
            'HBO',
            'TF1',
            'DISNEY+ 1',
            'DISNEY+ 2',
            'NETFLIX ACTION',
        ]);

        store.setLiveSortMode('name-desc');
        expect(names()).toEqual([
            'TF1',
            'HBO',
            'France 2',
            'arte',
            'NETFLIX ACTION',
            'DISNEY+ 2',
            'DISNEY+ 1',
        ]);
    });

    it('keeps them last in a search of « Tout »', () => {
        store.setCategorySearchTerm('a');
        expect(names()).toEqual(['France 2', 'arte', 'NETFLIX ACTION']);
    });

    it('leaves an open category as it is, a platform one too', () => {
        store.setSelectedCategory(2);
        expect(names()).toEqual(['DISNEY+ 1', 'DISNEY+ 2']);

        store.setSelectedCategory(1);
        store.setLiveSortMode('name-asc');
        expect(names()).toEqual(['arte', 'France 2', 'TF1']);
    });
});
