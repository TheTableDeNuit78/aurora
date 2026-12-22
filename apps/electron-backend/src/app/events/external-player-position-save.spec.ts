/**
 * 3R-POSITION-ARRET (Hugo, 30 Nov 2026 at 20:04: « au moment où je quitte la
 * série ou le film, ça doit bien enregistrer la dernière position »): what
 * MPV or VLC reports is written on the PC whatever happens, once, in order.
 */
import type {
    PlaybackPositionData,
    PlayerContentInfo,
} from '@iptvnator/shared/interfaces';
import {
    EXTERNAL_POSITION_FLUSH_TIMEOUT_MS,
    EXTERNAL_POSITION_RETRY_DELAY_MS,
    ExternalPlayerPositionSaver,
} from './external-player-position-save';

const film: PlayerContentInfo = {
    playlistId: 'playlist-1',
    contentXtreamId: 7,
    contentType: 'vod',
};
const episode: PlayerContentInfo = {
    playlistId: 'playlist-1',
    contentXtreamId: 70,
    contentType: 'episode',
    seriesXtreamId: 9,
    seasonNumber: 1,
    episodeNumber: 2,
};

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((res) => {
        resolve = res;
    });
    return { promise, resolve };
}

/** A saver whose database keeps every confirmed write, in order. */
function setup() {
    const base: { playlistId: string; data: PlaybackPositionData }[] = [];
    const save = jest.fn(
        async (playlistId: string, data: PlaybackPositionData) => {
            base.push({ playlistId, data });
        }
    );
    const onSaved = jest.fn();
    const warn = jest.fn();
    const saver = new ExternalPlayerPositionSaver({ warn });
    saver.connect({ save, onSaved });
    const seconds = () => base.map((row) => row.data.positionSeconds);
    return { saver, save, onSaved, warn, base, seconds };
}

const settle = () => jest.advanceTimersByTimeAsync(0);

describe('external player position saver', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.clearAllTimers();
        jest.useRealTimers();
    });

    it('writes a position the page cannot receive: its playlist, the second rounded down, the duration', async () => {
        const { saver, save, onSaved } = setup();

        saver.record(
            's1',
            film,
            { positionSeconds: 125.9, durationSeconds: 5400 },
            false
        );
        await settle();

        expect(save).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledWith('playlist-1', {
            sessionId: 's1',
            playlistId: 'playlist-1',
            contentXtreamId: 7,
            contentType: 'vod',
            positionSeconds: 125,
            durationSeconds: 5400,
        });
        expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it('leaves to the page the positions the page receives', async () => {
        const { saver, save } = setup();

        saver.record(
            's1',
            film,
            { positionSeconds: 60, durationSeconds: 5400 },
            true
        );
        saver.record(
            's1',
            film,
            { positionSeconds: 65, durationSeconds: 5400 },
            true
        );
        await settle();

        expect(save).not.toHaveBeenCalled();
    });

    it('writes the last position exactly once when the player closes, however old the last poll', async () => {
        const { saver, save, seconds } = setup();

        saver.record(
            's1',
            episode,
            { positionSeconds: 1200.4, durationSeconds: 2600 },
            true
        );
        await jest.advanceTimersByTimeAsync(4_000);
        await saver.sessionEnded('s1', true);
        await saver.sessionEnded('s1', true);
        await settle();

        expect(seconds()).toEqual([1200]);
        expect(save).toHaveBeenCalledWith(
            'playlist-1',
            expect.objectContaining({
                contentType: 'episode',
                contentXtreamId: 70,
                seriesXtreamId: 9,
                seasonNumber: 1,
                episodeNumber: 2,
                positionSeconds: 1200,
                durationSeconds: 2600,
            })
        );
    });

    it('ends on the last second sent to the page, so a late page write is followed by the same second', async () => {
        const { saver, seconds } = setup();

        saver.record(
            's1',
            film,
            { positionSeconds: 110, durationSeconds: 5400 },
            true
        );
        saver.record(
            's1',
            film,
            { positionSeconds: 120, durationSeconds: 5400 },
            true
        );
        await saver.sessionEnded('s1', true);

        expect(seconds()).toEqual([120]);
    });

    it('never writes the same second twice, on the way or at the end', async () => {
        const { saver, seconds } = setup();

        saver.record(
            's1',
            film,
            { positionSeconds: 120.2, durationSeconds: 5400 },
            false
        );
        await settle();
        saver.record(
            's1',
            film,
            { positionSeconds: 120.9, durationSeconds: 5400 },
            false
        );
        await settle();
        await saver.sessionEnded('s1', true);

        expect(seconds()).toEqual([120]);
    });

    it('never writes an older second after a newer one: a slow write is followed by the newest only', async () => {
        const { saver, save, base, seconds } = setup();
        const slow = deferred();
        save.mockImplementationOnce(async (playlistId, data) => {
            await slow.promise;
            base.push({ playlistId, data });
        });

        saver.record(
            's1',
            film,
            { positionSeconds: 110, durationSeconds: 5400 },
            false
        );
        await settle();
        saver.record(
            's1',
            film,
            { positionSeconds: 115, durationSeconds: 5400 },
            false
        );
        saver.record(
            's1',
            film,
            { positionSeconds: 120, durationSeconds: 5400 },
            false
        );
        await settle();
        expect(save).toHaveBeenCalledTimes(1);
        slow.resolve();
        await settle();

        expect(seconds()).toEqual([110, 120]);

        // A poll reply that lands after the player closed: dropped.
        await saver.sessionEnded('s1', true);
        saver.record(
            's1',
            film,
            { positionSeconds: 110, durationSeconds: 5400 },
            false
        );
        await settle();

        expect(seconds()).toEqual([110, 120]);
    });

    it('writes a rewind: older means received earlier, not a smaller second', async () => {
        const { saver, seconds } = setup();

        saver.record(
            's1',
            film,
            { positionSeconds: 300, durationSeconds: 5400 },
            false
        );
        await settle();
        saver.record(
            's1',
            film,
            { positionSeconds: 120, durationSeconds: 5400 },
            false
        );
        await settle();
        await saver.sessionEnded('s1', true);

        expect(seconds()).toEqual([300, 120]);
    });

    it('retries a failed write once, with the newest position', async () => {
        const { saver, save, warn, seconds } = setup();
        save.mockRejectedValueOnce(new Error('SQLITE_BUSY'));

        saver.record(
            's1',
            film,
            { positionSeconds: 110, durationSeconds: 5400 },
            false
        );
        await settle();
        expect(save).toHaveBeenCalledTimes(1);
        saver.record(
            's1',
            film,
            { positionSeconds: 120, durationSeconds: 5400 },
            false
        );
        await jest.advanceTimersByTimeAsync(EXTERNAL_POSITION_RETRY_DELAY_MS);

        expect(save).toHaveBeenCalledTimes(2);
        expect(seconds()).toEqual([120]);
        expect(warn).not.toHaveBeenCalled();
    });

    it('tells a write that fails twice, and never takes it as saved', async () => {
        const { saver, save, warn, onSaved, seconds } = setup();
        const failure = new Error('database is locked');
        save.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);

        saver.record(
            's1',
            film,
            { positionSeconds: 300, durationSeconds: 5400 },
            false
        );
        await jest.advanceTimersByTimeAsync(EXTERNAL_POSITION_RETRY_DELAY_MS);

        expect(save).toHaveBeenCalledTimes(2);
        expect(onSaved).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('could not be saved'),
            expect.objectContaining({
                sessionId: 's1',
                playlistId: 'playlist-1',
                contentType: 'vod',
                contentXtreamId: 7,
                positionSeconds: 300,
            }),
            failure
        );

        // Not taken as saved: the end of the session writes it again.
        await saver.sessionEnded('s1', true);

        expect(save).toHaveBeenCalledTimes(3);
        expect(seconds()).toEqual([300]);
        expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it('keeps saving after the server mirror throws, and tells it', async () => {
        const { saver, onSaved, warn, seconds } = setup();
        onSaved.mockImplementationOnce(() => {
            throw new Error('mirror down');
        });

        saver.record(
            's1',
            film,
            { positionSeconds: 10, durationSeconds: 5400 },
            false
        );
        await settle();
        saver.record(
            's1',
            film,
            { positionSeconds: 20, durationSeconds: 5400 },
            false
        );
        await settle();

        expect(seconds()).toEqual([10, 20]);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('server mirror'),
            expect.any(Error)
        );
    });

    it('writes nothing without a playlist (a live channel, an M3U)', async () => {
        const { saver, save } = setup();

        saver.record(
            'live',
            { ...film, playlistId: '' },
            { positionSeconds: 30, durationSeconds: null },
            false
        );
        saver.record(
            'm3u',
            undefined,
            { positionSeconds: 30, durationSeconds: null },
            false
        );
        await saver.sessionEnded('live', true);
        await saver.sessionEnded('m3u', true);

        expect(saver.flush()).toBeNull();
        expect(save).not.toHaveBeenCalled();
    });

    it('lets each session write its own position', async () => {
        const { saver, base } = setup();

        saver.record(
            'mpv-session',
            film,
            { positionSeconds: 100, durationSeconds: 5400 },
            false
        );
        saver.record(
            'vlc-session',
            episode,
            { positionSeconds: 200, durationSeconds: 2600 },
            false
        );
        await settle();
        await saver.sessionEnded('mpv-session', true);
        saver.record(
            'vlc-session',
            episode,
            { positionSeconds: 205, durationSeconds: 2600 },
            false
        );
        await settle();

        expect(
            base.map(({ data }) => [
                data.sessionId,
                data.contentXtreamId,
                data.positionSeconds,
            ])
        ).toEqual([
            ['mpv-session', 7, 100],
            ['vlc-session', 70, 200],
            ['vlc-session', 70, 205],
        ]);
    });

    it('keeps a session after an error status: its last position is written, and the next ones too', async () => {
        const { saver, seconds } = setup();

        saver.record(
            's1',
            film,
            { positionSeconds: 70, durationSeconds: 5400 },
            true
        );
        await saver.sessionEnded('s1', false);
        saver.record(
            's1',
            film,
            { positionSeconds: 75, durationSeconds: 5400 },
            false
        );
        await settle();

        expect(seconds()).toEqual([70, 75]);
    });

    it('writes a finished film with its duration (the page counts it watched), and leaves an unknown duration out', async () => {
        const { saver, base } = setup();

        saver.record(
            's1',
            film,
            { positionSeconds: 5398.6, durationSeconds: 5400 },
            false
        );
        saver.record(
            's2',
            episode,
            { positionSeconds: 42, durationSeconds: null },
            false
        );
        await settle();

        // 5398 / 5400 is over the page's 90 % (PORTAL_WATCHED_PROGRESS_PERCENT).
        expect(base[0].data).toEqual(
            expect.objectContaining({
                positionSeconds: 5398,
                durationSeconds: 5400,
            })
        );
        expect(base[1].data.positionSeconds).toBe(42);
        expect('durationSeconds' in base[1].data).toBe(false);
    });

    it('writes on quit the last position of each session not yet written, then lets the quit go on', async () => {
        const { saver, seconds } = setup();

        saver.record(
            's1',
            film,
            { positionSeconds: 4321.7, durationSeconds: 5400 },
            true
        );
        saver.record(
            's2',
            episode,
            { positionSeconds: 50, durationSeconds: 2600 },
            false
        );
        await settle();
        expect(seconds()).toEqual([50]);

        const flushing = saver.flush();
        expect(flushing).not.toBeNull();
        await flushing;

        expect(seconds()).toEqual([50, 4321]);
        // Nothing left to write: the next quit is not held.
        expect(saver.flush()).toBeNull();
        // The players closing afterwards write nothing twice.
        await saver.sessionEnded('s1', true);
        await saver.sessionEnded('s2', true);
        expect(seconds()).toEqual([50, 4321]);
    });

    it('holds the quit no longer than its limit when the database does not answer', async () => {
        const { saver, save } = setup();
        save.mockImplementation(() => new Promise<void>(() => undefined));
        saver.record(
            's1',
            film,
            { positionSeconds: 10, durationSeconds: 5400 },
            true
        );

        let done = false;
        void saver.flush()?.then(() => {
            done = true;
        });
        await jest.advanceTimersByTimeAsync(
            EXTERNAL_POSITION_FLUSH_TIMEOUT_MS - 1
        );
        expect(done).toBe(false);
        await jest.advanceTimersByTimeAsync(1);

        expect(done).toBe(true);
    });

    it('writes nothing and holds no quit until a writer is connected', async () => {
        const saver = new ExternalPlayerPositionSaver({ warn: jest.fn() });

        saver.record(
            's1',
            film,
            { positionSeconds: 10, durationSeconds: 5400 },
            false
        );
        await saver.sessionEnded('s1', true);

        expect(saver.flush()).toBeNull();
    });
});

/**
 * 3R-POSITION-MPV-1S: MPV is read every second; the page still gets one
 * position every 5 s. The reads in between are kept, never written while
 * playing, and the end or the quit writes the last second read.
 */
describe('external player position saver: the seconds read between two page updates', () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.clearAllTimers();
        jest.useRealTimers();
    });

    it('keeps the seconds read after the page update without writing them, then writes the last one when the player closes', async () => {
        const { saver, save, seconds } = setup();

        saver.record(
            's1',
            film,
            { positionSeconds: 60, durationSeconds: 5400 },
            true
        );
        saver.keep('s1', film, {
            positionSeconds: 61.2,
            durationSeconds: 5400,
        });
        saver.keep('s1', film, {
            positionSeconds: 62.4,
            durationSeconds: 5400,
        });
        saver.keep('s1', film, {
            positionSeconds: 63.9,
            durationSeconds: 5400,
        });
        await jest.advanceTimersByTimeAsync(4_000);
        expect(save).not.toHaveBeenCalled();

        await saver.sessionEnded('s1', true);

        expect(seconds()).toEqual([63]);
        expect(save).toHaveBeenCalledWith('playlist-1', {
            sessionId: 's1',
            playlistId: 'playlist-1',
            contentXtreamId: 7,
            contentType: 'vod',
            positionSeconds: 63,
            durationSeconds: 5400,
        });
    });

    it('writes on quit the last second kept, once', async () => {
        const { saver, seconds } = setup();

        saver.record(
            's1',
            episode,
            { positionSeconds: 1200, durationSeconds: 2600 },
            true
        );
        saver.keep('s1', episode, {
            positionSeconds: 1203.5,
            durationSeconds: 2600,
        });

        const flushing = saver.flush();
        expect(flushing).not.toBeNull();
        await flushing;

        expect(seconds()).toEqual([1203]);
        // Nothing left to write: the next quit is not held, and the player
        // closing afterwards writes nothing twice.
        expect(saver.flush()).toBeNull();
        await saver.sessionEnded('s1', true);
        expect(seconds()).toEqual([1203]);
    });

    it('never writes a kept second on the way, even with no page: one write per position sent, as before', async () => {
        const { saver, save, seconds } = setup();

        saver.record(
            's1',
            film,
            { positionSeconds: 60, durationSeconds: 5400 },
            false
        );
        await settle();
        expect(seconds()).toEqual([60]);

        saver.keep('s1', film, { positionSeconds: 61, durationSeconds: 5400 });
        saver.keep('s1', film, { positionSeconds: 62, durationSeconds: 5400 });
        await jest.advanceTimersByTimeAsync(4_000);
        expect(save).toHaveBeenCalledTimes(1);

        saver.record(
            's1',
            film,
            { positionSeconds: 65, durationSeconds: 5400 },
            false
        );
        await settle();
        expect(seconds()).toEqual([60, 65]);

        saver.keep('s1', film, { positionSeconds: 66, durationSeconds: 5400 });
        await settle();
        expect(seconds()).toEqual([60, 65]);

        await saver.sessionEnded('s1', true);
        expect(seconds()).toEqual([60, 65, 66]);
    });

    it('writes once at the end a kept second equal to the one sent to the page', async () => {
        const { saver, seconds } = setup();

        saver.record(
            's1',
            film,
            { positionSeconds: 60.2, durationSeconds: 5400 },
            true
        );
        saver.keep('s1', film, {
            positionSeconds: 60.8,
            durationSeconds: 5400,
        });
        await saver.sessionEnded('s1', true);

        expect(seconds()).toEqual([60]);
        expect(saver.flush()).toBeNull();
    });

    it('keeps nothing it would not record: no playlist, a second that is not a number, an ended session', async () => {
        const { saver, save, seconds } = setup();

        saver.keep(
            'live',
            { ...film, playlistId: '' },
            { positionSeconds: 30, durationSeconds: null }
        );
        saver.keep('m3u', undefined, {
            positionSeconds: 30,
            durationSeconds: null,
        });
        saver.record(
            's1',
            film,
            { positionSeconds: 60, durationSeconds: 5400 },
            true
        );
        saver.keep('s1', film, {
            positionSeconds: Number.NaN,
            durationSeconds: 5400,
        });
        saver.keep('s1', film, {
            positionSeconds: Number.POSITIVE_INFINITY,
            durationSeconds: 5400,
        });
        saver.keep('s1', film, { positionSeconds: -1, durationSeconds: 5400 });
        await saver.sessionEnded('live', true);
        await saver.sessionEnded('m3u', true);
        await saver.sessionEnded('s1', true);
        expect(seconds()).toEqual([60]);

        // A read that lands after the player closed: dropped.
        saver.keep('s1', film, { positionSeconds: 70, durationSeconds: 5400 });
        expect(saver.flush()).toBeNull();
        await settle();
        expect(save).toHaveBeenCalledTimes(1);
    });
});
