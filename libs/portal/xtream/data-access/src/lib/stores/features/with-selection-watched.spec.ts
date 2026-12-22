import { TestBed } from '@angular/core/testing';
import { patchState, signalStore, withState } from '@ngrx/signals';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { withMutedTitles } from './with-muted-titles.feature';
import {
    PlaybackPositionsState,
    type PositionsLoadState,
} from './with-playback-positions.feature';
import { withSelection } from './with-selection.feature';
import { withWatchedTitles } from './with-watched-titles.feature';

// 60 films listed twice (4K first, then FHD), and series sharing their ids.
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
    { xtream_id: 1, category_id: '1', title: 'The Boys', added: '3' },
    { xtream_id: 900, category_id: '1', title: 'Dark', added: '2' },
    { xtream_id: 901, category_id: '1', title: 'Lost', added: '1' },
];
const channels = [
    { xtream_id: 1, category_id: '1', title: 'TF1' },
    { xtream_id: 2, category_id: '1', title: 'France 2' },
];
const TestStore = signalStore(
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
    withWatchedTitles(),
    withSelection()
);

const row = (
    id: number,
    percent: number,
    extra: Partial<PlaybackPositionData> = {}
): PlaybackPositionData => ({
    playlistId: 'a',
    contentType: 'vod',
    contentXtreamId: id,
    positionSeconds: 60 * percent,
    durationSeconds: 6000,
    ...extra,
});
const episode = (
    id: number,
    seriesId: number,
    percent: number
): PlaybackPositionData =>
    row(id, percent, { contentType: 'episode', seriesXtreamId: seriesId });

describe('catalog « Masquer les vus » (C109 1)', () => {
    let store: InstanceType<typeof TestStore>;
    const ids = () =>
        store.selectItemsFromSelectedCategory().map((item) => item.xtream_id);
    /** As `withPlaybackPositions` publishes its rows. */
    const setPositions = (...rows: PlaybackPositionData[]) => {
        const seriesPositions = new Map<number, PlaybackPositionData[]>();
        for (const position of rows) {
            if (position.contentType !== 'episode') continue;
            const id = Number(position.seriesXtreamId);
            seriesPositions.set(id, [
                ...(seriesPositions.get(id) ?? []),
                position,
            ]);
        }
        patchState(store, {
            playbackPositions: new Map(
                rows.map((position) => [
                    `${position.contentType}_${position.contentXtreamId}`,
                    position,
                ])
            ),
            seriesPositions,
        });
    };
    const setLoadState = (positionsLoadState: PositionsLoadState) =>
        patchState(store, { positionsLoadState });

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

    it('keeps every film until the switch is on, then hides the finished ones', () => {
        // Finished (90 %), marked by hand, half seen, and just under.
        setPositions(
            row(1, 90),
            row(4, 0, { watched: true }),
            row(5, 50),
            row(7, 89)
        );
        expect(store.hideWatchedTitles()).toEqual({
            vod: false,
            series: false,
        });
        expect(ids()).toHaveLength(120);
        expect([...store.watchedVodIds()]).toEqual([1, 4]);

        store.setHideWatchedTitles('vod', true);
        expect(ids()).toHaveLength(118);
        expect(ids().slice(0, 4)).toEqual([2, 3, 5, 6]);
        expect(store.getPaginatedContent()).toHaveLength(50);

        store.setHideWatchedTitles('vod', false);
        expect(ids()).toHaveLength(120);
    });

    it('hides a series once one of its episodes is finished, with its own switch', () => {
        setPositions(
            row(1, 100),
            episode(50, 900, 95),
            episode(51, 900, 10),
            episode(1, 901, 60)
        );
        store.setHideWatchedTitles('vod', true);
        store.setSelectedContentType('series');
        expect(ids()).toEqual([1, 900, 901]);
        expect([...store.watchedSeriesIds()]).toEqual([900]);

        store.setHideWatchedTitles('series', true);
        expect(ids()).toEqual([1, 901]);

        // A series is never hidden by a film of the same id, nor the reverse.
        store.setSelectedContentType('vod');
        expect(ids()).toHaveLength(119);
        expect(ids()[0]).toBe(2);
    });

    it('says when it alone left nothing to show, never for an empty list', () => {
        setPositions(episode(50, 1, 95), episode(51, 900, 95));
        store.setSelectedContentType('series');
        store.setHideWatchedTitles('series', true);
        expect(store.emptiedByWatchedTitles()).toBe(false);

        setPositions(
            episode(50, 1, 95),
            episode(51, 900, 95),
            episode(52, 901, 95)
        );
        expect(ids()).toEqual([]);
        expect(store.emptiedByWatchedTitles()).toBe(true);
        store.setHideWatchedTitles('series', false);
        expect(store.emptiedByWatchedTitles()).toBe(false);

        // Nothing to show anyway: an empty category, a search without match.
        store.setHideWatchedTitles('series', true);
        store.setSelectedCategory(7);
        expect(ids()).toEqual([]);
        expect(store.emptiedByWatchedTitles()).toBe(false);
        store.setSelectedCategory(null);
        store.setCategorySearchTerm('nothing called that');
        expect(store.emptiedByWatchedTitles()).toBe(false);
        store.setCategorySearchTerm('');
        expect(store.emptiedByWatchedTitles()).toBe(true);

        store.setSelectedContentType('live');
        expect(store.emptiedByWatchedTitles()).toBe(false);
    });

    it('never hides a channel', () => {
        setPositions(row(1, 100));
        store.setHideWatchedTitles('vod', true);
        store.setHideWatchedTitles('series', true);
        store.setSelectedContentType('live');
        expect(ids()).toEqual([1, 2]);
    });

    it('never applies one account’s titles to another account', () => {
        setPositions(row(1, 100));
        store.setHideWatchedTitles('vod', true);
        expect(ids()).toHaveLength(119);

        patchState(store, { currentPlaylist: { id: 'b' } });
        expect(store.watchedVodIds().size).toBe(0);
        expect(ids()).toHaveLength(120);
    });

    it('hides every copy of a finished film under « Sans doublons »', () => {
        // The 4K copy was seen: its FHD copy would stand for it otherwise.
        setPositions(row(1, 100));
        store.setHideWatchedTitles('vod', true);
        expect(ids()).toContain(2);

        store.setMergeDuplicates('vod', true);
        expect(ids()).toHaveLength(59);
        expect(ids().slice(0, 2)).toEqual([3, 5]);
    });

    it('hides it too when the copy that was seen no longer answers', () => {
        setPositions(row(1, 100));
        store.setMutedVod('a', new Set([1]));
        store.setHideMutedVod(true);
        store.setMergeDuplicates('vod', true);
        expect(ids()[0]).toBe(2);

        store.setHideWatchedTitles('vod', true);
        expect(ids()).toHaveLength(59);
        expect(ids()[0]).toBe(3);
    });

    it('filters again only when a film is finished, not on each playback tick', () => {
        setPositions(row(1, 100), row(5, 10));
        store.setHideWatchedTitles('vod', true);
        const shown = store.selectItemsFromSelectedCategory();

        setPositions(row(1, 100), row(5, 11));
        expect(store.selectItemsFromSelectedCategory()).toBe(shown);

        setPositions(row(1, 100), row(5, 95));
        expect(ids()).toHaveLength(118);
    });

    it('waits for the first read of the positions, never for a re-read', () => {
        store.setHideWatchedTitles('vod', true);
        setLoadState('idle');
        expect(store.isPaginatedContentLoading()).toBe(false);
        // The account's first read: nothing finished may flash meanwhile.
        setLoadState('loading');
        expect(store.isPaginatedContentLoading()).toBe(true);
        setPositions(row(1, 100));
        setLoadState('ready');
        expect(store.isPaginatedContentLoading()).toBe(false);
        expect(ids()).toHaveLength(119);

        // Back from a film page: the list stands while they are read again.
        setLoadState('loading');
        expect(store.isPaginatedContentLoading()).toBe(false);
        expect(ids()).toHaveLength(119);

        // Another account, whose positions nobody has read.
        patchState(store, {
            currentPlaylist: { id: 'b' },
            positionsPlaylistId: 'b',
            playbackPositions: new Map(),
        });
        expect(store.isPaginatedContentLoading()).toBe(true);
        // A failed read hides nothing and blocks nothing.
        setLoadState('error');
        expect(store.isPaginatedContentLoading()).toBe(false);
        expect(ids()).toHaveLength(120);
    });

    it('never waits while the switch is off, nor on Direct', () => {
        patchState(store, { positionsPlaylistId: 'a' });
        setLoadState('loading');
        expect(store.isPaginatedContentLoading()).toBe(false);
        store.setHideWatchedTitles('vod', true);
        store.setSelectedContentType('series');
        expect(store.isPaginatedContentLoading()).toBe(false);
        store.setSelectedContentType('live');
        expect(store.isPaginatedContentLoading()).toBe(false);
    });

    it('never restores a scroll spot saved with the switch the other way', () => {
        setPositions(row(1, 100));
        store.loadMoreContent();
        store.saveCatalogScrollState(900);
        store.setHideWatchedTitles('vod', true);
        expect(store.consumeCatalogScrollState()).toBeNull();

        store.setHideWatchedTitles('vod', false);
        expect(store.consumeCatalogScrollState()).toBe(900);
    });

    it('restores the spot left to finish the first film of the list', () => {
        store.setHideWatchedTitles('vod', true);
        store.loadMoreContent();
        store.saveCatalogScrollState(900);

        setPositions(row(1, 100));
        expect(ids()).toHaveLength(119);
        expect(store.consumeCatalogScrollState()).toBe(900);
    });
});
