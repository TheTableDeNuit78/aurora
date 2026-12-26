import { TestBed } from '@angular/core/testing';
import { patchState, signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { accountCountriesApart } from '@iptvnator/shared/m3u-utils';
import { readChannelNamesAhead } from '../../streaming-platforms.util';
import { PlaybackPositionsState } from './with-playback-positions.feature';
import { withSelection } from './with-selection.feature';

// Idea 3 (Hugo, 22 Nov 2026 at 14:56; the old Direct's D303): a channel the
// provider sends twice under the same name shows once in Direct — its first
// row in the list's order —, and counts once in its category.
const channels = [
    { xtream_id: 1, category_id: '1', title: 'FR - FRANCE 2' },
    { xtream_id: 2, category_id: '2', title: 'FR - FRANCE 2' },
    { xtream_id: 3, category_id: '1', title: 'FR - TF1' },
    { xtream_id: 4, category_id: '1', title: 'fr - france  2' },
    { xtream_id: 5, category_id: '3', title: 'FR - TF1' },
    { xtream_id: 6, category_id: '1', title: '' },
    { xtream_id: 7, category_id: '1', title: '' },
    { xtream_id: 8, category_id: '1', title: 'FR - CANAL+ 4K' },
    { xtream_id: 9, category_id: '1', title: 'FR - CANAL+ HD' },
];
const createTestStore = () =>
    signalStore(
        { protectedState: false },
        withState({
            liveStreams: channels,
            vodStreams: [
                { xtream_id: 20, category_id: '5', title: 'Dune (2021)' },
                { xtream_id: 21, category_id: '5', title: 'Dune (2021)' },
            ],
            liveCategories: [
                { category_id: '1', category_name: '|EU| FRANCE GÉNÉRAL' },
                { category_id: '2', category_name: '|EU| FRANCE CARRIBEAN' },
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

describe('Direct shows a channel sent twice under the same name once (idea 3)', () => {
    let store: InstanceType<typeof TestStore>;
    const ids = (rows: readonly { xtream_id?: number }[]) =>
        rows.map((row) => row.xtream_id);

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

    it('keeps the first row of each channel in « Tout », its header and its grid', () => {
        // « FR - CANAL+ 4K » (8) last: « Tout » sinks the 4K channels (1-m,
        // Hugo, 27 Nov 2026 at 02:38: « tous les trucs 4K […] vont tout en bas »).
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([
            1, 3, 6, 7, 9, 8,
        ]);
        expect(ids(store.getPaginatedContent())).toEqual([1, 3, 6, 7, 9, 8]);
        expect(ids(store.liveRootContent())).toEqual([1, 3, 6, 7, 9, 8]);
    });

    it('groups within an open category, and leaves another category its own row', () => {
        store.setSelectedCategory(1);
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([
            1, 3, 6, 7, 8, 9,
        ]);
        store.setSelectedCategory(2);
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([2]);
    });

    it('groups what a search finds', () => {
        store.setCategorySearchTerm('france 2');
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([1]);
    });

    it('counts a channel once in its category', () => {
        const counts = store.getCategoryItemCounts();
        expect(counts.get(1)).toBe(6);
        expect(counts.get(2)).toBe(1);
        expect(counts.get(3)).toBe(1);
    });

    // The lock of 5-DIRECT-F5's second cause: 10 ms of Direct's first opening
    // went to the account's names, read for the counts, then for the countries.
    describe('its names, read in the idle moments (5-DIRECT-F5)', () => {
        type Idle = (idle: { timeRemaining(): number }) => void;
        const scope = globalThis as {
            requestIdleCallback?: (run: Idle) => number;
        };
        let idleQueue: Idle[];
        let reads: number;
        /** A category read again is its count made again. */
        const watched = () =>
            channels.map((row) => {
                const read = (key: 'title' | 'category_id') => ({
                    enumerable: true,
                    get: () => {
                        reads += 1;
                        return row[key];
                    },
                });
                return Object.defineProperties(
                    { ...row },
                    { title: read('title'), category_id: read('category_id') }
                );
            });
        const runIdle = () => {
            while (idleQueue.length)
                idleQueue.shift()?.({ timeRemaining: () => 50 });
        };
        /** What Direct asks of its whole list when it opens. */
        const open = () => {
            store.setSelectedContentType('live');
            const root = store.liveRootContent();
            return {
                root: ids(root),
                counts: [...store.getCategoryItemCounts()],
                apart: [...accountCountriesApart(root)],
            };
        };

        beforeEach(() => {
            reads = 0;
            idleQueue = [];
            scope.requestIdleCallback = (run) => idleQueue.push(run);
            store.setSelectedContentType('vod');
        });
        afterEach(() => delete scope.requestIdleCallback);

        it('opens without reading one, and shows the same', () => {
            patchState(store, { liveStreams: watched() });
            const cold = open();
            expect(reads).toBeGreaterThan(0);

            store.setSelectedContentType('vod');
            patchState(store, { liveStreams: watched() });
            readChannelNamesAhead(store.liveStreams());
            TestBed.tick();
            runIdle();
            // The names are read: the counts and the countries come next.
            TestBed.tick();
            expect(idleQueue).toHaveLength(2);
            runIdle();
            reads = 0;
            expect(open()).toEqual(cold);
            expect(reads).toBe(0);
        });

        it('leaves a newer list to its own reading', () => {
            patchState(store, { liveStreams: watched() });
            readChannelNamesAhead(store.liveStreams());
            runIdle();
            TestBed.tick();
            expect(idleQueue).toHaveLength(2);
            patchState(store, { liveStreams: watched() });
            reads = 0;
            runIdle();
            expect(reads).toBe(0);
        });
    });

    it('leaves Films as it was: two titles of one name show without « Sans doublons »', () => {
        store.setSelectedContentType('vod');
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([20, 21]);
        expect(store.getCategoryItemCounts().get(5)).toBe(2);
    });
});
