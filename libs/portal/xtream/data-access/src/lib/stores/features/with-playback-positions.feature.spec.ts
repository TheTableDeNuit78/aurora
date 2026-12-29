import { TestBed } from '@angular/core/testing';
import { signalStore } from '@ngrx/signals';
import { PlaybackPositionRuntimeBridgeService } from '@iptvnator/services';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { XTREAM_DATA_SOURCE } from '../../data-sources/xtream-data-source.interface';
import { withPlaybackPositions } from './with-playback-positions.feature';

function position(
    contentXtreamId: number,
    playlistId: string
): PlaybackPositionData {
    return {
        contentXtreamId,
        contentType: 'episode',
        seriesXtreamId: 7,
        seasonNumber: 1,
        episodeNumber: 1,
        positionSeconds: 50,
        durationSeconds: 100,
        playlistId,
    };
}

describe('withPlaybackPositions', () => {
    const createTestStore = () =>
        signalStore({ providedIn: 'root' }, withPlaybackPositions());
    let TestStore: ReturnType<typeof createTestStore>;
    beforeEach(() => {
        TestStore = createTestStore();
    });
    const getAllPlaybackPositions = jest.fn();
    const savePlaybackPosition = jest.fn();
    const getSeriesPlaybackPositions = jest.fn();
    let playbackUpdate!: (data: PlaybackPositionData) => void;

    const requestWaiters = new Map<
        jest.Mock,
        { count: number; resolve: () => void }[]
    >();
    function requestStarted(mock: jest.Mock, count = 1): Promise<void> {
        if (mock.mock.calls.length >= count) return Promise.resolve();
        return new Promise((resolve) => {
            const waiters = requestWaiters.get(mock) ?? [];
            waiters.push({ count, resolve });
            requestWaiters.set(mock, waiters);
        });
    }
    const trackRequest =
        (mock: jest.Mock) =>
        (...args: unknown[]) => {
            const result: unknown = mock(...args);
            for (const waiter of requestWaiters.get(mock) ?? []) {
                if (mock.mock.calls.length >= waiter.count) waiter.resolve();
            }
            return result;
        };

    function createStore() {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: {
                        getAllPlaybackPositions: trackRequest(
                            getAllPlaybackPositions
                        ),
                        savePlaybackPosition:
                            trackRequest(savePlaybackPosition),
                        getSeriesPlaybackPositions,
                    },
                },
                {
                    provide: PlaybackPositionRuntimeBridgeService,
                    useValue: {
                        onPlaybackPositionUpdate: jest.fn(
                            (
                                callback: (data: PlaybackPositionData) => void
                            ) => {
                                playbackUpdate = callback;
                                return jest.fn();
                            }
                        ),
                    },
                },
            ],
        });
        return TestBed.inject(TestStore);
    }

    beforeEach(() => {
        requestWaiters.clear();
        getAllPlaybackPositions.mockReset();
        savePlaybackPosition.mockReset().mockResolvedValue(undefined);
        getSeriesPlaybackPositions.mockReset().mockResolvedValue([]);
    });

    it.each(['b', null] as const)(
        'persists external progress for A when the catalog owner is %s',
        async (owner) => {
            const store = createStore();
            if (owner) {
                getAllPlaybackPositions.mockResolvedValueOnce([
                    position(11, owner),
                ]);
                await store.loadAllPositions(owner);
            }
            const before = store.playbackPositions();
            const row = { ...position(11, 'a'), positionSeconds: 90 };
            let finishSave!: () => void;
            const persisted = new Promise<void>((resolve) => {
                finishSave = resolve;
            });
            savePlaybackPosition.mockReturnValueOnce(persisted);
            playbackUpdate(row);
            expect(savePlaybackPosition).toHaveBeenCalledWith('a', row);
            finishSave();
            await persisted;
            await Promise.resolve();
            if (owner) {
                expect(store.positionsPlaylistId()).toBe(owner);
                expect(store.playbackPositions()).toBe(before);
                expect(store.playbackPositions().get('episode_11')).toEqual(
                    position(11, owner)
                );
            } else {
                expect(store.positionsPlaylistId()).toBe('a');
                // Dated, or it would rank as the oldest of its series.
                expect(store.playbackPositions().get('episode_11')).toEqual({
                    ...row,
                    updatedAt: expect.any(String),
                });
            }
        }
    );

    it('distinguishes cold pending, success and failure and clears a previous owner immediately', async () => {
        let resolve!: (rows: PlaybackPositionData[]) => void;
        const store = createStore();
        expect(store.positionsLoadState()).toBe('idle');
        getAllPlaybackPositions.mockResolvedValueOnce([position(11, 'a')]);
        await store.loadAllPositions('a');
        getAllPlaybackPositions.mockImplementationOnce(
            () =>
                new Promise<PlaybackPositionData[]>((done) => {
                    resolve = done;
                })
        );
        const pending = store.loadAllPositions('b');
        expect(store.positionsPlaylistId()).toBe('b');
        expect(store.positionsLoadState()).toBe('loading');
        expect(store.playbackPositions().size).toBe(0);
        await requestStarted(getAllPlaybackPositions, 2);
        resolve([]);
        await pending;
        expect(store.positionsLoadState()).toBe('ready');
        getAllPlaybackPositions.mockRejectedValueOnce(new Error('read failed'));
        await expect(store.loadAllPositions('b')).rejects.toThrow(
            'read failed'
        );
        expect(store.positionsLoadState()).toBe('error');
        getAllPlaybackPositions.mockResolvedValueOnce([]);
        await store.loadAllPositions('b');
        expect(store.positionsLoadState()).toBe('ready');
    });

    it('invalidates pending reads on reset without deleting persisted data', async () => {
        let resolve!: (rows: PlaybackPositionData[]) => void;
        getAllPlaybackPositions.mockImplementationOnce(
            () =>
                new Promise<PlaybackPositionData[]>((done) => {
                    resolve = done;
                })
        );
        const store = createStore();
        const pending = store.loadAllPositions('a');
        await requestStarted(getAllPlaybackPositions);
        store.resetPlaybackPositions();
        resolve([position(11, 'a')]);
        await pending;
        expect(store.positionsPlaylistId()).toBeNull();
        expect(store.positionsLoadState()).toBe('idle');
        expect(store.playbackPositions().size).toBe(0);
    });

    it('overlays confirmed writes onto a stale batch read', async () => {
        let resolveBatch!: (rows: PlaybackPositionData[]) => void;
        getAllPlaybackPositions.mockImplementationOnce(
            () =>
                new Promise<PlaybackPositionData[]>((done) => {
                    resolveBatch = done;
                })
        );
        const store = createStore();
        const batch = store.loadAllPositions('a');
        const saved = {
            ...position(11, 'a'),
            contentType: 'vod' as const,
            positionSeconds: 100,
        };
        await store.savePosition('a', saved);
        resolveBatch([{ ...saved, positionSeconds: 30 }]);
        await batch;
        expect(store.playbackPositions().get('vod_11')).toMatchObject(saved);
    });

    it('ignores late writes and errors from the previous owner', async () => {
        let resolveSave!: () => void;
        let rejectBatch!: (error: Error) => void;
        getAllPlaybackPositions.mockResolvedValueOnce([]);
        const store = createStore();
        await store.loadAllPositions('a');
        savePlaybackPosition.mockImplementationOnce(
            () =>
                new Promise<void>((done) => {
                    resolveSave = done;
                })
        );
        getAllPlaybackPositions
            .mockImplementationOnce(
                () =>
                    new Promise<PlaybackPositionData[]>((_, reject) => {
                        rejectBatch = reject;
                    })
            )
            .mockResolvedValueOnce([]);
        const save = store.savePosition('a', position(1, 'a'));
        await requestStarted(savePlaybackPosition);
        const oldBatch = store.loadAllPositions('a');
        const handledOldBatch = expect(oldBatch).rejects.toThrow('old error');
        await Promise.all([
            requestStarted(savePlaybackPosition),
            requestStarted(getAllPlaybackPositions, 2),
        ]);
        await store.loadAllPositions('b');
        resolveSave();
        rejectBatch(new Error('old error'));
        await Promise.all([save, handledOldBatch]);
        expect(store.positionsPlaylistId()).toBe('b');
        expect(store.positionsLoadState()).toBe('ready');
        expect(store.playbackPositions().size).toBe(0);
        expect(store.seriesPositions().size).toBe(0);
    });

    it('loads positions into the store maps, and leaves these alone when the next read says the same (5-RETOUR-POSITIONS-PAREILLES-F3)', async () => {
        const read = async (...rows: PlaybackPositionData[]) => {
            getAllPlaybackPositions.mockResolvedValueOnce(rows);
            await store.loadAllPositions('playlist-a');
            expect(store.positionsLoadState()).toBe('ready');
            return [
                store.playbackPositions(),
                store.seriesPositions(),
            ] as const;
        };
        const row = position(11, 'playlist-a');
        const store = createStore();

        const [films, series] = await read({ ...row });
        expect(films.get('episode_11')).toEqual(row);
        expect(store.hasSeriesProgress(7)).toBe(true);

        // A sheet left without playing: nothing on the page has to move.
        const again = await read({ ...row });
        expect(again[0]).toBe(films);
        expect(again[1]).toBe(series);

        // Played further, then one more title, then all of it forgotten.
        const further = { ...row, positionSeconds: 60 };
        await read({ ...further });
        expect(store.playbackPositions().get('episode_11')).toEqual(further);
        await read({ ...further }, position(12, 'playlist-a'));
        expect(store.seriesPositions().get(7)).toHaveLength(2);
        await read();
        expect(store.playbackPositions().size).toBe(0);
        expect(store.hasSeriesProgress(7)).toBe(false);
    });

    it("gives a series' rows from memory, at once when they are read, else by one read of its playlist, else none (5-FICHES-SAISON-OUVERTE-AVANT-F4)", async () => {
        const own = position(11, 'playlist-a');
        const other = position(22, 'playlist-b');
        getAllPlaybackPositions.mockResolvedValue([own]);
        getSeriesPlaybackPositions.mockResolvedValueOnce([other]);
        const store = createStore();
        expect(store.seriesRowsKnown('playlist-a', 7)).toBeUndefined();
        const reading = store.loadAllPositions('playlist-a');
        expect(store.seriesRowsKnown('playlist-a', 7)).toBeUndefined();
        await reading;

        expect(store.seriesRowsKnown('playlist-a', 7)).toEqual([own]);
        expect(store.seriesRowsKnown('playlist-a', 8)).toEqual([]);
        expect(store.seriesRowsKnown('playlist-b', 7)).toBeUndefined();
        // Read again, as each time the catalog shows: still there meanwhile.
        const again = store.loadAllPositions('playlist-a');
        expect(store.seriesRowsKnown('playlist-a', 7)).toEqual([own]);
        await again;

        expect(await store.seriesRowsAhead('playlist-a', 7)).toEqual([own]);
        expect(await store.seriesRowsAhead('playlist-a', 8)).toEqual([]);
        expect(getSeriesPlaybackPositions).not.toHaveBeenCalled();
        // A card of the home page may be another playlist's.
        expect(await store.seriesRowsAhead('playlist-b', 7)).toEqual([other]);
        expect(getSeriesPlaybackPositions.mock.calls).toEqual([
            ['playlist-b', 7],
        ]);
        getSeriesPlaybackPositions.mockRejectedValueOnce(new Error('ipc down'));
        expect(await store.seriesRowsAhead('playlist-b', 7)).toEqual([]);
        expect(store.positionsPlaylistId()).toBe('playlist-a');
    });

    it('shows an episode as the player leaves it, on its own playlist, dated as the newest (5-FICHE-SERIE-JOUE-ICI-REPRENDRE-TARD-F3)', async () => {
        const read = position(11, 'a');
        getAllPlaybackPositions.mockResolvedValue([read]);
        const store = createStore();
        await store.loadAllPositions('a');

        store.showEpisodePosition(position(12, 'b'));
        store.showEpisodePosition({ ...position(12, 'a'), contentType: 'vod' });
        expect(store.playbackPositions().size).toBe(1);

        store.showEpisodePosition(position(12, 'a'));
        expect(store.seriesRowsKnown('a', 7)).toEqual([
            read,
            { ...position(12, 'a'), updatedAt: expect.any(String) },
        ]);
        expect(savePlaybackPosition).not.toHaveBeenCalled();
    });

    it("shows a film's row at the click on its card, on its own playlist, until the next read (5-VU-AU-CLIC-F4)", async () => {
        const film = { ...position(11, 'a'), contentType: 'vod' as const };
        getAllPlaybackPositions.mockResolvedValue([position(12, 'a')]);
        const store = createStore();
        await store.loadAllPositions('a');

        store.showFilmPosition('b', 11, film);
        expect(store.playbackPositions().has('vod_11')).toBe(false);
        store.showFilmPosition('a', 11, film);
        expect(store.playbackPositions().get('vod_11')).toEqual(film);
        expect(store.hasSeriesProgress(7)).toBe(true);
        store.showFilmPosition('a', 11, null);
        expect(store.playbackPositions().has('vod_11')).toBe(false);

        store.showFilmPosition('a', 11, film);
        await store.loadAllPositions('a');
        expect(store.playbackPositions().has('vod_11')).toBe(false);
        expect(savePlaybackPosition).not.toHaveBeenCalled();
    });

    it('keeps the cached maps while they are read again, and when that read fails', async () => {
        getAllPlaybackPositions.mockResolvedValueOnce([
            position(11, 'playlist-a'),
        ]);
        const store = createStore();
        await store.loadAllPositions('playlist-a');

        // Twice at once (« Vu », then back to the grid): never « loading ».
        getAllPlaybackPositions
            .mockResolvedValueOnce([position(11, 'playlist-a')])
            .mockRejectedValueOnce(new Error('ipc down'));
        const first = store.loadAllPositions('playlist-a');
        expect(store.positionsLoadState()).toBe('refreshing');
        const second = store.loadAllPositions('playlist-a');
        expect(store.positionsLoadState()).toBe('refreshing');
        expect(store.playbackPositions().get('episode_11')).toBeDefined();
        await expect(second).rejects.toThrow('ipc down');
        await first;

        expect(store.positionsLoadState()).toBe('error');
        expect(store.playbackPositions().get('episode_11')).toBeDefined();
        expect(store.hasSeriesProgress(7)).toBe(true);
    });

    it('discards a superseded load so a late result cannot overwrite the newer playlist', async () => {
        let resolveFirst!: (rows: PlaybackPositionData[]) => void;
        getAllPlaybackPositions
            .mockImplementationOnce(
                () =>
                    new Promise<PlaybackPositionData[]>((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockResolvedValueOnce([position(22, 'playlist-b')]);
        const store = createStore();

        const stale = store.loadAllPositions('playlist-a');
        await requestStarted(getAllPlaybackPositions);
        await store.loadAllPositions('playlist-b');

        resolveFirst([position(11, 'playlist-a')]);
        await stale;

        expect(store.playbackPositions().has('episode_11')).toBe(false);
        expect(store.playbackPositions().get('episode_22')).toBeDefined();
    });
});
