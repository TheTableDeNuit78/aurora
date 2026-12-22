import {
    DestroyableInjector,
    Injector,
    runInInjectionContext,
} from '@angular/core';
import { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { PlaybackPositionRuntimeBridgeService } from './playback-position-runtime-bridge.service';
import { PlaybackPositionService } from './playback-position.service';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';

describe('PlaybackPositionService', () => {
    let service: PlaybackPositionService;
    let injector: DestroyableInjector;
    let storageSupported: boolean;
    let bridge: jest.Mocked<
        Pick<
            PlaybackPositionRuntimeBridgeService,
            | 'supportsStorage'
            | 'savePlaybackPosition'
            | 'savePlaybackPositionOrThrow'
            | 'getPlaybackPosition'
            | 'getSeriesPlaybackPositions'
            | 'getRecentPlaybackPositions'
            | 'getAllPlaybackPositions'
            | 'getAllPlaybackPositionsOrThrow'
            | 'replaceAllPlaybackPositions'
            | 'assertSupportsAtomicReplacement'
            | 'clearAllPlaybackPositions'
            | 'clearPlaybackPosition'
            | 'savePlaybackPositionsBatch'
            | 'clearPlaybackPositionsBatch'
        >
    >;

    beforeEach(() => {
        storageSupported = true;
        bridge = {
            get supportsStorage() {
                return storageSupported;
            },
            savePlaybackPosition: jest.fn().mockResolvedValue(undefined),
            savePlaybackPositionOrThrow: jest.fn().mockResolvedValue(undefined),
            getPlaybackPosition: jest.fn().mockResolvedValue(null),
            getSeriesPlaybackPositions: jest.fn().mockResolvedValue([]),
            getRecentPlaybackPositions: jest.fn().mockResolvedValue([]),
            getAllPlaybackPositions: jest.fn().mockResolvedValue([]),
            getAllPlaybackPositionsOrThrow: jest.fn().mockResolvedValue([]),
            replaceAllPlaybackPositions: jest.fn().mockResolvedValue(undefined),
            assertSupportsAtomicReplacement: jest.fn(),
            clearAllPlaybackPositions: jest.fn().mockResolvedValue(undefined),
            clearPlaybackPosition: jest.fn().mockResolvedValue(undefined),
            savePlaybackPositionsBatch: jest.fn().mockResolvedValue(undefined),
            clearPlaybackPositionsBatch: jest.fn().mockResolvedValue(undefined),
        };

        injector = Injector.create({
            providers: [
                PlaybackPositionService,
                {
                    provide: PlaybackPositionRuntimeBridgeService,
                    useValue: bridge,
                },
            ],
        });

        service = runInInjectionContext(injector, () =>
            injector.get(PlaybackPositionService)
        );
    });

    afterEach(() => {
        injector.destroy();
        jest.restoreAllMocks();
    });

    it('preflights atomic restore support without altering any positions', () => {
        bridge.assertSupportsAtomicReplacement.mockImplementation(() => {
            throw new Error(
                'Playback position replacement method is unavailable'
            );
        });
        expect(() => service.assertSupportsAtomicReplacement()).toThrow(
            'unavailable'
        );
        expect(bridge.replaceAllPlaybackPositions).not.toHaveBeenCalled();
        expect(bridge.clearAllPlaybackPositions).not.toHaveBeenCalled();
        expect(bridge.savePlaybackPosition).not.toHaveBeenCalled();
    });

    it('propagates strict backup read and replacement failures', async () => {
        const error = new Error('SQLITE_BUSY');
        bridge.getAllPlaybackPositionsOrThrow.mockRejectedValue(error);
        bridge.replaceAllPlaybackPositions.mockRejectedValue(error);
        await expect(
            service.getAllPlaybackPositionsOrThrow('playlist-1')
        ).rejects.toBe(error);
        await expect(
            service.replaceAllPlaybackPositions('playlist-1', [])
        ).rejects.toBe(error);
        expect(bridge.getAllPlaybackPositions).not.toHaveBeenCalled();
        expect(bridge.clearAllPlaybackPositions).not.toHaveBeenCalled();
        expect(bridge.replaceAllPlaybackPositions).toHaveBeenCalledWith(
            'playlist-1',
            []
        );
    });

    it('delegates playback-position storage through the runtime bridge', async () => {
        const position = createPosition();

        bridge.getPlaybackPosition.mockResolvedValue(position);
        bridge.getSeriesPlaybackPositions.mockResolvedValue([position]);
        bridge.getRecentPlaybackPositions.mockResolvedValue([position]);
        bridge.getAllPlaybackPositions.mockResolvedValue([position]);

        await service.savePlaybackPosition('playlist-1', position);
        await expect(
            service.getPlaybackPosition('playlist-1', 100, 'vod')
        ).resolves.toEqual(position);
        await expect(
            service.getSeriesPlaybackPositions('playlist-1', 200)
        ).resolves.toEqual([position]);
        await expect(
            service.getRecentPlaybackPositions('playlist-1', 5)
        ).resolves.toEqual([position]);
        await expect(
            service.getAllPlaybackPositions('playlist-1')
        ).resolves.toEqual([position]);
        await service.clearAllPlaybackPositions('playlist-1');
        await service.clearPlaybackPosition('playlist-1', 100, 'vod');

        // The acknowledged call: the lenient one cannot tell a failed save.
        expect(bridge.savePlaybackPositionOrThrow).toHaveBeenCalledWith(
            'playlist-1',
            position
        );
        expect(bridge.getPlaybackPosition).toHaveBeenCalledWith(
            'playlist-1',
            100,
            'vod'
        );
        expect(bridge.getSeriesPlaybackPositions).toHaveBeenCalledWith(
            'playlist-1',
            200
        );
        expect(bridge.getRecentPlaybackPositions).toHaveBeenCalledWith(
            'playlist-1',
            5
        );
        expect(bridge.getAllPlaybackPositions).toHaveBeenCalledWith(
            'playlist-1'
        );
        expect(bridge.clearAllPlaybackPositions).toHaveBeenCalledWith(
            'playlist-1'
        );
        expect(bridge.clearPlaybackPosition).toHaveBeenCalledWith(
            'playlist-1',
            100,
            'vod'
        );
    });

    it('preserves fallback values when the runtime bridge rejects', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        bridge.savePlaybackPositionOrThrow.mockRejectedValue(
            new Error('save failed')
        );
        bridge.getPlaybackPosition.mockRejectedValue(new Error('get failed'));
        bridge.getSeriesPlaybackPositions.mockRejectedValue(
            new Error('series failed')
        );
        bridge.getRecentPlaybackPositions.mockRejectedValue(
            new Error('recent failed')
        );
        bridge.getAllPlaybackPositions.mockRejectedValue(
            new Error('all failed')
        );
        bridge.clearAllPlaybackPositions.mockRejectedValue(
            new Error('clear all failed')
        );
        bridge.clearPlaybackPosition.mockRejectedValue(
            new Error('clear one failed')
        );

        await expect(
            service.savePlaybackPosition('playlist-1', createPosition())
        ).resolves.toBeUndefined();
        await expect(
            service.getPlaybackPosition('playlist-1', 100, 'vod')
        ).resolves.toBeNull();
        await expect(
            service.getSeriesPlaybackPositions('playlist-1', 200)
        ).resolves.toEqual([]);
        await expect(
            service.getRecentPlaybackPositions('playlist-1', 5)
        ).resolves.toEqual([]);
        await expect(
            service.getAllPlaybackPositions('playlist-1')
        ).resolves.toEqual([]);
        await expect(
            service.clearAllPlaybackPositions('playlist-1')
        ).resolves.toBeUndefined();
        await expect(
            service.clearPlaybackPosition('playlist-1', 100, 'vod')
        ).resolves.toBeUndefined();
    });

    it('delegates batch playback-position writes through the runtime bridge', async () => {
        const items = [
            createPosition(),
            createPosition({
                contentXtreamId: 101,
                contentType: 'episode',
                seriesXtreamId: 200,
            }),
        ];
        const clearItems: {
            contentXtreamId: number;
            contentType: 'vod' | 'episode';
        }[] = [
            { contentXtreamId: 100, contentType: 'vod' },
            { contentXtreamId: 101, contentType: 'episode' },
        ];

        await service.savePlaybackPositionsBatch('playlist-1', items);
        await service.clearPlaybackPositionsBatch('playlist-1', clearItems);

        expect(bridge.savePlaybackPositionsBatch).toHaveBeenCalledWith(
            'playlist-1',
            items
        );
        expect(bridge.clearPlaybackPositionsBatch).toHaveBeenCalledWith(
            'playlist-1',
            clearItems
        );
    });

    it('propagates batch failures to the caller instead of swallowing them', async () => {
        const saveError = new Error('batch save failed');
        const clearError = new Error('batch clear failed');
        bridge.savePlaybackPositionsBatch.mockRejectedValue(saveError);
        bridge.clearPlaybackPositionsBatch.mockRejectedValue(clearError);

        await expect(
            service.savePlaybackPositionsBatch('playlist-1', [createPosition()])
        ).rejects.toBe(saveError);
        await expect(
            service.clearPlaybackPositionsBatch('playlist-1', [
                { contentXtreamId: 100, contentType: 'vod' },
            ])
        ).rejects.toBe(clearError);
    });

    it('does not reach the bridge without position storage', async () => {
        storageSupported = false;
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);

        await expect(
            service.trySavePlaybackPosition('playlist-1', createPosition())
        ).resolves.toBe(false);
        expect(bridge.savePlaybackPositionOrThrow).not.toHaveBeenCalled();
        expect(bridge.savePlaybackPosition).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
    });

    // Hugo, 30 nov. 2026 : « il ne faudrait vraiment pas créer d'erreur et
    // rien oublier ». A failed write used to vanish: a rejected IPC was only
    // printed, and `{ success: false }` passed for a save. Run against the
    // real bridge, so the acknowledgement it reads is the one tested.
    describe('a save that fails, through the real bridge', () => {
        let realInjector: DestroyableInjector;
        let saving: PlaybackPositionService;
        let capabilities: {
            supportsPlaybackPositionStorage: boolean;
            supportsPlaybackPositionUpdates: boolean;
        };
        let dbSavePlaybackPosition: jest.Mock;
        let warn: jest.SpyInstance;
        const originalElectron = window.electron;

        beforeEach(() => {
            capabilities = {
                supportsPlaybackPositionStorage: true,
                supportsPlaybackPositionUpdates: false,
            };
            dbSavePlaybackPosition = jest
                .fn()
                .mockResolvedValue({ success: true });
            window.electron = {
                ...window.electron,
                dbSavePlaybackPosition,
            } as unknown as typeof window.electron;
            warn = jest
                .spyOn(console, 'warn')
                .mockImplementation(() => undefined);

            realInjector = Injector.create({
                providers: [
                    PlaybackPositionService,
                    PlaybackPositionRuntimeBridgeService,
                    {
                        provide: RuntimeCapabilitiesService,
                        useValue: capabilities,
                    },
                ],
            });
            saving = runInInjectionContext(realInjector, () =>
                realInjector.get(PlaybackPositionService)
            );
        });

        afterEach(() => {
            window.electron = originalElectron;
            realInjector.destroy();
        });

        it('writes once and logs nothing when storage acknowledges at once', async () => {
            await expect(
                saving.trySavePlaybackPosition('playlist-1', createPosition())
            ).resolves.toBe(true);
            expect(dbSavePlaybackPosition).toHaveBeenCalledTimes(1);
            expect(warn).not.toHaveBeenCalled();
        });

        it('retries a rejected IPC once and reports the position written', async () => {
            dbSavePlaybackPosition
                .mockRejectedValueOnce(new Error('SQLITE_BUSY'))
                .mockResolvedValueOnce({ success: true });

            await expect(
                saving.trySavePlaybackPosition('playlist-1', createPosition())
            ).resolves.toBe(true);
            expect(dbSavePlaybackPosition).toHaveBeenCalledTimes(2);
            expect(dbSavePlaybackPosition).toHaveBeenLastCalledWith(
                'playlist-1',
                createPosition()
            );
            expect(warn).not.toHaveBeenCalled();
        });

        it('reports a save storage never acknowledged as not written, logged once, without throwing', async () => {
            dbSavePlaybackPosition.mockResolvedValue({ success: false });

            await expect(
                saving.trySavePlaybackPosition('playlist-1', createPosition())
            ).resolves.toBe(false);
            expect(dbSavePlaybackPosition).toHaveBeenCalledTimes(2);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('vod 100 at 42s, playlist playlist-1'),
                expect.any(Error)
            );
        });

        it('keeps the fire-and-forget save resolving, with the same retry and trace', async () => {
            dbSavePlaybackPosition.mockRejectedValue(
                new Error('database is locked')
            );

            await expect(
                saving.savePlaybackPosition('playlist-1', createPosition())
            ).resolves.toBeUndefined();
            expect(dbSavePlaybackPosition).toHaveBeenCalledTimes(2);
            expect(warn).toHaveBeenCalledTimes(1);
        });

        it('calls nothing and logs nothing without position storage (web, PWA)', async () => {
            capabilities.supportsPlaybackPositionStorage = false;

            await expect(
                saving.trySavePlaybackPosition('playlist-1', createPosition())
            ).resolves.toBe(false);
            await expect(
                saving.savePlaybackPosition('playlist-1', createPosition())
            ).resolves.toBeUndefined();
            expect(dbSavePlaybackPosition).not.toHaveBeenCalled();
            expect(warn).not.toHaveBeenCalled();
        });
    });
});

function createPosition(
    overrides: Partial<PlaybackPositionData> = {}
): PlaybackPositionData {
    return {
        contentXtreamId: 100,
        contentType: 'vod',
        positionSeconds: 42,
        durationSeconds: 5400,
        playlistId: 'playlist-1',
        ...overrides,
    };
}
