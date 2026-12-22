import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { mutedTitleIdOf, withMutedTitles } from './with-muted-titles.feature';
import { PlaybackPositionsState } from './with-playback-positions.feature';
import { withSelection } from './with-selection.feature';

// 60 films listed twice (4K first, then FHD), and a series sharing an id.
const movies = Array.from({ length: 60 }, (_, i) => [
    {
        xtream_id: 2 * i + 1,
        category_id: '1',
        title: `Film ${i + 1} (2020) 4K`,
        added: String(1000 - 2 * i),
    },
    {
        xtream_id: 2 * i + 2,
        category_id: '1',
        title: `Film ${i + 1} (2020) FHD`,
        added: String(999 - 2 * i),
    },
]).flat();
const series = [
    { xtream_id: 1, category_id: '1', title: 'The Boys', added: '2' },
    { xtream_id: 900, category_id: '1', title: 'Dark', added: '1' },
];
const channels = [
    { xtream_id: 11, category_id: '1', title: 'TF1' },
    { xtream_id: 12, category_id: '1', title: 'France 2' },
    { xtream_id: 13, category_id: '1', title: 'M6' },
];
const createTestStore = () =>
    signalStore(
        { protectedState: false },
        withState({
            vodStreams: movies,
            vodCategories: [{ category_id: '1' }],
            serialStreams: series,
            serialCategories: [{ category_id: '1' }],
            liveStreams: channels,
            liveCategories: [{ category_id: '1' }],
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
        withMutedTitles(),
        withSelection()
    );
let TestStore: ReturnType<typeof createTestStore>;
beforeEach(() => {
    TestStore = createTestStore();
});

describe('catalog « Masquer ceux qui ne répondent pas » (C72 A)', () => {
    let store: InstanceType<typeof TestStore>;
    const ids = () =>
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
    });

    it('keeps every film until the switch is on, then hides the muted ones', () => {
        store.setMutedVod('a', new Set([1, 4]));
        expect(store.hideMutedVod()).toBe(false);
        expect(ids()).toHaveLength(120);

        store.setHideMutedVod(true);
        expect(ids()).toHaveLength(118);
        expect(ids().slice(0, 3)).toEqual([2, 3, 5]);
        expect(store.getPaginatedContent()).toHaveLength(50);

        store.setHideMutedVod(false);
        expect(ids()).toHaveLength(120);
    });

    it('follows the list as it grows, and never filters Series', () => {
        store.setHideMutedVod(true);
        store.setMutedVod('a', new Set([1]));
        store.setMutedVod('a', new Set([1, 3]));
        expect(ids().slice(0, 2)).toEqual([2, 4]);

        store.setSelectedContentType('series');
        expect(ids()).toEqual([1, 900]);
    });

    it('never applies one account’s list to another account', () => {
        store.setHideMutedVod(true);
        store.setMutedVod('b', new Set([1, 2]));
        expect(ids()).toHaveLength(120);

        store.setMutedVod('a', new Set([1, 2]));
        expect(ids()).toHaveLength(118);
    });

    it('lets « Sans doublons » keep a title through a copy that answers', () => {
        store.setMergeDuplicates('vod', true);
        store.setMutedVod('a', new Set([1]));
        store.setHideMutedVod(true);

        // Film 1's 4K copy is muted: its FHD copy (2) stands for it.
        expect(ids().slice(0, 2)).toEqual([2, 3]);
        expect(ids()).toHaveLength(60);
    });

    it('hides the muted series with the Series switch only (C103 A)', () => {
        store.setSelectedContentType('series');
        store.setMutedTitles('series', 'a', new Set([900]));
        expect(ids()).toEqual([1, 900]);

        // Films' switch leaves Series alone, and the reverse.
        store.setHideMutedVod(true);
        expect(ids()).toEqual([1, 900]);
        store.setHideMutedVod(false);
        store.setHideMutedTitles('series', true);
        expect(store.hideMutedSeries()).toBe(true);
        expect(ids()).toEqual([1]);

        store.setMutedVod('a', new Set([1]));
        store.setSelectedContentType('vod');
        expect(ids()).toHaveLength(120);
    });

    it('hides the muted channels on Direct, in its list and its count (C103 A)', () => {
        store.setSelectedContentType('live');
        store.setMutedTitles('live', 'a', new Set([12]));
        expect(ids()).toEqual([11, 12, 13]);

        store.setHideMutedTitles('live', true);
        expect(store.hideMutedLive()).toBe(true);
        expect(ids()).toEqual([11, 13]);
        expect(store.liveRootContent()).toHaveLength(2);

        // Another account's list never filters this one.
        store.setMutedTitles('live', 'b', new Set([11]));
        expect(ids()).toEqual([11, 12, 13]);
    });

    it('keeps a series by its own id, never an episode’s (C103 A)', () => {
        expect(mutedTitleIdOf('series', { series_id: 77, stream_id: 5 })).toBe(
            77
        );
        expect(mutedTitleIdOf('vod', { series_id: 77, stream_id: 5 })).toBe(5);
        expect(mutedTitleIdOf('live', { xtream_id: 3, stream_id: 9 })).toBe(3);
        expect(mutedTitleIdOf('series', { xtream_id: 4, series_id: 8 })).toBe(
            4
        );
    });

    it('never restores a scroll spot saved with the switch the other way', () => {
        store.setMutedVod('a', new Set([1]));
        store.loadMoreContent();
        store.saveCatalogScrollState(900);
        store.setHideMutedVod(true);
        expect(store.consumeCatalogScrollState()).toBeNull();

        store.setHideMutedVod(false);
        expect(store.consumeCatalogScrollState()).toBe(900);
    });
});
