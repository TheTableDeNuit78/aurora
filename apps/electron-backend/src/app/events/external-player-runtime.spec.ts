const send = jest.fn();
// Aurora's window, alive unless a test destroys it.
const mockWindowState = { destroyed: false };

jest.mock('../app', () => ({
    __esModule: true,
    default: {
        mainWindow: {
            isDestroyed: () => mockWindowState.destroyed,
            webContents: { send: (...args: unknown[]) => send(...args) },
        },
    },
}));

import {
    readExternalPlayerErrorCode,
    type PlaybackPositionData,
    type PlayerContentInfo,
} from '@iptvnator/shared/interfaces';
import { connectExternalPositionWriter } from './external-player-position-save';
import {
    buildPlayerStartError,
    classifyPlayerError,
    externalPlayerSessions,
    sendPlaybackPositionUpdate,
    sendPlayerErrorNotification,
} from './external-player-runtime';

describe('external player error notifications', () => {
    beforeEach(() => send.mockClear());

    it.each([
        ['Failed to open https://example.test/live.m3u8', 'stream-open-failed'],
        ['Protocol not found', 'unsupported-protocol'],
        ['Connection refused', 'connection-failed'],
        ['HTTP error 403 Forbidden', 'access-denied'],
        ['HTTP error 404 Not Found', 'stream-not-found'],
        ['tcp: Timed out', 'timed-out'],
        ['some unrecognised output', null],
    ])('classifies %j as %s', (output, code) => {
        expect(classifyPlayerError(output)).toBe(code);
    });

    it('sends a code and the raw output instead of an English sentence', () => {
        sendPlayerErrorNotification('MPV', 'HTTP error 403 Forbidden');

        expect(send).toHaveBeenCalledWith('player-error', {
            player: 'MPV',
            code: 'access-denied',
            error: 'HTTP error 403 Forbidden',
        });
    });

    it('lets the caller name the code', () => {
        sendPlayerErrorNotification(
            'VLC',
            'VLC player closed unexpectedly (exit code: 1)',
            'closed-unexpectedly'
        );

        expect(send).toHaveBeenCalledWith(
            'player-error',
            expect.objectContaining({ code: 'closed-unexpectedly' })
        );
    });

    it('tags start failures so the renderer can translate the rejection', () => {
        const error = buildPlayerStartError('MPV', new Error('spawn ENOENT'), {
            mode: 'direct',
            playerPath: 'mpv',
            command: 'mpv',
            argsPrefix: [],
        });

        expect(readExternalPlayerErrorCode(error)).toBe('start-failed');
        expect(error.message).toContain(
            'Failed to start MPV player: spawn ENOENT'
        );
    });
});

/**
 * 3R-POSITION-ARRET (Hugo, 30 Nov 2026 at 20:04: « au moment où je quitte la
 * série ou le film, ça doit bien enregistrer la dernière position »): what
 * MPV or VLC reports reaches the PC's database even without a page to save it.
 */
describe('external player positions reach the PC whatever happens', () => {
    const contentInfo: PlayerContentInfo = {
        playlistId: 'playlist-1',
        contentXtreamId: 7,
        contentType: 'vod',
    };
    const rows: { playlistId: string; data: PlaybackPositionData }[] = [];
    const save = jest.fn(
        async (playlistId: string, data: PlaybackPositionData) => {
            rows.push({ playlistId, data });
        }
    );
    const onSaved = jest.fn();
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    const seconds = () => rows.map((row) => row.data.positionSeconds);

    function beginFilm() {
        return externalPlayerSessions.beginSession({
            player: 'mpv',
            title: 'Film',
            streamUrl: 'https://example.test/film.mkv',
            contentInfo,
        });
    }

    beforeEach(() => {
        send.mockClear();
        save.mockClear();
        onSaved.mockClear();
        rows.length = 0;
        mockWindowState.destroyed = false;
        connectExternalPositionWriter({ save, onSaved });
    });

    afterEach(() => {
        connectExternalPositionWriter(null);
        mockWindowState.destroyed = false;
    });

    it("writes a position MPV or VLC sends while Aurora's window is destroyed", async () => {
        mockWindowState.destroyed = true;

        sendPlaybackPositionUpdate('closed-window', contentInfo, {
            positionSeconds: 61.8,
            durationSeconds: 3000,
        });
        await settle();

        expect(send).not.toHaveBeenCalled();
        expect(save).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledWith('playlist-1', {
            sessionId: 'closed-window',
            playlistId: 'playlist-1',
            contentXtreamId: 7,
            contentType: 'vod',
            positionSeconds: 61,
            durationSeconds: 3000,
        });
        expect(onSaved).toHaveBeenCalledTimes(1);
    });

    it('still sends the position to a live window as before, and leaves the writing on the way to its page', async () => {
        sendPlaybackPositionUpdate('live-window', contentInfo, {
            positionSeconds: 42,
            durationSeconds: 3000,
        });
        await settle();

        expect(send).toHaveBeenCalledWith('playback-position-update', {
            sessionId: 'live-window',
            positionSeconds: 42,
            durationSeconds: 3000,
            ...contentInfo,
        });
        expect(save).not.toHaveBeenCalled();
    });

    it('writes the last position exactly once when the player closes', async () => {
        const session = beginFilm();
        sendPlaybackPositionUpdate(session.id, contentInfo, {
            positionSeconds: 1500.9,
            durationSeconds: 3000,
        });
        await settle();
        expect(save).not.toHaveBeenCalled();

        externalPlayerSessions.markClosed(session.id);
        await settle();
        externalPlayerSessions.markClosed(session.id);
        await settle();

        expect(save).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledWith(
            'playlist-1',
            expect.objectContaining({
                sessionId: session.id,
                positionSeconds: 1500,
                durationSeconds: 3000,
            })
        );
    });

    it('drops a position that lands after its player closed', async () => {
        const session = beginFilm();
        mockWindowState.destroyed = true;

        sendPlaybackPositionUpdate(session.id, contentInfo, {
            positionSeconds: 200,
            durationSeconds: 3000,
        });
        await settle();
        externalPlayerSessions.markClosed(session.id);
        await settle();
        sendPlaybackPositionUpdate(session.id, contentInfo, {
            positionSeconds: 190,
            durationSeconds: 3000,
        });
        await settle();

        expect(seconds()).toEqual([200]);
    });

    it('writes nothing without a playlist', async () => {
        mockWindowState.destroyed = true;

        sendPlaybackPositionUpdate(
            'live-channel',
            { ...contentInfo, playlistId: '' },
            { positionSeconds: 30, durationSeconds: null }
        );
        await settle();

        expect(save).not.toHaveBeenCalled();
    });

    it('lets two sessions each write their own position', async () => {
        mockWindowState.destroyed = true;
        const episode: PlayerContentInfo = {
            playlistId: 'playlist-2',
            contentXtreamId: 70,
            contentType: 'episode',
            seriesXtreamId: 9,
            seasonNumber: 1,
            episodeNumber: 3,
        };

        sendPlaybackPositionUpdate('mpv-one', contentInfo, {
            positionSeconds: 10,
            durationSeconds: 3000,
        });
        sendPlaybackPositionUpdate('vlc-two', episode, {
            positionSeconds: 20,
            durationSeconds: 1500,
        });
        await settle();

        expect(
            rows.map(({ playlistId, data }) => [
                playlistId,
                data.sessionId,
                data.positionSeconds,
            ])
        ).toEqual([
            ['playlist-1', 'mpv-one', 10],
            ['playlist-2', 'vlc-two', 20],
        ]);
    });
});
