import { VodSourcePinService } from './vod-source-pin.service';

/**
 * The two listing methods differ in ONE way that matters: what a failed read
 * means. Backup depends on that difference — its `sourcePins` collection is
 * authoritative and restore clears the playlist's pins before applying it, so
 * a failure reported as "no pins" writes a backup that silently wipes them.
 */

const electronWindow = window as unknown as {
    electron?: Record<string, unknown>;
};

function withBridge(dbListVodSourcePins: unknown) {
    electronWindow.electron = {
        // `isAvailable` probes for this one.
        dbGetVodSourcePin: jest.fn(),
        dbListVodSourcePins,
    };
}

describe('VodSourcePinService listing', () => {
    let service: VodSourcePinService;
    let warn: jest.SpyInstance;

    beforeEach(() => {
        service = new VodSourcePinService();
        warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        delete electronWindow.electron;
        warn.mockRestore();
    });

    it('returns the pins the bridge reports', async () => {
        const pin = {
            matchKey: 'tmdb:603',
            playlistId: 'p1',
            contentId: 501,
            portalType: 'xtream' as const,
        };
        withBridge(jest.fn().mockResolvedValue([pin]));

        await expect(service.listForPlaylistOrThrow('p1')).resolves.toEqual([
            pin,
        ]);
    });

    it('throws a failed read, never "no pins"', async () => {
        withBridge(
            jest.fn().mockRejectedValue(new Error('database is locked'))
        );

        // The whole point of this method: backup must be able to tell a
        // failed read from an empty one, or it exports a wipe.
        await expect(service.listForPlaylistOrThrow('p1')).rejects.toThrow(
            'database is locked'
        );
    });

    it('reports no pins, without throwing, outside Electron', async () => {
        delete electronWindow.electron;

        // Not a failure — there is no pin store in the PWA at all, so an empty
        // list is the true answer and a backup built there is complete.
        await expect(service.listForPlaylistOrThrow('p1')).resolves.toEqual([]);
        expect(service.isAvailable).toBe(false);
    });

    // The mobile app, 4.34: without a PC, his choices live in the app.
    describe('in the phone app', () => {
        const page = globalThis as { AuroraPhone?: object };
        const pin = (contentId: number, playlistId = 'p1') => ({
            matchKey: 'tmdb:603',
            playlistId,
            contentId,
            portalType: 'xtream' as const,
        });

        beforeEach(() => {
            page.AuroraPhone = { tell: () => undefined };
            localStorage.clear();
        });
        afterEach(() => {
            delete page.AuroraPhone;
            localStorage.clear();
        });

        it('keeps the copy he pins from one opening to the next, one a film, under each of its names', async () => {
            expect(service.isAvailable).toBe(true);
            await expect(service.get(['tmdb:603'])).resolves.toBeNull();
            await service.set({ ...pin(1), matchKey: 'title:matrix' });
            // TMDB named the film since, and he pins another account's.
            const kept = service.set(
                pin(501, 'p2'),
                ['title:matrix'],
                ['title:matrix:1999']
            );
            await expect(kept).resolves.toBe(true);

            const next = new VodSourcePinService();
            for (const matchKey of ['tmdb:603', 'title:matrix:1999'])
                await expect(next.get([matchKey])).resolves.toMatchObject({
                    ...pin(501, 'p2'),
                    matchKey,
                });
            await expect(next.get(['title:matrix'])).resolves.toBeNull();
            await expect(next.listForPlaylistOrThrow('p1')).resolves.toEqual(
                []
            );

            await next.clear(['tmdb:603', 'title:matrix:1999']);
            await expect(
                service.get(['tmdb:603', 'title:matrix:1999'])
            ).resolves.toBeNull();
        });

        it('takes what a backup says of an account in place of what was kept', async () => {
            await service.set({ ...pin(1), matchKey: 'title:gone' });
            await service.set({ ...pin(2, 'p2'), matchKey: 'title:other' });
            await service.replaceForPlaylist('p1', [pin(7)]);
            await expect(service.listForPlaylistOrThrow('p1')).resolves.toEqual(
                [pin(7)]
            );
            await expect(service.get(['title:other'])).resolves.toMatchObject({
                contentId: 2,
            });
        });

        it('says it is not kept when the phone has no room', async () => {
            const full = jest
                .spyOn(Storage.prototype, 'setItem')
                .mockImplementation(() => {
                    throw new Error('quota');
                });
            await expect(service.set(pin(1))).resolves.toBe(false);
            full.mockRestore();
        });
    });
});
