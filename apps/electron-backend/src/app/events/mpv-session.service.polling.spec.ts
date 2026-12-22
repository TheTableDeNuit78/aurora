jest.mock('electron', () => ({ ipcMain: { handle: jest.fn() } }));
jest.mock('child_process', () => ({ spawn: jest.fn() }));
jest.mock('net', () => ({ createConnection: jest.fn() }));
jest.mock('../app', () => ({
    __esModule: true,
    default: { mainWindow: null },
}));
jest.mock('../services/store.service', () => ({
    MPV_PLAYER_ARGUMENTS: 'MPV_PLAYER_ARGUMENTS',
    MPV_PLAYER_PATH: 'MPV_PLAYER_PATH',
    MPV_REUSE_INSTANCE: 'MPV_REUSE_INSTANCE',
    store: { get: jest.fn(), set: jest.fn() },
}));

import { EventEmitter } from 'events';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import {
    MPV_PLAYER_PATH,
    MPV_REUSE_INSTANCE,
    store,
} from '../services/store.service';
import {
    connectExternalPositionWriter,
    externalPlayerPositions,
    flushExternalPlayerPositions,
} from './external-player-position-save';
import * as runtime from './external-player-runtime';
import {
    startPositionPolling,
    stopPositionPolling,
} from './mpv-position-polling';
import { openMpvPlayer } from './mpv-session.service';
import {
    createConnectionMock,
    createMockChildProcess,
    spawnMock,
} from './mpv-session.test-helpers';

describe('MPV position polling ownership', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        (store.get as jest.Mock).mockImplementation(
            (key: string, fallback?: unknown) =>
                ({
                    [MPV_PLAYER_PATH]: '/usr/bin/mpv',
                    [MPV_REUSE_INSTANCE]: false,
                })[key] ?? fallback
        );
        createConnectionMock.mockImplementation(() => {
            const socket = Object.assign(new EventEmitter(), {
                destroy: jest.fn(),
                write: jest.fn((request: string) => {
                    const { command } = JSON.parse(request);
                    setImmediate(() =>
                        socket.emit(
                            'data',
                            Buffer.from(
                                JSON.stringify({
                                    data: command[1] === 'time-pos' ? 42 : 120,
                                }) + '\n'
                            )
                        )
                    );
                }),
            });
            setImmediate(() => socket.emit('connect'));
            return socket;
        });
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        stopPositionPolling();
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it.each([
        ['exit', 0],
        ['error', 0],
        ['exit', 7_000],
        ['error', 7_000],
    ] as const)(
        'keeps the replacement poll after an old %s at %i ms',
        async (event, elapsed) => {
            const sendPosition = jest.spyOn(
                runtime,
                'sendPlaybackPositionUpdate'
            );
            const oldProcess = createMockChildProcess();
            const replacementProcess = createMockChildProcess();
            spawnMock
                .mockReturnValueOnce(oldProcess)
                .mockReturnValueOnce(replacementProcess);
            const contentInfo = {
                playlistId: 'playlist-1',
                contentXtreamId: 1,
                contentType: 'vod' as const,
            };
            const first = openMpvPlayer({
                title: 'First stream',
                url: 'https://example.com/one.m3u8',
                contentInfo,
            });
            await jest.advanceTimersByTimeAsync(100);
            await first;
            const second = openMpvPlayer({
                title: 'Replacement stream',
                url: 'https://example.com/two.m3u8',
                contentInfo: { ...contentInfo, contentXtreamId: 2 },
            });
            await jest.advanceTimersByTimeAsync(100);
            const replacement = await second;
            await jest.advanceTimersByTimeAsync(elapsed);
            sendPosition.mockClear();

            oldProcess.emit(
                event,
                event === 'exit' ? 0 : new Error('old child')
            );
            await jest.advanceTimersByTimeAsync(7_100);

            expect(sendPosition).toHaveBeenCalledWith(
                replacement.id,
                { ...contentInfo, contentXtreamId: 2 },
                { positionSeconds: 42, durationSeconds: 120 }
            );

            replacementProcess.emit('exit', 0);
            sendPosition.mockClear();
            await jest.advanceTimersByTimeAsync(10_000);
            expect(sendPosition).not.toHaveBeenCalled();
        }
    );
});

/**
 * 3R-POSITION-MPV-1S (Hugo, 30 Nov 2026 at 19:53: « Pour les films, il
 * faudrait savoir exactement la position »): MPV is read every second; the
 * page still gets one position every 5 s, at the same instants as before;
 * the reads in between are kept by the main process and written when MPV
 * closes or Aurora quits, so the resume point is the last second read.
 */
describe('MPV read every second, the page still every 5 s', () => {
    type ReadSocket = EventEmitter & {
        destroy: jest.Mock;
        write: jest.Mock;
    };
    const info = {
        playlistId: 'playlist-1',
        contentXtreamId: 7,
        contentType: 'vod' as const,
    };
    let t0: number;
    let reads: { property: string; at: number; socket: ReadSocket }[];
    /** The film's second when MPV is asked: 53 s at the start, then on. */
    let positionAt: (elapsedMs: number) => number | null;
    /** Reads MPV does not answer on its own: the test answers them. */
    let held: (property: string, elapsedMs: number) => boolean;
    /** Reads whose connection fails. */
    let failed: (property: string, elapsedMs: number) => boolean;
    /** Every row the database got, in order. */
    let rows: PlaybackPositionData[];
    let sendPosition: jest.SpyInstance;
    let keep: jest.SpyInstance;

    const timesOf = (property: string) =>
        reads
            .filter((read) => read.property === property)
            .map((read) => read.at);
    const rowsOf = (sessionId: string) =>
        rows
            .filter((row) => row.sessionId === sessionId)
            .map((row) => row.positionSeconds);
    const keptSeconds = () =>
        keep.mock.calls.map(([, , sample]) => sample.positionSeconds);
    const answer = (socket: ReadSocket, data: unknown) =>
        socket.emit(
            'data',
            Buffer.from(JSON.stringify({ data, error: 'success' }) + '\n')
        );

    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        t0 = Date.now();
        reads = [];
        rows = [];
        positionAt = (elapsedMs) => 53 + elapsedMs / 1000;
        held = () => false;
        failed = () => false;
        (store.get as jest.Mock).mockImplementation(
            (key: string, fallback?: unknown) =>
                ({
                    [MPV_PLAYER_PATH]: '/usr/bin/mpv',
                    [MPV_REUSE_INSTANCE]: false,
                })[key] ?? fallback
        );
        createConnectionMock.mockImplementation(() => {
            // When the read starts (the connection is made): the request is
            // written once it connects, a fake tick later.
            const at = Date.now() - t0;
            const socket: ReadSocket = Object.assign(new EventEmitter(), {
                destroy: jest.fn(),
                write: jest.fn((request: string) => {
                    const { command } = JSON.parse(request) as {
                        command: unknown[];
                    };
                    const property = String(command[1]);
                    reads.push({ property, at, socket });
                    if (failed(property, at)) {
                        setImmediate(() =>
                            socket.emit('error', new Error('EPIPE'))
                        );
                    } else if (!held(property, at)) {
                        const data =
                            property === 'time-pos' ? positionAt(at) : 5400;
                        setImmediate(() => answer(socket, data));
                    }
                    return true;
                }),
            });
            setImmediate(() => socket.emit('connect'));
            return socket;
        });
        // The page is there: it gets the position and saves it itself.
        sendPosition = jest
            .spyOn(runtime, 'sendPlaybackPositionUpdate')
            .mockImplementation((sessionId, contentInfo, snapshot) =>
                externalPlayerPositions.record(
                    sessionId,
                    contentInfo,
                    snapshot,
                    true
                )
            );
        keep = jest.spyOn(externalPlayerPositions, 'keep');
        connectExternalPositionWriter({
            save: async (_playlistId, data) => {
                rows.push(data);
            },
        });
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        stopPositionPolling();
        connectExternalPositionWriter(null);
        jest.clearAllTimers();
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('reads MPV every second from 3 s, and still sends the page one position every 5 s, at 7 s and 12 s', async () => {
        startPositionPolling('/tmp/mpv.sock', info, 'mpv-1s-cadence');
        await jest.advanceTimersByTimeAsync(12_500);

        expect(timesOf('time-pos')).toEqual([
            3_000, 4_000, 5_000, 6_000, 7_000, 8_000, 9_000, 10_000, 11_000,
            12_000,
        ]);
        // The duration is read right after the page's time-pos answers.
        expect(
            timesOf('duration').map((at) => Math.floor(at / 1000) * 1000)
        ).toEqual([7_000, 12_000]);
        expect(sendPosition.mock.calls).toEqual([
            [
                'mpv-1s-cadence',
                info,
                { positionSeconds: 60, durationSeconds: 5400 },
            ],
            [
                'mpv-1s-cadence',
                info,
                { positionSeconds: 65, durationSeconds: 5400 },
            ],
        ]);
        // The reads in between are kept, with the duration the page got last.
        const kept = (
            positionSeconds: number,
            durationSeconds: number | null
        ) => ['mpv-1s-cadence', info, { positionSeconds, durationSeconds }];
        expect(keep.mock.calls).toEqual([
            kept(56, null),
            kept(57, null),
            kept(58, null),
            kept(59, null),
            kept(61, 5400),
            kept(62, 5400),
            kept(63, 5400),
            kept(64, 5400),
        ]);
        // Nothing written while playing: the page saves what it gets.
        expect(rows).toEqual([]);
    });

    it('writes the last second read when MPV closes 3 s after a page update (63, not 60)', async () => {
        const proc = createMockChildProcess();
        spawnMock.mockReturnValueOnce(proc);
        const opening = openMpvPlayer({
            title: 'Movie',
            url: 'https://example.com/movie.mp4',
            contentInfo: info,
        });
        await jest.advanceTimersByTimeAsync(100);
        const session = await opening;
        // The page update at 7 s, then the reads at 8, 9 and 10 s.
        await jest.advanceTimersByTimeAsync(10_400);
        expect(sendPosition).toHaveBeenLastCalledWith(session.id, info, {
            positionSeconds: 60,
            durationSeconds: 5400,
        });
        expect(rowsOf(session.id)).toEqual([]);

        proc.emit('exit', 0);
        await jest.advanceTimersByTimeAsync(100);

        expect(rowsOf(session.id)).toEqual([63]);
        expect(rows.find((row) => row.sessionId === session.id)).toEqual(
            expect.objectContaining({
                playlistId: 'playlist-1',
                contentXtreamId: 7,
                contentType: 'vod',
                positionSeconds: 63,
                durationSeconds: 5400,
            })
        );
    });

    it('writes the last second read when Aurora quits during the film (63, not 60)', async () => {
        startPositionPolling('/tmp/mpv.sock', info, 'mpv-1s-quit');
        await jest.advanceTimersByTimeAsync(10_500);
        expect(sendPosition).toHaveBeenCalledTimes(1);
        expect(rows).toEqual([]);

        await flushExternalPlayerPositions();

        expect(rowsOf('mpv-1s-quit')).toEqual([63]);
    });

    it('writes no more than before while playing: with no page, one row per 5 s and none for the reads in between', async () => {
        sendPosition.mockImplementation((sessionId, contentInfo, snapshot) =>
            externalPlayerPositions.record(
                sessionId,
                contentInfo,
                snapshot,
                false
            )
        );
        startPositionPolling('/tmp/mpv.sock', info, 'mpv-1s-nopage');
        await jest.advanceTimersByTimeAsync(12_500);

        expect(keep).toHaveBeenCalledTimes(8);
        expect(rowsOf('mpv-1s-nopage')).toEqual([60, 65]);
    });

    it('never starts a read while one is still awaiting MPV', async () => {
        held = (property, at) => property === 'time-pos' && at === 3_000;
        startPositionPolling('/tmp/mpv.sock', info, 'mpv-1s-slow');
        await jest.advanceTimersByTimeAsync(4_900);
        expect(timesOf('time-pos')).toEqual([3_000]);

        answer(reads[0].socket, 56);
        // A few ms past 6 s: the 6 s read writes its request once connected.
        await jest.advanceTimersByTimeAsync(1_110);

        expect(timesOf('time-pos')).toEqual([3_000, 5_000, 6_000]);
        expect(keptSeconds()).toEqual([56, 58, 59]);
    });

    it('drops a slow read answered after the newer page read: the newest second wins', async () => {
        held = (property, at) => property === 'time-pos' && at === 6_000;
        startPositionPolling('/tmp/mpv.sock', info, 'mpv-1s-late');
        // A few ms past 7 s: the page's read writes its request once connected.
        await jest.advanceTimersByTimeAsync(7_010);
        // The page read keeps its instant, though the 6 s read is still out.
        expect(timesOf('time-pos')).toEqual([
            3_000, 4_000, 5_000, 6_000, 7_000,
        ]);
        expect(sendPosition).toHaveBeenCalledWith('mpv-1s-late', info, {
            positionSeconds: 60,
            durationSeconds: 5400,
        });

        const late = reads.find((read) => read.at === 6_000)!.socket;
        await jest.advanceTimersByTimeAsync(500);
        answer(late, 59);
        await jest.advanceTimersByTimeAsync(0);

        expect(keptSeconds()).toEqual([56, 57, 58]);
        stopPositionPolling('mpv-1s-late');
        await externalPlayerPositions.sessionEnded('mpv-1s-late', true);
        expect(rowsOf('mpv-1s-late')).toEqual([60]);
    });

    it('drops a read of a session replaced while it awaited MPV', async () => {
        held = (property, at) => property === 'time-pos' && at === 3_000;
        startPositionPolling('/tmp/mpv.sock', info, 'mpv-1s-old');
        await jest.advanceTimersByTimeAsync(3_500);
        const next = { ...info, contentXtreamId: 8 };
        startPositionPolling('/tmp/mpv.sock', next, 'mpv-1s-new');
        answer(reads[0].socket, 99);
        // The new session's first read is at 3.5 + 2 + 1 = 6.5 s; a few ms
        // past it, its answer is in.
        await jest.advanceTimersByTimeAsync(3_010);

        expect(keep).not.toHaveBeenCalledWith(
            'mpv-1s-old',
            expect.anything(),
            expect.anything()
        );
        expect(keep).toHaveBeenCalledWith('mpv-1s-new', next, {
            positionSeconds: 59.5,
            durationSeconds: null,
        });
    });

    it('leaves no timer and no read once stopped', async () => {
        startPositionPolling('/tmp/mpv.sock', info, 'mpv-1s-stop');
        await jest.advanceTimersByTimeAsync(9_500);
        // time-pos at 3 to 9 s, and the duration at 7 s.
        expect(reads).toHaveLength(8);

        stopPositionPolling('mpv-1s-stop');
        await jest.advanceTimersByTimeAsync(0);
        expect(jest.getTimerCount()).toBe(0);

        await jest.advanceTimersByTimeAsync(30_000);
        expect(reads).toHaveLength(8);
    });

    it('keeps nothing from a failed or empty read, and the page still gets its position every 5 s', async () => {
        // 3 to 6 s: MPV not ready yet (null); 8 s: the connection fails;
        // 9 s: the saver throws. 10, 11 and 13 s are kept.
        positionAt = (elapsedMs) =>
            elapsedMs < 7_000 ? null : 53 + elapsedMs / 1000;
        failed = (property, at) => property === 'time-pos' && at === 8_000;
        keep.mockImplementationOnce(() => {
            throw new Error('Synthetic keep failure');
        });
        startPositionPolling('/tmp/mpv.sock', info, 'mpv-1s-fail');
        await jest.advanceTimersByTimeAsync(13_500);

        expect(sendPosition.mock.calls).toEqual([
            [
                'mpv-1s-fail',
                info,
                { positionSeconds: 60, durationSeconds: 5400 },
            ],
            [
                'mpv-1s-fail',
                info,
                { positionSeconds: 65, durationSeconds: 5400 },
            ],
        ]);
        expect(keptSeconds()).toEqual([62, 63, 64, 66]);
        expect(timesOf('time-pos')).toContain(13_000);
    });
});
