type Handler = (event: unknown, request?: unknown) => Promise<unknown>;
const mockHandlers = new Map<string, Handler>();
jest.mock('electron', () => ({
    ipcMain: {
        handle: (channel: string, handler: Handler) =>
            mockHandlers.set(channel, handler),
    },
}));
const mockPaths = new Map<string, string>();
jest.mock('../services/other-player/windows-app-paths', () => ({
    openAppPaths: async () => (program: string) =>
        mockPaths.get(program) ?? null,
}));
const mockSpawn = jest.fn();
jest.mock('node:child_process', () => ({
    spawn: (...args: unknown[]) => mockSpawn(...args),
}));

import {
    OTHER_PLAYER_LIST,
    OTHER_PLAYER_OPEN,
    OTHER_PLAYER_PLACE,
} from '@iptvnator/shared/interfaces';
import { EventEmitter } from 'node:events';
import { registerOtherPlayerHandlers } from './other-player.events';

/** « Lire dans un autre lecteur » on the PC, as the page asks it. */
describe('other-player.events', () => {
    // A program that is there for sure, and one that is not.
    const there = process.execPath;
    const gone = `${process.execPath}.gone`;
    const url = 'http://tv.example:8080/movie/moi/secret/12.mkv';
    const platform = process.platform;
    const unref = jest.fn();
    /** The page that asks. */
    const sender = { isDestroyed: jest.fn(), send: jest.fn() };

    const call = (channel: string, request?: unknown) => {
        const handler = mockHandlers.get(channel);
        if (!handler) throw new Error('no handler registered');
        return handler({ sender }, request);
    };
    const onPlatform = (value: string) =>
        Object.defineProperty(process, 'platform', { value });
    const starts = (outcome: 'spawn' | 'error') =>
        mockSpawn.mockImplementation(() => {
            const child = Object.assign(new EventEmitter(), { unref });
            setImmediate(() => child.emit(outcome, new Error('refused')));
            return child;
        });

    beforeEach(() => {
        mockHandlers.clear();
        mockPaths.clear();
        mockSpawn.mockReset();
        unref.mockReset();
        starts('spawn');
        onPlatform('win32');
        registerOtherPlayerHandlers();
    });
    afterEach(() => onPlatform(platform));

    it('lists the players this PC has, never their path', async () => {
        await expect(call(OTHER_PLAYER_LIST)).resolves.toEqual([]);
        mockPaths.set('vlc.exe', there);
        mockPaths.set('mpv.exe', gone);
        mockPaths.set('PotPlayerMini.exe', there);
        await expect(call(OTHER_PLAYER_LIST)).resolves.toEqual([
            { id: 'vlc', name: 'VLC' },
            { id: 'potplayer', name: 'PotPlayer' },
        ]);
        onPlatform('linux');
        await expect(call(OTHER_PLAYER_LIST)).resolves.toEqual([]);
    });

    it.each([
        [
            'vlc',
            'vlc.exe',
            [url, ':start-time=1980', ':meta-title=Le "Film" -x'],
            [url],
        ],
        [
            'mpv',
            'mpv.exe',
            ['--start=1980', '--force-media-title=Le "Film" -x', '--', url],
            ['--', url],
        ],
        ['potplayer', 'PotPlayerMini64.exe', [url, '/seek=1980'], [url]],
    ])(
        'opens %s where the film was left, and from its beginning when it was not',
        async (playerId, program, left, fresh) => {
            mockPaths.set(program, there);
            const title = ' Le "Film" -x ';
            await expect(
                call(OTHER_PLAYER_OPEN, {
                    playerId,
                    url,
                    title,
                    startTime: 1980.7,
                })
            ).resolves.toEqual({ success: true });
            await call(OTHER_PLAYER_OPEN, { playerId, url });
            const how = { detached: true, stdio: 'ignore' };
            expect(mockSpawn.mock.calls).toEqual([
                [there, left, how],
                [there, fresh, how],
            ]);
            expect(unref).toHaveBeenCalledTimes(2);
        }
    );

    it.each([
        ['a player this PC does not have', { playerId: 'mpv', url }],
        ['a program the page made up', { playerId: 'calc.exe', url }],
        ['a file', { playerId: 'vlc', url: 'file:///C:/Windows/win.ini' }],
        ['an option', { playerId: 'vlc', url: '--sout=#file{dst=C:/x}' }],
        ['a second argument', { playerId: 'vlc', url: `${url} --sout=x` }],
        ['no address', { playerId: 'vlc' }],
    ])('starts nothing for %s', async (_what, request) => {
        mockPaths.set('vlc.exe', there);
        await expect(call(OTHER_PLAYER_OPEN, request)).resolves.toEqual({
            success: false,
        });
        expect(mockSpawn).not.toHaveBeenCalled();
    });

    it('says when Windows refuses to start it', async () => {
        mockPaths.set('vlc.exe', there);
        starts('error');
        await expect(
            call(OTHER_PLAYER_OPEN, { playerId: 'vlc', url })
        ).resolves.toEqual({ success: false });
    });

    /** Hugo, 29 Dec 2026 at 19:31: Aurora takes its place again after VLC. */
    describe('where his film is in VLC', () => {
        const film = '{"url":"what the page wants back"}';
        const OPENED_AT = Date.parse('2026-12-30T20:00:00Z');
        const realFetch = globalThis.fetch;
        const asks = jest.fn();

        beforeEach(() => {
            // The port is looked for, and the program found, for real.
            jest.useFakeTimers({
                now: OPENED_AT,
                doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'],
            });
            globalThis.fetch = asks.mockReset();
            sender.send.mockReset();
            sender.isDestroyed.mockReset().mockReturnValue(false);
            mockPaths.set('vlc.exe', there);
            mockPaths.set('mpv.exe', there);
        });
        afterEach(() => {
            jest.useRealTimers();
            globalThis.fetch = realFetch;
        });

        const opens = async (playerId: string): Promise<EventEmitter> => {
            await call(OTHER_PLAYER_OPEN, { playerId, url, film });
            return mockSpawn.mock.results[0].value;
        };
        /** What the page hears meanwhile: each second said, and « goes on ». */
        const heard = async (what: () => unknown) => {
            sender.send.mockClear();
            await what();
            return sender.send.mock.calls.map(([, { seconds, goesOn }]) => [
                seconds,
                goesOn,
            ]);
        };
        /** VLC read once more; `null`: it does not answer. */
        const reads = (status: object | null) =>
            heard(() => {
                const playing = { state: 'playing', currentplid: 4 };
                asks.mockImplementation(async () => {
                    if (!status) throw new Error('refused');
                    const json = { ...playing, length: 7200, ...status };
                    return { ok: true, json: async () => json };
                });
                return jest.advanceTimersByTimeAsync(2000);
            });

        it('is said once it plays, each half minute of it, and as VLC is closed', async () => {
            const vlc = await opens('vlc');
            expect(await reads(null)).toEqual([]);
            expect(await reads({ state: 'stopped', time: 0 })).toEqual([]);
            expect(await reads({ time: 0 })).toEqual([]);
            expect(await reads({ time: 1980 })).toEqual([[1980, false]]);
            expect(sender.send).toHaveBeenCalledWith(OTHER_PLAYER_PLACE, {
                film,
                seconds: 1980,
                fileSeconds: 7200,
                since: OPENED_AT,
                at: OPENED_AT + 8000,
                goesOn: false,
            });
            expect(await reads({ time: 1990 })).toEqual([]);
            expect(await reads({ time: 2010 })).toEqual([[2010, true]]);
            expect(await reads({ time: 2025 })).toEqual([]);
            expect(await heard(() => vlc.emit('exit'))).toEqual([
                [2025, false],
            ]);

            asks.mockClear();
            expect(await reads({ time: 2100 })).toEqual([]);
            expect(asks).not.toHaveBeenCalled();
        });

        it('is asked of this PC alone, with a password of the moment', async () => {
            await opens('vlc');
            await reads({ time: 1980 });
            const [[, args]] = mockSpawn.mock.calls;
            expect(args).toEqual([
                '--no-one-instance',
                '--extraintf=http',
                '--http-host=127.0.0.1',
                expect.stringMatching(/^--http-port=\d+$/),
                expect.stringMatching(/^--http-password=[0-9a-f]{32}$/),
                url,
            ]);
            const [port, password] = [args[3], args[4]].map(
                (arg: string) => arg.split('=')[1]
            );
            expect(asks).toHaveBeenCalledWith(
                `http://127.0.0.1:${port}/requests/status.json`,
                expect.objectContaining({
                    headers: { Authorization: `Basic ${btoa(`:${password}`)}` },
                })
            );
        });

        it.each([
            ['another file plays in its window', { currentplid: 5, time: 12 }],
            ['it is over', { state: 'stopped', currentplid: -1, time: 0 }],
        ])('is said a last time when %s', async (_when, status) => {
            const vlc = await opens('vlc');
            await reads({ time: 1980 });
            await reads({ time: 1995 });
            expect(await reads(status)).toEqual([[1995, false]]);
            expect(await reads(status)).toEqual([]);
            expect(await heard(() => vlc.emit('exit'))).toEqual([]);
        });

        it('is said to nobody once Aurora’s window is gone', async () => {
            const vlc = await opens('vlc');
            await reads({ time: 1980 });
            sender.isDestroyed.mockReturnValue(true);
            expect(await heard(() => vlc.emit('exit'))).toEqual([]);
        });

        it('is not asked of a player that cannot say it', async () => {
            await opens('mpv');
            expect(mockSpawn.mock.calls[0][1]).toEqual(['--', url]);
            expect(await reads({ time: 1980 })).toEqual([]);
            expect(asks).not.toHaveBeenCalled();
        });
    });
});
