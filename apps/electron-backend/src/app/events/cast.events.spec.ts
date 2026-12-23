const mockHandlers = new Map<string, (...args: unknown[]) => unknown>();
jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn(
            (channel: string, handler: (...args: unknown[]) => unknown) => {
                mockHandlers.set(channel, handler);
            }
        ),
    },
}));
const mockApp: { mainWindow: unknown } = { mainWindow: null };
jest.mock('../app', () => ({ __esModule: true, default: mockApp }));
jest.mock('../services/database-worker-client', () => ({
    databaseWorkerClient: {
        request: jest.fn().mockResolvedValue({ success: true }),
    },
}));
jest.mock('../services/hosted-mirror-signal', () => ({
    pcPositionSaved: jest.fn(),
}));
jest.mock('../services/moved-pictures', () => ({ pictureAddress: jest.fn() }));

import type { CastService } from '../services/cast/cast.service';
import {
    CAST_CONTROL,
    CAST_DISCOVER,
    CAST_START,
    CAST_STATE,
    castDeps,
    castValidateUrl,
    registerCastEvents,
} from './cast.events';

/**
 * The TV's IPC (C228 d): what the page may ask, and how the main process
 * reaches the page and the database. Nothing here talks to a TV.
 */
describe('cast.events (C228 d)', () => {
    it('registers the four calls, each handed to the TV service as is', async () => {
        const service = {
            discover: jest
                .fn()
                .mockResolvedValue([{ id: 'tv', name: 'Salon', model: 'X' }]),
            start: jest.fn().mockResolvedValue({ ok: true }),
            control: jest.fn().mockResolvedValue(undefined),
            status: { state: 'playing' },
        };
        registerCastEvents(service as unknown as CastService);
        expect([...mockHandlers.keys()].sort()).toEqual(
            [CAST_CONTROL, CAST_DISCOVER, CAST_START, CAST_STATE].sort()
        );
        await expect(mockHandlers.get(CAST_DISCOVER)?.({})).resolves.toEqual([
            { id: 'tv', name: 'Salon', model: 'X' },
        ]);
        const payload = { deviceId: 'tv', queue: [] };
        await mockHandlers.get(CAST_START)?.({}, payload);
        expect(service.start).toHaveBeenCalledWith(payload);
        await mockHandlers.get(CAST_CONTROL)?.({}, { type: 'pause' });
        expect(service.control).toHaveBeenCalledWith({ type: 'pause' });
        expect(mockHandlers.get(CAST_STATE)?.({})).toEqual({
            state: 'playing',
        });
    });

    it('only an http(s) stream without credentials leaves for the TV; the home network is allowed', async () => {
        await expect(
            castValidateUrl('http://provider.example/movie/u/p/1.mkv')
        ).resolves.toBe('http://provider.example/movie/u/p/1.mkv');
        await expect(
            castValidateUrl('http://192.168.1.10:8080/movie/1.mkv')
        ).resolves.toBe('http://192.168.1.10:8080/movie/1.mkv');
        await expect(
            castValidateUrl('file:///C:/films/1.mkv')
        ).resolves.toBeNull();
        await expect(
            castValidateUrl('http://user:pass@provider.example/1.mkv')
        ).resolves.toBeNull();
        await expect(castValidateUrl('not a url')).resolves.toBeNull();
    });

    it('gives the TV each poster from where its site is now (idea 55)', () => {
        const { pictureAddress } = jest.requireMock(
            '../services/moved-pictures'
        );
        expect(castDeps.pictureAddress).toBe(pictureAddress);
    });

    it('reaches the page only while its window lives', () => {
        mockApp.mainWindow = null;
        expect(castDeps.sendToPage('CAST_STATUS_UPDATE', {})).toBe(false);
        const send = jest.fn();
        mockApp.mainWindow = { isDestroyed: () => true, webContents: { send } };
        expect(castDeps.sendToPage('CAST_STATUS_UPDATE', {})).toBe(false);
        mockApp.mainWindow = {
            isDestroyed: () => false,
            webContents: { send },
        };
        expect(
            castDeps.sendToPage('CAST_STATUS_UPDATE', { state: 'playing' })
        ).toBe(true);
        expect(send).toHaveBeenCalledWith('CAST_STATUS_UPDATE', {
            state: 'playing',
        });
    });

    it('writes the last second through the database worker, as the PC player does, and the phone mirror follows', async () => {
        const { databaseWorkerClient } = jest.requireMock(
            '../services/database-worker-client'
        );
        const { pcPositionSaved } = jest.requireMock(
            '../services/hosted-mirror-signal'
        );
        const data = {
            contentXtreamId: 42,
            contentType: 'vod' as const,
            positionSeconds: 641,
        };
        await castDeps.saveDirect('pl-1', data);
        expect(databaseWorkerClient.request).toHaveBeenCalledWith(
            'DB_SAVE_PLAYBACK_POSITION',
            {
                playlistId: 'pl-1',
                data,
            }
        );
        expect(castDeps.positionSaved).toBe(pcPositionSaved);
    });
});
