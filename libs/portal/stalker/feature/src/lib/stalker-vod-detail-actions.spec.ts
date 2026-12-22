import { signal } from '@angular/core';
import type {
    PlaybackPositionData,
    VodDetailsItem,
} from '@iptvnator/shared/interfaces';
import {
    beginTrackedDetailStart,
    createStalkerVodDetailActions,
} from './stalker-vod-detail-actions';

const MOVIE = {
    type: 'stalker',
    data: { id: '42' },
    playlistId: 'portal-1',
    cmd: 'ffmpeg http://portal/42',
} as unknown as VodDetailsItem;

const POSITION = {
    playlistId: 'portal-1',
    contentXtreamId: 42,
    contentType: 'vod',
    positionSeconds: 600,
    durationSeconds: 5400,
} as PlaybackPositionData;

describe('createStalkerVodDetailActions resetProgress', () => {
    function setup(selectedVodId: () => number | null) {
        const selectedVodPosition = signal<PlaybackPositionData | null>(
            POSITION
        );
        const clearPlaybackPositionOrThrow = jest
            .fn()
            .mockResolvedValue(undefined);
        const discardPendingPositionLoad = jest.fn();
        const afterProgressReset = jest.fn();
        const open = jest.fn();
        const settlePendingStart = jest.fn();
        const beginPendingStart = jest.fn().mockReturnValue({
            settle: settlePendingStart,
        });
        const actions = createStalkerVodDetailActions({
            playbackPositions: { clearPlaybackPositionOrThrow },
            playlistId: () => 'portal-1',
            selectedVodId,
            selectedVodPosition,
            discardPendingPositionLoad,
            beginPendingStart,
            afterProgressReset,
            snackBar: { open },
            translate: { instant: (key: string) => key },
            logError: jest.fn(),
        });
        return {
            actions,
            selectedVodPosition,
            clearPlaybackPositionOrThrow,
            discardPendingPositionLoad,
            afterProgressReset,
            open,
            beginPendingStart,
            settlePendingStart,
        };
    }

    it('offers no MPV/VLC launch: a movie plays in the app only', () => {
        const t = setup(() => 42);

        expect(Object.keys(t.actions).sort()).toEqual([
            'download',
            'notifyCopied',
            'resetProgress',
        ]);
    });

    it("holds the movie's starts until the clear landed", async () => {
        const t = setup(() => 42);
        let finishClear: () => void = () => undefined;
        t.clearPlaybackPositionOrThrow.mockImplementationOnce(
            () => new Promise<void>((resolve) => (finishClear = resolve))
        );

        const reset = t.actions.resetProgress(MOVIE);
        // A start made now would resume from the row being cleared.
        expect(t.beginPendingStart).toHaveBeenCalledTimes(1);
        expect(t.settlePendingStart).not.toHaveBeenCalled();

        finishClear();
        await reset;
        expect(t.settlePendingStart).toHaveBeenCalledTimes(1);
        expect(t.selectedVodPosition()).toBeNull();
    });

    it('clears the shown position of the movie that is still selected', async () => {
        const t = setup(() => 42);
        await t.actions.resetProgress(MOVIE);

        expect(t.clearPlaybackPositionOrThrow).toHaveBeenCalledWith(
            'portal-1',
            42,
            'vod'
        );
        // No read still in flight may put the row back.
        expect(t.discardPendingPositionLoad).toHaveBeenCalledTimes(1);
        expect(t.selectedVodPosition()).toBeNull();
        expect(t.afterProgressReset).toHaveBeenCalledWith('portal-1');
        expect(t.open).toHaveBeenCalledWith(
            'PORTALS.DETAIL.PROGRESS_RESET',
            undefined,
            expect.anything()
        );
    });

    it('leaves the position of a movie selected meanwhile untouched', async () => {
        // The user moved on to movie 7 while the clear for 42 was pending.
        const t = setup(() => 7);
        await t.actions.resetProgress(MOVIE);

        expect(t.clearPlaybackPositionOrThrow).toHaveBeenCalledWith(
            'portal-1',
            42,
            'vod'
        );
        expect(t.discardPendingPositionLoad).not.toHaveBeenCalled();
        expect(t.selectedVodPosition()).toEqual(POSITION);
        expect(t.afterProgressReset).toHaveBeenCalledWith('portal-1');
    });
});

describe('beginTrackedDetailStart', () => {
    it("supersedes the host's earlier start and settles its own", () => {
        const begin = jest.fn().mockReturnValue(5);
        const settle = jest.fn();
        const host = {
            pendingStart: { begin, settle },
            playbackOwnerKey: () => 'portal-1:vod:42',
            playbackRequestId: 3,
        };

        const pending = beginTrackedDetailStart(host);
        // An inline start still resolving under request 3 is dropped.
        expect(host.playbackRequestId).toBe(4);
        expect(begin).toHaveBeenCalledWith('portal-1:vod:42');
        expect(settle).not.toHaveBeenCalled();

        pending.settle();
        expect(settle).toHaveBeenCalledWith(5);
    });
});
