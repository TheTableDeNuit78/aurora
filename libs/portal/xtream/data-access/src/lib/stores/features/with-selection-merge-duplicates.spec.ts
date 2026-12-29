import { TestBed } from '@angular/core/testing';
import { signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { PlaybackPositionsState } from './with-playback-positions.feature';
import { mergeWhenOn } from './with-selection-content.util';
import { withSelection } from './with-selection.feature';

// 60 films listed twice (4K first, then FHD), and two bare "Up" rows.
const movies = [
    ...Array.from({ length: 60 }, (_, i) => [
        {
            xtream_id: 2 * i + 1,
            category_id: '1',
            title: `Film ${i + 1} (2020) 4K`,
            added: String(1000 - 2 * i),
        },
        {
            xtream_id: 2 * i + 2,
            category_id: '1',
            title: `Film ${i + 1} (2020) FHD VOSTFR`,
            added: String(999 - 2 * i),
        },
    ]).flat(),
    { xtream_id: 500, category_id: '1', title: 'Up', added: '1' },
    { xtream_id: 501, category_id: '1', title: 'Up', added: '0' },
];
const series = [
    { xtream_id: 900, category_id: '1', title: 'The Boys s04', added: '3' },
    { xtream_id: 901, category_id: '1', title: 'The Boys s05', added: '2' },
    { xtream_id: 902, category_id: '1', title: 'The Boys s05 4K', added: '1' },
];
const createTestStore = () =>
    signalStore(
        { protectedState: false },
        withState({
            vodStreams: movies,
            vodCategories: [{ category_id: '1' }],
            serialStreams: series,
            serialCategories: [{ category_id: '1' }],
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

describe('catalog « Sans doublons » (C61 2 B)', () => {
    let store: InstanceType<typeof TestStore>;
    const ids = () => store.getPaginatedContent().map((row) => row.xtream_id);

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

    it('keeps every row until it is turned on, then each title once, before the render window', () => {
        expect(store.mergeDuplicates()).toEqual({ vod: false, series: false });
        expect(store.selectItemsFromSelectedCategory()).toHaveLength(122);

        store.loadMoreContent();
        store.setMergeDuplicates('vod', true);

        // The first copy in the sorted list (the 4K one), the window anew.
        expect(store.visibleCount()).toBe(50);
        expect(ids().slice(0, 3)).toEqual([1, 3, 5]);
        const all = store.selectItemsFromSelectedCategory();
        expect(all).toHaveLength(62);
        expect(all.slice(-2).map((row) => row.xtream_id)).toEqual([500, 501]);
        expect(store.hasMoreContent()).toBe(true);
        store.loadMoreContent();
        expect(store.getPaginatedContent()).toHaveLength(62);
        expect(store.hasMoreContent()).toBe(false);

        store.setMergeDuplicates('vod', false);
        expect(store.selectItemsFromSelectedCategory()).toHaveLength(122);
    });

    it('is kept for Films and Series apart, and never merges two seasons', () => {
        store.setMergeDuplicates('vod', true);
        store.setSelectedContentType('series');
        expect(store.selectItemsFromSelectedCategory()).toHaveLength(3);

        store.setMergeDuplicates('series', true);
        expect(
            store.selectItemsFromSelectedCategory().map((row) => row.xtream_id)
        ).toEqual([900, 901]);

        store.setSelectedContentType('vod');
        expect(store.mergeDuplicates()).toEqual({ vod: true, series: true });
        expect(store.selectItemsFromSelectedCategory()).toHaveLength(62);
    });

    it('reads the name of a row once, whatever list it is merged in next (5-FILMS-F3)', () => {
        let reads = 0;
        const row = (title: string) => ({
            get title() {
                reads++;
                return title;
            },
        });
        const rows = [row('Dune (2021) 4K'), row('Dune (2021) FHD')];
        const merged = (items: typeof rows) =>
            mergeWhenOn('vod', { vod: true, series: false }, items);

        expect(merged(rows)).toEqual([rows[0]]);
        const once = reads;
        expect(once).toBeGreaterThan(0);

        // A sort or a category hands the same rows in, in a new array.
        expect(merged([...rows].reverse())[0]).toBe(rows[1]);
        expect(reads).toBe(once);
    });

    it('never restores a scroll spot saved on the other list', () => {
        store.loadMoreContent();
        store.saveCatalogScrollState(1200);
        store.setMergeDuplicates('vod', true);
        expect(store.consumeCatalogScrollState()).toBeNull();

        store.setMergeDuplicates('vod', false);
        expect(store.consumeCatalogScrollState()).toBe(1200);
        expect(store.visibleCount()).toBe(100);
    });
});
