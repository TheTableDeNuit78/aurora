import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    StalkerStore,
    StalkerVodSource,
} from '@iptvnator/portal/stalker/data-access';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import { PlaybackPositionRuntimeBridgeService } from '@iptvnator/services';
import { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { createStalkerCatalogPositions } from './stalker-catalog-positions';
import { createStalkerCatalogPositionsLoad } from './stalker-catalog-positions-load';

const position = (id: number, seconds = 100): PlaybackPositionData => ({
    playlistId: 'a',
    contentType: 'vod',
    contentXtreamId: id,
    positionSeconds: seconds,
    durationSeconds: 100,
});
const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((yes, no) => {
        resolve = yes;
        reject = no;
    });
    return { promise, resolve, reject };
};

/**
 * The catalog's saved positions and the state of their read, which the page's
 * banner shows (« Chargement de l'historique de visionnage… », « Impossible de
 * mettre à jour la progression. Réessaie. » → Réessayer). These cases lived in
 * the spec of « Masquer les vus » until its dead machine left (C348 a).
 */
describe('Stalker catalog positions', () => {
    let runtimeUpdate: (row: PlaybackPositionData) => void;
    const read = jest.fn<Promise<PlaybackPositionData[]>, [string]>();
    const write = jest.fn<Promise<void>, [string, PlaybackPositionData]>();
    const unsubscribe = jest.fn();
    let store: ReturnType<typeof makeStore>;
    let positions: ReturnType<typeof createStalkerCatalogPositions>;
    let filter: ReturnType<typeof createStalkerCatalogPositionsLoad>;

    /** What the positions and their load read of the Stalker store. */
    function makeStore() {
        return {
            currentPlaylist: signal<{ _id: string } | undefined>({ _id: 'a' }),
            selectedContentType: signal('vod'),
            selectedItem: signal<StalkerVodSource | null>(null),
        };
    }
    async function flush() {
        TestBed.tick();
        await Promise.resolve();
        TestBed.tick();
    }
    /** What the facade builds: the positions, then their load and its retry. */
    function build(): void {
        TestBed.runInInjectionContext(() => {
            const typed = store as unknown as InstanceType<typeof StalkerStore>;
            positions = createStalkerCatalogPositions(typed);
            filter = createStalkerCatalogPositionsLoad(typed, positions);
        });
    }
    beforeEach(async () => {
        read.mockReset().mockResolvedValue([position(1)]);
        write.mockReset().mockResolvedValue(undefined);
        unsubscribe.mockReset();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: {
                        getAllPlaybackPositions: read,
                        savePlaybackPosition: write,
                    },
                },
                {
                    provide: PlaybackPositionRuntimeBridgeService,
                    useValue: {
                        onPlaybackPositionUpdate: (
                            fn: typeof runtimeUpdate
                        ) => {
                            runtimeUpdate = fn;
                            return unsubscribe;
                        },
                    },
                },
            ],
        });
        store = makeStore();
        build();
        await flush();
    });

    it('keeps only the load state of the positions and its retry', () => {
        expect(Object.keys(filter).sort()).toEqual([
            'loadState',
            'retryPositions',
        ]);
    });

    it('shows the first read on its way, and a retry then reads nothing more', async () => {
        const first = deferred<PlaybackPositionData[]>();
        read.mockReset().mockReturnValueOnce(first.promise);
        build();
        await flush();
        expect(filter.loadState()).toBe('loading');
        filter.retryPositions();
        expect(read).toHaveBeenCalledTimes(1);
        first.resolve([]);
        await flush();
        expect(filter.loadState()).toBe('ready');
    });

    it('reads the positions again after a failed read at start, until one succeeds', async () => {
        read.mockReset()
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValue([position(1)]);
        build();
        await flush();
        expect(filter.loadState()).toBe('error');
        filter.retryPositions();
        expect(read).toHaveBeenCalledTimes(2);
        await flush();
        expect(filter.loadState()).not.toBe('error');
        expect(filter.loadState()).toBe('ready');
        expect(positions.getItemProgress({ id: 1 }).watchState).toBe('watched');
    });

    it('reads nothing again when asked to retry without a failed read', () => {
        expect(filter.loadState()).toBe('ready');
        filter.retryPositions();
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('reads nothing for a retry once the failed portal is left for none', async () => {
        read.mockRejectedValueOnce(new Error('offline'));
        await expect(positions.refresh('a')).rejects.toThrow('offline');
        expect(filter.loadState()).toBe('error');
        store.currentPlaylist.set(undefined);
        await flush();
        expect(filter.loadState()).toBe('idle');
        read.mockClear();
        filter.retryPositions();
        expect(read).not.toHaveBeenCalled();
    });

    it('keeps the previous snapshot on a failed refresh, and a retry reads it again', async () => {
        read.mockRejectedValueOnce(new Error('offline'));
        await expect(positions.refresh('a')).rejects.toThrow('offline');
        expect(filter.loadState()).toBe('error');
        expect(positions.hasSnapshot()).toBe(true);
        expect(positions.getItemProgress({ id: 1 }).watchState).toBe('watched');
        const retry = deferred<PlaybackPositionData[]>();
        read.mockClear().mockReturnValueOnce(retry.promise);
        filter.retryPositions();
        expect(filter.loadState()).toBe('retrying');
        filter.retryPositions();
        expect(read).toHaveBeenCalledTimes(1);
        expect(positions.getItemProgress({ id: 1 }).watchState).toBe('watched');
        retry.resolve([]);
        await flush();
        expect(positions.getItemProgress({ id: 1 }).watchState).toBe(
            'unwatched'
        );
        expect(filter.loadState()).toBe('ready');
    });

    it('reports a failed first read as an error, never as an empty history, until a retry reads it', async () => {
        read.mockRejectedValueOnce(new Error('unavailable'));
        store.currentPlaylist.set({ _id: 'b' });
        await flush();
        expect(positions.hasSnapshot()).toBe(false);
        expect(filter.loadState()).toBe('error');
        filter.retryPositions();
        await flush();
        expect(positions.hasSnapshot()).toBe(true);
    });

    it('does not apply an old portal read after switching to another portal or no portal', async () => {
        const delayed = deferred<PlaybackPositionData[]>();
        read.mockReturnValueOnce(delayed.promise);
        const refresh = positions.refresh('a');
        store.currentPlaylist.set(undefined);
        await flush();
        delayed.resolve([position(1)]);
        await refresh;
        expect(positions.getItemProgress({ id: 1 }).watchState).toBe(
            'unwatched'
        );
        read.mockResolvedValue([]);
        store.currentPlaylist.set({ _id: 'b' });
        await flush();
        expect(positions.getItemProgress({ id: 1 }).watchState).toBe(
            'unwatched'
        );
    });

    it('does not read or replace the snapshot when asked to refresh an inactive portal', async () => {
        await positions.refresh('b');
        expect(read).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledWith('a');
        expect(positions.loadState()).toBe('ready');
        expect(positions.hasSnapshot()).toBe(true);
        expect(positions.getItemProgress({ id: 1 }).watchState).toBe('watched');
    });

    it.each(['resolve', 'reject'] as const)(
        'ignores new reads, inline writes and an in-flight read that %ss after destruction',
        async (outcome) => {
            const delayed = deferred<PlaybackPositionData[]>();
            read.mockReturnValueOnce(delayed.promise);
            const refresh = positions.refresh('a');
            TestBed.resetTestingModule();
            expect(unsubscribe).toHaveBeenCalledTimes(1);

            await positions.refresh('a');
            expect(read).toHaveBeenCalledTimes(2);
            positions.applyPosition(position(2));
            if (outcome === 'resolve') {
                delayed.resolve([position(2)]);
                await refresh;
            } else {
                delayed.reject(new Error('late read failure'));
                await expect(refresh).rejects.toThrow('late read failure');
                expect(positions.loadState()).not.toBe('error');
            }
            expect(positions.getItemProgress({ id: 1 }).watchState).toBe(
                'watched'
            );
            expect(positions.getItemProgress({ id: 2 }).watchState).toBe(
                'unwatched'
            );
            expect(write).not.toHaveBeenCalled();
        }
    );

    it('keeps live progress through a failed runtime save and an older snapshot, then accepts further updates', async () => {
        expect(positions.getItemProgress({ id: 2 }).watchState).toBe(
            'unwatched'
        );
        const delayed = deferred<PlaybackPositionData[]>();
        read.mockReturnValueOnce(delayed.promise);
        const refresh = positions.refresh('a');
        write.mockRejectedValueOnce(new Error('storage unavailable'));

        runtimeUpdate(position(2));
        await flush();
        expect(write).toHaveBeenCalledWith('a', position(2));
        expect(positions.getItemProgress({ id: 2 }).watchState).toBe('watched');
        delayed.resolve([]);
        await refresh;
        expect(filter.loadState()).toBe('ready');
        expect(positions.getItemProgress({ id: 2 }).watchState).toBe('watched');

        runtimeUpdate(position(2, 40));
        await flush();
        expect(write).toHaveBeenCalledTimes(2);
        expect(write).toHaveBeenLastCalledWith('a', position(2, 40));
        expect(positions.getItemProgress({ id: 2 }).watchState).toBe(
            'in-progress'
        );
    });

    it('retains runtime progress newer than an in-flight read and ignores another portal', async () => {
        const delayed = deferred<PlaybackPositionData[]>();
        read.mockReturnValueOnce(delayed.promise);
        const refresh = positions.refresh('a');
        runtimeUpdate(position(2));
        runtimeUpdate({ ...position(3), playlistId: 'b' });
        delayed.resolve([]);
        await refresh;
        expect(positions.getItemProgress({ id: 2 }).watchState).toBe('watched');
        expect(positions.getItemProgress({ id: 3 }).watchState).toBe(
            'unwatched'
        );
        expect(write).toHaveBeenCalledTimes(1);
        TestBed.resetTestingModule();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it('uses only the latest overlapping refresh and does not refetch on metadata-only updates', async () => {
        const first = deferred<PlaybackPositionData[]>();
        read.mockReturnValueOnce(first.promise).mockResolvedValueOnce([]);
        const old = positions.refresh('a');
        await positions.refresh('a');
        first.resolve([position(1)]);
        await old;
        expect(positions.getItemProgress({ id: 1 }).watchState).toBe(
            'unwatched'
        );
        const calls = read.mock.calls.length;
        store.currentPlaylist.set({ _id: 'a' });
        await flush();
        expect(read).toHaveBeenCalledTimes(calls);
    });

    it('counts an inline playback finished on the detail page as watched, without an external event or a new snapshot', async () => {
        read.mockResolvedValue([]);
        await positions.refresh('a');
        await flush();
        store.selectedItem.set({ id: 1 });
        const delayed = deferred<PlaybackPositionData[]>();
        read.mockReturnValueOnce(delayed.promise);
        const refresh = positions.refresh('a');
        positions.applyPosition(position(1, 95));
        delayed.resolve([]);
        await refresh;
        expect(store.selectedItem()).toEqual({ id: 1 });
        store.selectedItem.set(null);
        expect(positions.getItemProgress({ id: 1 }).watchState).toBe('watched');
        expect(write).not.toHaveBeenCalled();
        positions.applyPosition({ ...position(2), playlistId: 'other' });
        expect(positions.getItemProgress({ id: 2 }).watchState).toBe(
            'unwatched'
        );
    });
});
