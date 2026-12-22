import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import type { SerialDetailsPlaybackPositionState } from './serial-details-playback-position-state';
import { SerialDetailsWatchToggles } from './serial-details-watch-toggles';

// 4.4, point 11 (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »):
// the old sheet said « Épisode marqué comme vu » / « … comme non vu » once
// one episode's mark was written (SeriesDetailPage.tsx:607-627) — never
// before, never when the write failed. Here it says so once the position is
// saved or cleared, and only while the same series is still on screen, as
// the season's batch does (serial-details-season-watch.service.ts:45-50).
// 3R-EPISODE-VU-ECRITURE-RATEE-F6: through the strict writes — the plain
// ones never reject (playback-position.service.ts), so a mark that was not
// saved still showed « vu » and said so.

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
    const notifyEpisodeFailed = jest.fn();
    const update = jest.fn(() => {
        order.push('row');
    });
    const remove = jest.fn(() => {
        order.push('row');
    });
    const state = {
        update,
        remove,
    } as unknown as SerialDetailsPlaybackPositionState;
    const toggles = new SerialDetailsWatchToggles({
        playbackPositions: {
            savePlaybackPositionOrThrow: save,
            clearPlaybackPositionOrThrow: clear,
        },
        seasonWatch: { handle: jest.fn(), notifyEpisode, notifyEpisodeFailed },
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
        notifyEpisodeFailed,
        update,
        remove,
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
        // The row and its words never wait for the account's positions,
        // read again after (5-GESTES-F1, line 58).
        expect(order).toEqual(['save', 'row', 'toast:watched', 'reload']);
    });

    it('says « marked as unwatched » once the position is cleared', async () => {
        const { toggles, notifyEpisode, order } = setup();

        await toggles.toggleEpisode({
            contentXtreamId: 101,
            nextPosition: null,
        });

        expect(notifyEpisode).toHaveBeenCalledTimes(1);
        expect(notifyEpisode).toHaveBeenCalledWith(false);
        expect(order).toEqual(['clear', 'row', 'toast:unwatched', 'reload']);
    });

    it.each([
        ['mark', position],
        ['unmark', null],
    ])(
        'keeps the row and says it failed when the %s is not written',
        async (_name, nextPosition) => {
            const sheet = setup();
            sheet.save.mockRejectedValue(new Error('disk full'));
            sheet.clear.mockRejectedValue(new Error('disk full'));

            await sheet.toggles.toggleEpisode({
                contentXtreamId: 101,
                nextPosition,
            });

            expect(sheet.update).not.toHaveBeenCalled();
            expect(sheet.remove).not.toHaveBeenCalled();
            expect(sheet.notifyEpisode).not.toHaveBeenCalled();
            expect(sheet.notifyEpisodeFailed).toHaveBeenCalledTimes(1);
        }
    );

    it('writes once more after a passing failure, and says only the mark', async () => {
        const { toggles, save, update, notifyEpisode, notifyEpisodeFailed } =
            setup();
        save.mockRejectedValueOnce(new Error('database is locked'));

        await toggles.toggleEpisode({
            contentXtreamId: 101,
            nextPosition: position,
        });

        expect(save).toHaveBeenCalledTimes(2);
        expect(update).toHaveBeenCalledWith(position);
        expect(notifyEpisode).toHaveBeenCalledWith(true);
        expect(notifyEpisodeFailed).not.toHaveBeenCalled();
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

    it('says no failure once another series is on screen', async () => {
        const { toggles, save, notifyEpisodeFailed, leave } = setup();
        save.mockImplementation(async () => {
            leave();
            throw new Error('disk full');
        });

        await toggles.toggleEpisode({
            contentXtreamId: 101,
            nextPosition: position,
        });

        expect(notifyEpisodeFailed).not.toHaveBeenCalled();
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
