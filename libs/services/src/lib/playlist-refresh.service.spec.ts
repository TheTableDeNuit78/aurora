import {
    createEnvironmentInjector,
    EnvironmentInjector,
    Injector,
    runInInjectionContext,
} from '@angular/core';
import {
    PlaylistRefreshEmptyError,
    type ElectronBridgeApi,
    type Playlist,
    type PlaylistRefreshPayload,
} from '@iptvnator/shared/interfaces';

import { PlaylistRefreshService } from './playlist-refresh.service';
import { SourceHealthEvidenceService } from './source-health-evidence.service';

describe('PlaylistRefreshService', () => {
    const originalElectron = window.electron;
    const payload: PlaylistRefreshPayload = {
        operationId: 'playlist-refresh-cancelled',
        playlistId: 'playlist-1',
        title: 'Large playlist',
        url: 'http://127.0.0.1/large.m3u',
    };

    afterEach(() => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: originalElectron,
            writable: true,
        });
    });

    it('creates a renderer-local AbortError from a cancellation result', async () => {
        const unsubscribe = jest.fn();
        const electron = {
            onPlaylistRefreshEvent: jest.fn(() => unsubscribe),
            refreshPlaylist: jest.fn().mockResolvedValue({
                operationId: payload.operationId,
                type: 'playlist-refresh-cancelled',
            }),
        } as unknown as ElectronBridgeApi;
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: electron,
            writable: true,
        });

        await expect(
            runInInjectionContext(
                createEnvironmentInjector(
                    [],
                    Injector.NULL as unknown as EnvironmentInjector
                ),
                () => new PlaylistRefreshService()
            ).refreshPlaylist(payload)
        ).rejects.toMatchObject({
            message:
                'Playlist refresh "playlist-refresh-cancelled" was cancelled',
            name: 'AbortError',
        });
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it.each([undefined, 'Captured agent'])(
        'retains the request User-Agent even when the worker result omits it (%s)',
        async (userAgent) => {
            Object.defineProperty(window, 'electron', {
                configurable: true,
                writable: true,
                value: {
                    refreshPlaylist: jest.fn().mockResolvedValue({
                        _id: payload.playlistId,
                        playlist: { items: [] },
                    } as unknown as Playlist),
                },
            });
            const result = await runInInjectionContext(
                createEnvironmentInjector(
                    [],
                    Injector.NULL as unknown as EnvironmentInjector
                ),
                () => new PlaylistRefreshService()
            ).refreshPlaylist({ ...payload, userAgent });
            expect(result).toHaveProperty('userAgent', userAgent);
        }
    );

    // Idea 31 (CHOISIES.md:151): a playlist that comes back with no channel
    // — an expired account, a list emptied of its entries — never
    // replaces the full one, and is not reported as available.
    describe('a refresh that comes back empty', () => {
        function setUp(refreshed: unknown) {
            const unsubscribe = jest.fn();
            const next = jest.fn();
            Object.defineProperty(window, 'electron', {
                configurable: true,
                writable: true,
                value: {
                    onPlaylistRefreshEvent: jest.fn(() => unsubscribe),
                    refreshPlaylist: jest.fn().mockResolvedValue(refreshed),
                },
            });
            const service = runInInjectionContext(
                createEnvironmentInjector(
                    [
                        {
                            provide: SourceHealthEvidenceService,
                            useValue: { results: { next } },
                        },
                    ],
                    Injector.NULL as unknown as EnvironmentInjector
                ),
                () => new PlaylistRefreshService()
            );
            return { service, next, unsubscribe };
        }

        it('is refused for a playlist that had channels, and not reported as available', async () => {
            const { service, next, unsubscribe } = setUp({
                _id: payload.playlistId,
                count: 0,
                playlist: { items: [] },
            });

            const refused = service.refreshPlaylist(payload, {
                previousCount: 120,
            });

            await expect(refused).rejects.toBeInstanceOf(
                PlaylistRefreshEmptyError
            );
            await expect(refused).rejects.toMatchObject({
                previousCount: 120,
            });
            expect(next).not.toHaveBeenCalled();
            expect(unsubscribe).toHaveBeenCalledTimes(1);
        });

        it('goes through for a playlist that had none, or when nothing is known of it', async () => {
            const empty = {
                _id: payload.playlistId,
                count: 0,
                playlist: { items: [] },
            };

            const first = setUp(empty);
            await expect(
                first.service.refreshPlaylist(payload, { previousCount: 0 })
            ).resolves.toMatchObject({ count: 0 });
            expect(first.next).toHaveBeenCalledTimes(1);

            const second = setUp(empty);
            await expect(
                second.service.refreshPlaylist(payload)
            ).resolves.toMatchObject({ count: 0 });
        });

        it('goes through when channels came back', async () => {
            const { service, next } = setUp({
                _id: payload.playlistId,
                count: 2,
                playlist: { items: [{}, {}] },
            });

            await expect(
                service.refreshPlaylist(payload, { previousCount: 120 })
            ).resolves.toMatchObject({ count: 2 });
            expect(next).toHaveBeenCalledWith(
                expect.objectContaining({
                    result: expect.objectContaining({ reason: 'available' }),
                })
            );
        });
    });
});
