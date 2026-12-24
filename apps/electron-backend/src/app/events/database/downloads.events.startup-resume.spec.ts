import { resolve } from 'node:path';
import {
    getHandler,
    mockForgetStartupResume,
    mockGetDatabase,
    mockHasRuntimeDownload,
    mockIsOnline,
    mockRecoverStaleDownloads,
    mockRemoveLeftPartials,
    mockResumeDownloadRequest,
    mockResumeDownloadsCutByRestart,
    setupDownloadsEventsHarness,
} from './downloads.test-helpers';
import type { StartupResumeDeps } from './download-startup-resume';

/** 4-40: the downloads the restart cut off start again on their own. */
describe('downloads events — the startup resume', () => {
    beforeEach(async () => {
        await setupDownloadsEventsHarness();
    });

    async function startupPass(): Promise<void> {
        const { resetStaleDownloads } = await import('./downloads.events');
        await resetStaleDownloads();
    }

    function handedDeps(): StartupResumeDeps {
        expect(mockResumeDownloadsCutByRestart).toHaveBeenCalledTimes(1);
        return mockResumeDownloadsCutByRestart.mock
            .calls[0][1] as StartupResumeDeps;
    }

    it('hands the cut-off downloads to the resume, and the startup does not wait for it', async () => {
        mockRecoverStaleDownloads.mockResolvedValue([4, 2]);
        // Never settles: the network may be missing for long.
        mockResumeDownloadsCutByRestart.mockReturnValue(
            new Promise(() => undefined)
        );
        // Nor for the films' disk, which may be asleep, or gone for long.
        mockRemoveLeftPartials.mockReturnValue(new Promise(() => undefined));

        await startupPass();

        expect(mockRemoveLeftPartials).toHaveBeenCalledTimes(1);
        // Told which ones run already: his click may come before a slow disk.
        expect(mockRecoverStaleDownloads.mock.calls).toEqual([
            [mockHasRuntimeDownload],
        ]);
        expect(mockResumeDownloadsCutByRestart).toHaveBeenCalledWith(
            [4, 2],
            expect.any(Object)
        );
    });

    it('starts each one as « Resume » does, in the folder « Resume » would use', async () => {
        mockRecoverStaleDownloads.mockResolvedValue([4]);
        mockResumeDownloadRequest.mockResolvedValue({ success: true });

        await startupPass();
        const deps = handedDeps();

        await expect(deps.resume(4)).resolves.toEqual({ success: true });
        expect(mockResumeDownloadRequest).toHaveBeenCalledWith(
            4,
            resolve('/downloads'),
            expect.anything()
        );
    });

    it('reads the network from Electron and the order from the queue (4-22)', async () => {
        mockRecoverStaleDownloads.mockResolvedValue([1, 2]);
        const orderBy = jest.fn().mockResolvedValue([{ id: 2 }, { id: 1 }]);
        mockGetDatabase.mockResolvedValue({
            select: jest.fn(() => ({
                from: jest.fn(() => ({
                    where: jest.fn(() => ({ orderBy })),
                })),
            })),
        });

        await startupPass();
        const deps = handedDeps();

        mockIsOnline.mockReturnValue(false);
        expect(deps.isOnline()).toBe(false);
        await expect(deps.readOrder([1, 2])).resolves.toEqual([2, 1]);
        expect(orderBy).toHaveBeenCalledTimes(1);
    });

    it('starts nothing when the restart cut nothing off, or when the recovery failed', async () => {
        mockRecoverStaleDownloads.mockResolvedValue([]);
        await startupPass();
        mockRecoverStaleDownloads.mockResolvedValue(undefined);
        await startupPass();

        expect(mockResumeDownloadsCutByRestart).not.toHaveBeenCalled();
    });

    it.each([
        'DOWNLOADS_PAUSE',
        'DOWNLOADS_RESUME',
        'DOWNLOADS_CANCEL',
        'DOWNLOADS_RETRY',
        'DOWNLOADS_REMOVE',
    ])(
        '%s: a hand wins — the automatic start leaves that download alone',
        async (channel) => {
            await byHand(channel);

            expect(mockForgetStartupResume).toHaveBeenCalledWith(7);
        }
    );

    it('leaves alone the one put first: that move starts it itself', async () => {
        await byHand('DOWNLOADS_MOVE', { position: 'first' });

        expect(mockForgetStartupResume).toHaveBeenCalledWith(7);
    });

    it.each(['before', 'after'])(
        'still starts on its own a download only moved %s another',
        async (position) => {
            await byHand('DOWNLOADS_MOVE', { position, targetId: 8 });

            expect(mockForgetStartupResume).not.toHaveBeenCalled();
        }
    );

    /** One gesture on download 7; only what it tells the resume matters. */
    async function byHand(channel: string, ...rest: unknown[]): Promise<void> {
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        try {
            await Promise.resolve(getHandler(channel)({}, 7, ...rest)).catch(
                () => undefined
            );
        } finally {
            consoleError.mockRestore();
        }
    }
});
