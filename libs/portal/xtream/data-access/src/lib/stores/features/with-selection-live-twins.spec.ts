import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { patchState, signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { AURORA_LIVE_VERSIONS_STORAGE_KEY } from '@iptvnator/shared/interfaces';
import { XtreamLiveVersionsService } from '../../services/xtream-live-versions.service';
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
/** « Une seule ligne par chaîne » (idea 44). */
const oneLinePerChannel = signal(true);
const ids = (rows: readonly { xtream_id?: number }[]) =>
    rows.map((row) => row.xtream_id);

beforeEach(() => {
    localStorage.removeItem(AURORA_LIVE_VERSIONS_STORAGE_KEY);
    oneLinePerChannel.set(true);
    TestStore = createTestStore();
    TestBed.configureTestingModule({
        providers: [
            TestStore,
            {
                provide: RuntimeCapabilitiesService,
                useValue: { supportsXtreamSqliteDataSource: true },
            },
            { provide: SettingsStore, useValue: { oneLinePerChannel } },
        ],
    });
});

describe('Direct shows a channel sent twice under the same name once (idea 3)', () => {
    let store: InstanceType<typeof TestStore>;

    beforeEach(() => {
        // What it still does with the versions on their own lines.
        oneLinePerChannel.set(false);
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

    it('leaves Films as it was: two titles of one name show without « Sans doublons »', () => {
        store.setSelectedContentType('vod');
        expect(ids(store.selectItemsFromSelectedCategory())).toEqual([20, 21]);
        expect(store.getCategoryItemCounts().get(5)).toBe(2);
    });
});

// Idea 44 (IDEES-DEC-2026.md; Hugo, 23 Dec 2026 at 00:13: « les 62 idees »):
// one line per channel, and a small menu changes its version.
describe('Direct shows one line per channel, whatever its versions (idea 44)', () => {
    let store: InstanceType<typeof TestStore>;
    let versions: XtreamLiveVersionsService;
    const row = (id: number) =>
        store.liveStreams().find(({ xtream_id }) => xtream_id === id) as never;
    const shown = () => ids(store.selectItemsFromSelectedCategory());

    beforeEach(() => {
        store = TestBed.inject(TestStore);
        versions = TestBed.inject(XtreamLiveVersionsService);
        store.setSelectedContentType('live');
    });

    it('joins the 4K and the HD of a channel in « Tout », a category and its count', () => {
        // The HD (9): the first of the provider is the 4K (8).
        expect(shown()).toEqual([1, 3, 6, 7, 9]);
        expect(ids(store.getPaginatedContent())).toEqual([1, 3, 6, 7, 9]);
        expect(ids(store.liveRootContent())).toEqual([1, 3, 6, 7, 9]);
        expect(ids(store.liveVersionRows())).toContain(8);
        store.setSelectedCategory(1);
        expect(shown()).toEqual([1, 3, 6, 7, 9]);
        expect(store.getCategoryItemCounts().get(1)).toBe(5);

        oneLinePerChannel.set(false);
        expect(shown()).toEqual([1, 3, 6, 7, 8, 9]);
        expect(store.getCategoryItemCounts().get(1)).toBe(6);
    });

    it('shows the version open, else the one chosen, else the one with a star', () => {
        versions.setStarred(new Set([8]));
        expect(shown()).toEqual([1, 3, 6, 7, 8]);
        versions.choose(row(9));
        expect(shown()).toEqual([1, 3, 6, 7, 9]);
        store.setSelectedItem(row(8));
        expect(shown()).toEqual([1, 3, 6, 7, 8]);
        // Kept by its name, for the next start.
        expect(localStorage.getItem(AURORA_LIVE_VERSIONS_STORAGE_KEY)).toBe(
            JSON.stringify([['fr|canal+', 'fr - canal+ hd']])
        );
    });

    // The lock of the cause: a channel opened does not paint the grid again.
    it('keeps the same list while its lines show the same versions', () => {
        const before = store.selectItemsFromSelectedCategory();
        store.setSelectedItem(row(1));
        versions.setStarred(new Set([3]));
        expect(store.selectItemsFromSelectedCategory()).toBe(before);
    });

    it('shows the version chosen in another category, never one a search did not find', () => {
        const fhd = {
            xtream_id: 10,
            category_id: '2',
            title: 'FR - CANAL+ FHD',
        };
        patchState(store, { liveStreams: [...channels, fhd] });
        store.setSelectedCategory(1);
        expect(shown()).toEqual([1, 3, 6, 7, 9]);
        versions.choose(fhd);
        expect(shown()).toEqual([1, 3, 6, 7, 10]);
        store.setCategorySearchTerm('canal+ 4k');
        expect(shown()).toEqual([8]);
        store.setCategorySearchTerm('canal');
        expect(shown()).toEqual([9]);
        // That category has a single version of it, and shows the one chosen.
        store.setCategorySearchTerm('');
        store.setSelectedCategory(2);
        versions.choose(row(8));
        expect(shown()).toEqual([2, 8]);
    });

    it('gives the menu its versions, the star of any of them, and the guide of the one that has it', () => {
        const guided = channels.map((channel) =>
            channel.xtream_id === 8
                ? { ...channel, epg_channel_id: 'Canal.fr' }
                : channel
        );
        patchState(store, { liveStreams: guided });
        versions.setStarred(new Set([8]));
        const lines = store.liveLines();

        expect(
            lines
                .optionsOf(row(9))
                .map((option) => [option.row.xtream_id, option.quality])
        ).toEqual([
            [8, '4K'],
            [9, 'HD'],
        ]);
        expect(lines.qualityOf(row(9))).toBe('HD');
        // One name, sent three times: nothing to choose.
        expect(lines.qualityOf(row(1))).toBeNull();
        expect(lines.optionsOf(row(1))).toEqual([]);
        expect(lines.starredOf(row(9))).toBe(row(8));
        expect(lines.guideLenderOf(row(9))).toBe(row(8));
        expect(lines.guideLenderOf(row(8))).toBeNull();

        oneLinePerChannel.set(false);
        expect(lines.qualityOf(row(9))).toBeNull();
        expect(lines.starredOf(row(9))).toBe(row(9));
        expect(lines.guideLenderOf(row(9))).toBeNull();
    });
});
