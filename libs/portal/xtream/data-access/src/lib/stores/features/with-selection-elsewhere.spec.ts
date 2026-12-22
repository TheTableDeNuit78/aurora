import { TestBed } from '@angular/core/testing';
import { patchState, signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { PlaybackPositionsState } from './with-playback-positions.feature';
import { withSelection } from './with-selection.feature';

const film = (
    xtream_id: number,
    category_id: string,
    title: string,
    rating = '7'
) => ({ xtream_id, category_id, title, rating, added: String(xtream_id) });

const createTestStore = () =>
    signalStore(
        { protectedState: false },
        withState({
            vodStreams: [
                film(1, '1', 'Alpha'),
                film(2, '2', 'Dune (2021)'),
                film(3, '2', 'Dune 4K (2021)', '3'),
                film(4, '3', 'Dune : deuxième partie (2024)'),
                film(5, '4', 'Dune caché'),
            ],
            vodCategories: [
                { id: 1, category_id: '1', name: 'Action' },
                { id: 2, category_id: '2', name: 'Drames' },
                { id: 3, category_id: '3', name: 'Aventure' },
                { id: 4, category_id: '4', name: 'Cachée', hidden: true },
            ],
            serialStreams: [
                { series_id: 9, category_id: '8', title: 'Lost', added: '1' },
            ],
            serialCategories: [{ id: 8, category_id: '8', name: 'Séries' }],
            contentLoadStateByType: {
                live: 'idle',
                vod: 'ready',
                series: 'ready',
            },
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

// The old D635: an empty search in a category says where the words are.
describe('searchElsewhere', () => {
    let store: InstanceType<typeof TestStore>;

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
        store.setSelectedContentType('vod');
        store.setSelectedCategory(1);
    });

    it('counts the other categories that have the words, the fullest first', () => {
        store.setCategorySearchTerm('dune');
        expect(store.selectItemsFromSelectedCategory()).toEqual([]);
        expect(store.searchElsewhere()).toEqual([
            { name: 'Drames', count: 2 },
            { name: 'Aventure', count: 1 },
        ]);
    });

    it('counts what « Tout » would show: its duplicates', () => {
        store.setCategorySearchTerm('dune');
        store.setMergeDuplicates('vod', true);
        expect(store.searchElsewhere()).toEqual([
            { name: 'Aventure', count: 1 },
            { name: 'Drames', count: 1 },
        ]);
    });

    it('is empty when no film has them, null when there is nothing to say', () => {
        store.setCategorySearchTerm('zzz');
        expect(store.searchElsewhere()).toEqual([]);

        // Something found here, no words, no category, or not loaded yet.
        store.setCategorySearchTerm('alpha');
        expect(store.searchElsewhere()).toBeNull();
        store.setCategorySearchTerm('  ');
        expect(store.searchElsewhere()).toBeNull();
        store.setCategorySearchTerm('zzz');
        store.setSelectedCategory(null);
        store.setCategorySearchTerm('zzz');
        expect(store.searchElsewhere()).toBeNull();
        store.setSelectedCategory(1);
        store.setCategorySearchTerm('zzz');
        patchState(store, {
            contentLoadStateByType: {
                live: 'idle',
                vod: 'loading',
                series: 'ready',
            },
        });
        expect(store.searchElsewhere()).toBeNull();
    });

    it('looks through the series on Series', () => {
        store.setSelectedContentType('series');
        store.setSelectedCategory(7);
        store.setCategorySearchTerm('lost');
        expect(store.searchElsewhere()).toEqual([{ name: 'Séries', count: 1 }]);
    });
});
