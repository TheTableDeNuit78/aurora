import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { SerialDetailsPlaybackPositionState } from './serial-details-playback-position-state';
import type { SerialDetailsSeasonWatchService } from './serial-details-season-watch.service';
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
// 5-VU-AU-CLIC-F4: the row itself changes at the click, before the write,
// and comes back when it is refused; only the words wait.

const position = {
    contentXtreamId: 101,
    contentType: 'episode',
    seriesXtreamId: 7,
    playlistId: 'playlist-1',
    positionSeconds: 2700,
    durationSeconds: 2700,
} as unknown as PlaybackPositionData;

function setup(stored: PlaybackPositionData[] = []) {
    const order: string[] = [];
    let playlist = 'playlist-1';
    let series = 7;
    const state = new SerialDetailsPlaybackPositionState();
    state.updateMany(stored);
    /** Each step, with what the episode's row shows at that moment. */
    const step = (name: string) => {
        const row = state.positions().has(101) ? 'seen' : 'unseen';
        order.push(`${name}, ${row}`);
    };
    const save = jest.fn(async () => step('save'));
    const clear = jest.fn(async () => step('clear'));
    const notifyEpisode = jest.fn((watched: boolean) =>
        step(watched ? 'toast:watched' : 'toast:unwatched')
    );
    const notifyEpisodeFailed = jest.fn();
    // A season, written through the page's queue as the real one is.
    const handle = async (
        ...args: Parameters<SerialDetailsSeasonWatchService['handle']>
    ) => {
        await args[5]?.(async () => step('season'));
        return true;
    };
    const toggles = new SerialDetailsWatchToggles({
        playbackPositions: {
            savePlaybackPositionOrThrow: save,
            clearPlaybackPositionOrThrow: clear,
        },
        seasonWatch: { handle, notifyEpisode, notifyEpisodeFailed },
        state,
        playlistId: () => playlist,
        seriesXtreamId: () => series,
        reloadStorePositions: jest.fn(async () => step('reload')),
    });
    return {
        toggles,
        save,
        clear,
        notifyEpisode,
        notifyEpisodeFailed,
        state,
        order,
        // The page drops the rows of the series it leaves.
        leave: () => {
            series = 8;
            state.reset();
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
        // The row is there before the write, and its words never wait for
        // the account's positions, read again after (5-GESTES-F1, line 58).
        expect(order).toEqual([
            'save, seen',
            'toast:watched, seen',
            'reload, seen',
        ]);
    });

    it('says « marked as unwatched » once the position is cleared', async () => {
        const { toggles, notifyEpisode, order } = setup([position]);

        await toggles.toggleEpisode({
            contentXtreamId: 101,
            nextPosition: null,
        });

        expect(notifyEpisode).toHaveBeenCalledTimes(1);
        expect(notifyEpisode).toHaveBeenCalledWith(false);
        expect(order).toEqual([
            'clear, unseen',
            'toast:unwatched, unseen',
            'reload, unseen',
        ]);
    });

    it.each([
        ['mark', position, []],
        ['unmark', null, [position]],
    ])(
        'gives the row back and says it failed when the %s is not written',
        async (_name, nextPosition, stored) => {
            const sheet = setup(stored);
            const before = sheet.state.positions();
            sheet.save.mockRejectedValue(new Error('disk full'));
            sheet.clear.mockRejectedValue(new Error('disk full'));

            await sheet.toggles.toggleEpisode({
                contentXtreamId: 101,
                nextPosition,
            });

            expect(sheet.state.positions()).toBe(before);
            expect(sheet.notifyEpisode).not.toHaveBeenCalled();
            expect(sheet.notifyEpisodeFailed).toHaveBeenCalledTimes(1);
        }
    );

    it('writes once more after a passing failure, and says only the mark', async () => {
        const { toggles, save, state, notifyEpisode, notifyEpisodeFailed } =
            setup();
        save.mockRejectedValueOnce(new Error('database is locked'));

        await toggles.toggleEpisode({
            contentXtreamId: 101,
            nextPosition: position,
        });

        expect(save).toHaveBeenCalledTimes(2);
        expect(state.positions().get(101)).toMatchObject(position);
        expect(notifyEpisode).toHaveBeenCalledWith(true);
        expect(notifyEpisodeFailed).not.toHaveBeenCalled();
    });

    it('writes the clicks one at a time, a season after its episodes: the last one has the last word', async () => {
        const { toggles, save, state, order } = setup();
        save.mockRejectedValueOnce(new Error('database is locked'));

        const clicks = [
            toggles.toggleEpisode({
                contentXtreamId: 101,
                nextPosition: position,
            }),
            toggles.toggleEpisode({ contentXtreamId: 101, nextPosition: null }),
            toggles.toggleBatch({ markWatched: false, requests: [] }, 'season'),
        ];
        expect(state.positions().has(101)).toBe(false);
        await Promise.all(clicks);

        const done = order.filter((name) => /^(save|clear|season)/.test(name));
        expect(done).toEqual([
            'save, unseen',
            'clear, unseen',
            'season, unseen',
        ]);
        expect(state.positions().has(101)).toBe(false);
    });

    it('says nothing once another series is on screen', async () => {
        const { toggles, save, state, notifyEpisode, leave } = setup();
        save.mockImplementationOnce(async () => leave());

        await toggles.toggleEpisode({
            contentXtreamId: 101,
            nextPosition: position,
        });

        expect(state.positions().size).toBe(0);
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
