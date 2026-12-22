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
const mockGuard = {
    resetAllGuardedHosts: jest.fn(),
    resetGuardedHost: jest.fn((url: string) => url.startsWith('http')),
};
jest.mock('../util/host-connectivity-guard', () => mockGuard);

import { CONNECTIVITY_GUARD_RESET } from '@iptvnator/shared/interfaces';
import { registerConnectivityGuardHandlers } from './connectivity-guard.events';

/**
 * What the page may ask the connectivity guard: forget one host (its URL), or
 * every host once the PC's network came back (3R-PC-BANDEAU-HORS-LIGNE-F5).
 */
describe('connectivity-guard.events', () => {
    const ask = (payload: unknown) => {
        registerConnectivityGuardHandlers();
        const handler = mockHandlers.get(CONNECTIVITY_GUARD_RESET);
        if (!handler) throw new Error('no handler registered');
        return handler({}, payload);
    };

    beforeEach(() => {
        mockHandlers.clear();
        mockGuard.resetAllGuardedHosts.mockClear();
        mockGuard.resetGuardedHost.mockClear();
    });

    it('forgets every host when the network came back', async () => {
        await expect(ask({ all: true })).resolves.toEqual({ success: true });
        expect(mockGuard.resetAllGuardedHosts).toHaveBeenCalledTimes(1);
        expect(mockGuard.resetGuardedHost).not.toHaveBeenCalled();
    });

    it('forgets one host for its url', async () => {
        await expect(ask({ url: 'http://portal.example/c/' })).resolves.toEqual(
            { success: true }
        );
        expect(mockGuard.resetGuardedHost).toHaveBeenCalledWith(
            'http://portal.example/c/'
        );
        expect(mockGuard.resetAllGuardedHosts).not.toHaveBeenCalled();
    });

    it('says when the guard could not read the url', async () => {
        await expect(ask({ url: 'not a url' })).resolves.toEqual({
            success: false,
        });
    });

    it('forgets nothing without a url, nor for an all that is not true', async () => {
        await expect(ask(undefined)).resolves.toEqual({ success: false });
        await expect(ask({})).resolves.toEqual({ success: false });
        await expect(ask({ all: 'true' })).resolves.toEqual({
            success: false,
        });
        await expect(ask({ all: 1 })).resolves.toEqual({ success: false });
        expect(mockGuard.resetAllGuardedHosts).not.toHaveBeenCalled();
        expect(mockGuard.resetGuardedHost).not.toHaveBeenCalled();
    });
});
