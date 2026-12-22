import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { PlaybackPositionsState } from './with-playback-positions.feature';
import { withSelection } from './with-selection.feature';

// Idea 7, C104 B (Hugo, 22 Nov 2026 at 14:56: « tout les faux titres […] il
// faut pas sup des chaines »): the « ##### SPORT ##### » rows a provider files
// among its channels leave Direct — its grid, its lists, its search and its
// counts —, unless the settings show them; a framed row with a guide stays.
const channels = [
    { xtream_id: 1, category_id: '1', title: '##### GENERAL #####' },
    { xtream_id: 2, category_id: '1', title: 'FR - TF1 FHD ◉' },
    { xtream_id: 3, category_id: '1', title: 'FR - FRANCE 2' },
    { xtream_id: 4, category_id: '2', title: '##### SPORT #####' },
    {
        xtream_id: 5,
        category_id: '2',
        title: '##### LIVE EVENT #####',
        epg_channel_id: 'event.fr',
    },
    { xtream_id: 6, category_id: '2', title: 'FR - BEIN SPORTS 1' },
    { xtream_id: 7, category_id: '2', title: 'CAFR - LCN HD ◉' },
    { xtream_id: 8, category_id: '2', title: 'CAFR - LCN HD' },
];
const createTestStore = () =>
    signalStore(
        { protectedState: false },
        withState({
            liveStreams: channels,
            vodStreams: [
                { xtream_id: 20, category_id: '5', title: '##### FILMS #####' },
            ],
            liveCategories: [
                { category_id: '1', category_name: 'GÉNÉRAL' },
                { category_id: '2', category_name: 'SPORT' },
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

describe('Direct hides the section titles filed among its channels (idea 7)', () => {
    let store: InstanceType<typeof TestStore>;
    const shown = signal<boolean | undefined>(undefined);
    const ids = (rows: readonly { xtream_id?: number }[]) =>
        rows.map((row) => row.xtream_id);

    beforeEach(() => {
        shown.set(undefined);
        TestBed.configureTestingModule({
            providers: [
                TestStore,
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: true },
                },
                {
                    provide: SettingsStore,
                    useValue: { showLiveSectionTitles: shown },
                },
            ],
        });
        store = TestBed.inject(TestStore);
        store.setSelectedContentType('live');
    });

    it('leaves them out of « Tout », its header and its grid', () => {
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([
            2, 3, 5, 6, 7,
        ]);
        expect(ids(store.liveRootContent())).toEqual([2, 3, 5, 6, 7]);
        expect(ids(store.getPaginatedContent())).toEqual([2, 3, 5, 6, 7]);
    });

    it('leaves them out of an open category and of a search', () => {
        store.setSelectedCategory(2);
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([5, 6, 7]);
        store.setSelectedCategory(null);
        store.setCategorySearchTerm('sport');
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([6]);
    });

    it('counts a category without them, and its framed twin once', () => {
        const counts = store.getCategoryItemCounts();
        expect(counts.get(1)).toBe(2);
        expect(counts.get(2)).toBe(3);
    });

    it('leaves them out of the recently added channels', () => {
        expect(ids(store.getVisibleContentByType()('live'))).toEqual([
            2, 3, 5, 6, 7, 8,
        ]);
    });

    it('shows them again when the settings ask', () => {
        shown.set(true);
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([
            1, 2, 3, 4, 5, 6, 7,
        ]);
        expect(store.getCategoryItemCounts().get(2)).toBe(4);
    });

    it('leaves Films as it was', () => {
        store.setSelectedContentType('vod');
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([20]);
    });
});
