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

    const call = (channel: string, request?: unknown) => {
        const handler = mockHandlers.get(channel);
        if (!handler) throw new Error('no handler registered');
        return handler({}, request);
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
});
