jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(),
    },
}));

jest.mock('../services/playback-keep-awake.service', () => ({
    setPlaybackKeepAwake: jest.fn(),
}));

jest.mock('@iptvnator/shared/database', () => ({
    keepPlaybackCut: jest.fn(),
}));

import { ipcMain } from 'electron';
import { keepPlaybackCut } from '@iptvnator/shared/database';
import {
    PLAYBACK_NOTE_CUT,
    PLAYBACK_SET_KEEP_AWAKE,
} from '@iptvnator/shared/interfaces';
import { setPlaybackKeepAwake } from '../services/playback-keep-awake.service';
import PlayerEvents from './player.events';

const handleMock = ipcMain.handle as unknown as jest.Mock;

/** What player.events registered when it loaded (kept: a clear can't hide it). */
const loaded = handleMock.mock.calls.map(
    ([channel, handler]) =>
        [channel as string, handler as (...args: unknown[]) => unknown] as const
);
const registered = loaded.map(([channel]) => channel);

function handlerFor(channel: string): (...args: unknown[]) => unknown {
    const match = loaded.find(([name]) => name === channel);
    if (!match) throw new Error(`Missing ipcMain handler for ${channel}`);
    return match[1];
}

describe('player.events', () => {
    beforeEach(() => {
        (setPlaybackKeepAwake as jest.Mock).mockClear();
    });

    it('registers the keep-awake and the cut commands alone: no MPV or VLC command is left (3R-LECTEURS-P18F-2-3)', () => {
        expect(registered).toEqual([
            PLAYBACK_SET_KEEP_AWAKE,
            PLAYBACK_NOTE_CUT,
        ]);
        for (const gone of [
            'GET_EXTERNAL_PLAYER_AVAILABILITY',
            'OPEN_MPV_PLAYER',
            'SET_MPV_PLAYER_PATH',
            'SET_MPV_REUSE_INSTANCE',
            'OPEN_VLC_PLAYER',
            'SET_VLC_PLAYER_PATH',
            'SET_VLC_REUSE_INSTANCE',
            'CLOSE_EXTERNAL_PLAYER_SESSION',
        ]) {
            expect(registered).not.toContain(gone);
        }
        expect(PlayerEvents.bootstrapPlayerEvents()).toBe(ipcMain);
    });

    it('keeps the display awake for the page that asks, and only on a real true', () => {
        const sender = { id: 7 };
        const keepAwake = handlerFor(PLAYBACK_SET_KEEP_AWAKE);

        keepAwake({ sender }, true);
        keepAwake({ sender }, false);
        keepAwake({ sender }, 'true');
        keepAwake({ sender }, 1);

        expect((setPlaybackKeepAwake as jest.Mock).mock.calls).toEqual([
            [sender, true],
            [sender, false],
            [sender, false],
            [sender, false],
        ]);
    });

    it('hands a cut film over to be kept (C647 B)', () => {
        const cut = { positionSeconds: 2918, end: 'full' };
        handlerFor(PLAYBACK_NOTE_CUT)({}, cut);
        expect(keepPlaybackCut).toHaveBeenCalledWith(cut);
    });
});
