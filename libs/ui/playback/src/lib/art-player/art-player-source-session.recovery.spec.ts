import type { PlaybackDiagnostic } from '@iptvnator/playback/util';
import { ErrorDetails, ErrorTypes } from 'hls.js';
import {
    MockHls,
    createMpegTsPlayer,
    createSession,
    hlsInstances,
    mpegTsInstances,
    initArtPlayerSourceSessionModule,
    resetArtPlayerSourceFixtures,
} from './art-player-source-session.spec-fixtures';

/** H26-5-1 — the same recovery as the HTML5 player, for ArtPlayer's hls.js. */
describe('ArtPlayerSourceSession HLS recovery', () => {
    beforeAll(async () => {
        await initArtPlayerSourceSessionModule();
    });

    beforeEach(() => {
        jest.useFakeTimers();
        resetArtPlayerSourceFixtures();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    function playLive() {
        const emitted: PlaybackDiagnostic[] = [];
        const { session, player, video } = createSession({
            sharedControls: true,
            emitPlaybackIssue: (issue) => emitted.push(issue),
        });
        jest.spyOn(video, 'play').mockResolvedValue(undefined);
        session.attach(player);
        session.customType['m3u8']?.call(
            player,
            video,
            'https://example.test/live.m3u8',
            player
        );
        return { session, video, hls: hlsInstances[0], emitted };
    }

    it('reloads a playing live channel whose playlist answered 403 and plays it again', () => {
        const { hls, video, emitted } = playLive();
        hls.emit(MockHls.Events.FRAG_BUFFERED);
        hls.loadSource.mockClear();

        hls.emit(MockHls.Events.ERROR, null, {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.LEVEL_LOAD_ERROR,
            fatal: true,
            response: { code: 403, text: '' },
        });
        jest.runOnlyPendingTimers();

        expect(emitted).toEqual([]);
        expect(hls.loadSource).toHaveBeenCalledWith(
            'https://example.test/live.m3u8'
        );
        expect(video.play).toHaveBeenCalled();
    });

    it('recovers a fatal decode error and still reports one it cannot', () => {
        const { hls, emitted } = playLive();

        hls.emit(MockHls.Events.ERROR, null, {
            type: ErrorTypes.MEDIA_ERROR,
            details: ErrorDetails.BUFFER_APPEND_ERROR,
            fatal: true,
        });
        expect(hls.recoverMediaError).toHaveBeenCalledTimes(1);
        expect(emitted).toEqual([]);

        hls.emit(MockHls.Events.ERROR, null, {
            type: ErrorTypes.MEDIA_ERROR,
            details: ErrorDetails.BUFFER_ADD_CODEC_ERROR,
            fatal: true,
        });
        expect(emitted).toEqual([
            expect.objectContaining({ code: 'unsupported-codec' }),
        ]);
    });

    it('drops a pending reload once the session is destroyed', () => {
        const { session, hls } = playLive();
        hls.emit(MockHls.Events.FRAG_BUFFERED);
        hls.emit(MockHls.Events.ERROR, null, {
            type: ErrorTypes.NETWORK_ERROR,
            details: ErrorDetails.FRAG_LOAD_ERROR,
            fatal: true,
            response: { code: 404, text: '' },
        });
        hls.loadSource.mockClear();

        session.destroy();
        jest.runOnlyPendingTimers();

        expect(hls.loadSource).not.toHaveBeenCalled();
    });
});

/** H26-5-1b — the same for ArtPlayer's mpegts.js (the `.ts` format). */
describe('ArtPlayerSourceSession MPEG-TS live recovery', () => {
    const cutInfo = { code: -1, msg: 'Fetch stream meet Early-EOF' };

    beforeAll(async () => {
        await initArtPlayerSourceSessionModule();
    });

    beforeEach(() => {
        jest.useFakeTimers();
        resetArtPlayerSourceFixtures();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    function playLive() {
        const emitted: PlaybackDiagnostic[] = [];
        const { session, player, video } = createSession({
            sharedControls: true,
            emitPlaybackIssue: (issue) => emitted.push(issue),
        });
        session.attach(player);
        session.customType['ts']?.call(
            player,
            video,
            'https://example.test/live/1.ts',
            player
        );
        return { session, engine: mpegTsInstances[0], emitted };
    }

    it('starts a new engine on the same channel when the provider cuts a playing stream', () => {
        const { engine, emitted } = playLive();
        engine.handlers.get('media_info')?.();

        engine.handlers.get('error')?.(
            'NetworkError',
            'UnrecoverableEarlyEof',
            cutInfo
        );
        jest.runOnlyPendingTimers();

        expect(emitted).toEqual([]);
        expect(engine.destroy).toHaveBeenCalledTimes(1);
        expect(engine.handlers.size).toBe(0);
        expect(mpegTsInstances).toHaveLength(2);
        expect(createMpegTsPlayer).toHaveBeenLastCalledWith({
            type: 'mpegts',
            isLive: true,
            url: 'https://example.test/live/1.ts',
        });
        expect(mpegTsInstances[1].load).toHaveBeenCalledTimes(1);
        expect(mpegTsInstances[1].play).toHaveBeenCalledTimes(1);
    });

    it('starts a new engine when the provider closes a playing stream', () => {
        const { engine, emitted } = playLive();
        engine.handlers.get('media_info')?.();

        engine.handlers.get('loading_complete')?.();
        jest.runOnlyPendingTimers();

        expect(emitted).toEqual([]);
        expect(mpegTsInstances).toHaveLength(2);
    });

    it('keeps the panel when the channel never played', () => {
        const { engine, emitted } = playLive();

        engine.handlers.get('error')?.(
            'NetworkError',
            'HttpStatusCodeInvalid',
            { code: 403, msg: 'Forbidden' }
        );
        jest.runOnlyPendingTimers();

        expect(emitted).toEqual([
            expect.objectContaining({ code: 'network-error', httpStatus: 403 }),
        ]);
        expect(mpegTsInstances).toHaveLength(1);
    });

    it('drops a pending restart once the session is destroyed', () => {
        const { session, engine } = playLive();
        engine.handlers.get('media_info')?.();
        engine.handlers.get('loading_complete')?.();

        session.destroy();
        jest.runOnlyPendingTimers();

        expect(mpegTsInstances).toHaveLength(1);
    });
});
