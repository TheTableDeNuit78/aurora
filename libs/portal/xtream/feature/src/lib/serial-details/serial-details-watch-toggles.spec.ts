import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import type { SerialDetailsPlaybackPositionState } from './serial-details-playback-position-state';
import { SerialDetailsWatchToggles } from './serial-details-watch-toggles';

// 4.4, point 11 (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »):
// the old sheet said « Épisode marqué comme vu » / « … comme non vu » once
// one episode's mark was written (SeriesDetailPage.tsx:607-627) — never
// before, never when the write failed. Here it says so once the position is
// saved or cleared, and only while the same series is still on screen, as
// the season's batch does (serial-details-season-watch.service.ts:45-50).

const position = {
    contentXtreamId: 101,
    contentType: 'episode',
    seriesXtreamId: 7,
    playlistId: 'playlist-1',
    positionSeconds: 2700,
    durationSeconds: 2700,
} as unknown as PlaybackPositionData;

function setup() {
    const order: string[] = [];
    let playlist = 'playlist-1';
    let series = 7;
    const save = jest.fn(async () => {
        order.push('save');
    });
    const clear = jest.fn(async () => {
        order.push('clear');
    });
    const notifyEpisode = jest.fn((watched: boolean) => {
        order.push(watched ? 'toast:watched' : 'toast:unwatched');
    });
    const state = {
        update: jest.fn(),
        remove: jest.fn(),
    } as unknown as SerialDetailsPlaybackPositionState;
    const toggles = new SerialDetailsWatchToggles({
        playbackPositions: {
            savePlaybackPosition: save,
            clearPlaybackPosition: clear,
        },
        seasonWatch: { handle: jest.fn(), notifyEpisode },
        state,
        playlistId: () => playlist,
        seriesXtreamId: () => series,
        reloadStorePositions: jest.fn(async () => {
            order.push('reload');
        }),
    });
    return {
        toggles,
        save,
        clear,
        notifyEpisode,
        order,
        leave: () => {
            series = 8;
        },
        noPlaylist: () => {
            playlist = '';
        },
    };
}

describe('SerialDetailsWatchToggles — one episode', () => {
    it('says « marked as watched » once the position is saved', async () => {
        const { toggles, notifyEpisode, order } = setup();

        await toggles.toggleEpisode({
            contentXtreamId: 101,
            nextPosition: position,
        });

        expect(notifyEpisode).toHaveBeenCalledTimes(1);
        expect(notifyEpisode).toHaveBeenCalledWith(true);
        expect(order.indexOf('toast:watched')).toBeGreaterThan(
            order.indexOf('save')
        );
    });

    it('says « marked as unwatched » once the position is cleared', async () => {
        const { toggles, notifyEpisode, order } = setup();

        await toggles.toggleEpisode({
            contentXtreamId: 101,
            nextPosition: null,
        });

        expect(notifyEpisode).toHaveBeenCalledTimes(1);
        expect(notifyEpisode).toHaveBeenCalledWith(false);
        expect(order.indexOf('toast:unwatched')).toBeGreaterThan(
            order.indexOf('clear')
        );
    });

    it('says nothing when the write fails, and still rejects', async () => {
        const { toggles, save, notifyEpisode } = setup();
        save.mockRejectedValueOnce(new Error('disk full'));

        await expect(
            toggles.toggleEpisode({
                contentXtreamId: 101,
                nextPosition: position,
            })
        ).rejects.toThrow('disk full');
        expect(notifyEpisode).not.toHaveBeenCalled();
    });

    it('says nothing once another series is on screen', async () => {
        const { toggles, save, notifyEpisode, leave } = setup();
        save.mockImplementationOnce(async () => leave());

        await toggles.toggleEpisode({
            contentXtreamId: 101,
            nextPosition: position,
        });

        expect(notifyEpisode).not.toHaveBeenCalled();
    });

    it('writes nothing and says nothing without a playlist', async () => {
        const { toggles, save, notifyEpisode, noPlaylist } = setup();
        noPlaylist();

        await toggles.toggleEpisode({
            contentXtreamId: 101,
            nextPosition: position,
        });

        expect(save).not.toHaveBeenCalled();
        expect(notifyEpisode).not.toHaveBeenCalled();
    });
});
