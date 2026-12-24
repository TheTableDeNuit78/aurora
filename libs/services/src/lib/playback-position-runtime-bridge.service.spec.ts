import {
    DestroyableInjector,
    Injector,
    runInInjectionContext,
} from '@angular/core';
import { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';
import { PlaybackPositionRuntimeBridgeService } from './playback-position-runtime-bridge.service';

const batchSaveItems: PlaybackPositionData[] = [
    createPosition(),
    createPosition({
        contentXtreamId: 101,
        contentType: 'episode',
        seriesXtreamId: 200,
    }),
];

const batchClearItems: {
    contentXtreamId: number;
    contentType: 'vod' | 'episode';
}[] = [
    { contentXtreamId: 100, contentType: 'vod' },
    { contentXtreamId: 101, contentType: 'episode' },
];

describe('PlaybackPositionRuntimeBridgeService', () => {
    let service: PlaybackPositionRuntimeBridgeService;
    let injector: DestroyableInjector;
    let runtimeCapabilities: {
        supportsPlaybackPositionStorage: boolean;
        supportsPlaybackPositionUpdates: boolean;
    };
    const originalElectron = window.electron;

    beforeEach(() => {
        runtimeCapabilities = {
            supportsPlaybackPositionStorage: false,
            supportsPlaybackPositionUpdates: false,
        };

        injector = Injector.create({
            providers: [
                PlaybackPositionRuntimeBridgeService,
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: runtimeCapabilities,
                },
            ],
        });

        service = runInInjectionContext(injector, () =>
            injector.get(PlaybackPositionRuntimeBridgeService)
        );
    });

    afterEach(() => {
        window.electron = originalElectron;
        injector.destroy();
        jest.restoreAllMocks();
    });

    describe('strict backup storage', () => {
        it('checks atomic replacement support without reading or writing storage', () => {
            expect(() => service.assertSupportsAtomicReplacement()).toThrow(
                'unavailable'
            );
            runtimeCapabilities.supportsPlaybackPositionStorage = true;
            window.electron = {} as typeof window.electron;
            expect(() => service.assertSupportsAtomicReplacement()).toThrow(
                'unavailable'
            );
            const replace = jest.fn();
            const read = jest.fn();
            window.electron = {
                dbReplaceAllPlaybackPositions: replace,
                dbGetAllPlaybackPositions: read,
            } as unknown as typeof window.electron;
            expect(() =>
                service.assertSupportsAtomicReplacement()
            ).not.toThrow();
            expect(replace).not.toHaveBeenCalled();
            expect(read).not.toHaveBeenCalled();
        });

        it('rejects reads and replacements when storage is unavailable', async () => {
            await expect(
                service.getAllPlaybackPositionsOrThrow('playlist-1')
            ).rejects.toThrow('unavailable');
            await expect(
                service.replaceAllPlaybackPositions('playlist-1', [])
            ).rejects.toThrow('unavailable');
        });

        it('rejects a missing bridge method instead of exporting or restoring empty data', async () => {
            runtimeCapabilities.supportsPlaybackPositionStorage = true;
            window.electron = {} as typeof window.electron;
            await expect(
                service.getAllPlaybackPositionsOrThrow('playlist-1')
            ).rejects.toThrow('unavailable');
            await expect(
                service.replaceAllPlaybackPositions('playlist-1', [])
            ).rejects.toThrow('unavailable');
        });

        it('propagates read failures and rejects malformed read responses', async () => {
            runtimeCapabilities.supportsPlaybackPositionStorage = true;
            const read = jest.fn().mockRejectedValue(new Error('SQLITE_BUSY'));
            window.electron = {
                dbGetAllPlaybackPositions: read,
            } as unknown as typeof window.electron;
            await expect(
                service.getAllPlaybackPositionsOrThrow('playlist-1')
            ).rejects.toThrow('SQLITE_BUSY');
            read.mockResolvedValue(undefined);
            await expect(
                service.getAllPlaybackPositionsOrThrow('playlist-1')
            ).rejects.toThrow('did not succeed');
            read.mockResolvedValue([]);
            await expect(
                service.getAllPlaybackPositionsOrThrow('playlist-1')
            ).resolves.toEqual([]);
        });

        it('requires an acknowledged atomic replacement, including authoritative empty lists', async () => {
            runtimeCapabilities.supportsPlaybackPositionStorage = true;
            const replace = jest.fn().mockResolvedValue({ success: false });
            window.electron = {
                dbReplaceAllPlaybackPositions: replace,
            } as unknown as typeof window.electron;
            await expect(
                service.replaceAllPlaybackPositions(
                    'playlist-1',
                    batchSaveItems
                )
            ).rejects.toThrow('did not succeed');
            replace.mockRejectedValue(new Error('SQLITE_BUSY'));
            await expect(
                service.replaceAllPlaybackPositions(
                    'playlist-1',
                    batchSaveItems
                )
            ).rejects.toThrow('SQLITE_BUSY');
            replace.mockResolvedValue({ success: true });
            await expect(
                service.replaceAllPlaybackPositions('playlist-1', [])
            ).resolves.toBeUndefined();
            expect(replace).toHaveBeenLastCalledWith('playlist-1', []);
        });
    });

    it('does not call Electron playback-position methods when storage support is unavailable', async () => {
        const dbSavePlaybackPosition = jest.fn().mockResolvedValue({
            success: true,
        });
        const dbGetPlaybackPosition = jest.fn().mockResolvedValue(null);
        const dbGetSeriesPlaybackPositions = jest.fn().mockResolvedValue([]);
        const dbGetRecentPlaybackPositions = jest.fn().mockResolvedValue([]);
        const dbGetAllPlaybackPositions = jest.fn().mockResolvedValue([]);
        const dbClearPlaybackPosition = jest.fn().mockResolvedValue({
            success: true,
        });
        window.electron = {
            ...window.electron,
            dbSavePlaybackPosition,
            dbGetPlaybackPosition,
            dbGetSeriesPlaybackPositions,
            dbGetRecentPlaybackPositions,
            dbGetAllPlaybackPositions,
            dbClearPlaybackPosition,
        } as unknown as typeof window.electron;

        const position = createPosition();

        await expect(
            service.savePlaybackPosition('playlist-1', position)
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
            service.clearPlaybackPosition('playlist-1', 100, 'vod')
        ).resolves.toBeUndefined();

        expect(dbSavePlaybackPosition).not.toHaveBeenCalled();
        expect(dbGetPlaybackPosition).not.toHaveBeenCalled();
        expect(dbGetSeriesPlaybackPositions).not.toHaveBeenCalled();
        expect(dbGetRecentPlaybackPositions).not.toHaveBeenCalled();
        expect(dbGetAllPlaybackPositions).not.toHaveBeenCalled();
        expect(dbClearPlaybackPosition).not.toHaveBeenCalled();
    });

    it('delegates storage calls through the typed Electron bridge when supported', async () => {
        const position = createPosition();
        const episodePosition = createPosition({
            contentXtreamId: 101,
            contentType: 'episode',
            seriesXtreamId: 200,
        });
        const dbSavePlaybackPosition = jest.fn().mockResolvedValue({
            success: true,
        });
        const dbGetPlaybackPosition = jest.fn().mockResolvedValue(position);
        const dbGetSeriesPlaybackPositions = jest
            .fn()
            .mockResolvedValue([episodePosition]);
        const dbGetRecentPlaybackPositions = jest
            .fn()
            .mockResolvedValue([position]);
        const dbGetAllPlaybackPositions = jest
            .fn()
            .mockResolvedValue([position, episodePosition]);
        const dbClearPlaybackPosition = jest.fn().mockResolvedValue({
            success: true,
        });
        window.electron = {
            ...window.electron,
            dbSavePlaybackPosition,
            dbGetPlaybackPosition,
            dbGetSeriesPlaybackPositions,
            dbGetRecentPlaybackPositions,
            dbGetAllPlaybackPositions,
            dbClearPlaybackPosition,
        } as unknown as typeof window.electron;
        runtimeCapabilities.supportsPlaybackPositionStorage = true;

        await service.savePlaybackPosition('playlist-1', position);
        await expect(
            service.getPlaybackPosition('playlist-1', 100, 'vod')
        ).resolves.toEqual(position);
        await expect(
            service.getSeriesPlaybackPositions('playlist-1', 200)
        ).resolves.toEqual([episodePosition]);
        await expect(
            service.getRecentPlaybackPositions('playlist-1', 5)
        ).resolves.toEqual([position]);
        await expect(
            service.getAllPlaybackPositions('playlist-1')
        ).resolves.toEqual([position, episodePosition]);
        await service.clearPlaybackPosition('playlist-1', 100, 'vod');

        expect(dbSavePlaybackPosition).toHaveBeenCalledWith(
            'playlist-1',
            position
        );
        expect(dbGetPlaybackPosition).toHaveBeenCalledWith(
            'playlist-1',
            100,
            'vod'
        );
        expect(dbGetSeriesPlaybackPositions).toHaveBeenCalledWith(
            'playlist-1',
            200
        );
        expect(dbGetRecentPlaybackPositions).toHaveBeenCalledWith(
            'playlist-1',
            5
        );
        expect(dbGetAllPlaybackPositions).toHaveBeenCalledWith('playlist-1');
        expect(dbClearPlaybackPosition).toHaveBeenCalledWith(
            'playlist-1',
            100,
            'vod'
        );
    });

    describe('positions known without asking the storage', () => {
        const film = createPosition();
        const episode = createPosition({
            contentXtreamId: 101,
            contentType: 'episode',
            seriesXtreamId: 200,
        });
        const read = jest.fn();
        const write = jest.fn();

        beforeEach(() => {
            read.mockReset().mockResolvedValue([film, episode]);
            write.mockReset().mockResolvedValue({ success: true });
            runtimeCapabilities.supportsPlaybackPositionStorage = true;
            window.electron = {
                dbGetAllPlaybackPositions: read,
                dbSavePlaybackPosition: write,
                dbSavePlaybackPositionsBatch: write,
                dbClearPlaybackPosition: write,
                dbClearPlaybackPositionsBatch: write,
                dbReplaceAllPlaybackPositions: write,
            } as unknown as typeof window.electron;
        });

        const known = (playlistId = 'playlist-1') =>
            service
                .knownPlaybackPositions(playlistId)
                ?.map((row) => [row.contentXtreamId, row.positionSeconds]);

        it('are the last whole read, each account apart', async () => {
            expect(known()).toBeUndefined();

            await service.getAllPlaybackPositions('playlist-1');
            expect(service.knownPlaybackPositions('playlist-1')).toEqual([
                film,
                episode,
            ]);
            expect(known('playlist-2')).toBeUndefined();

            read.mockResolvedValue([episode]);
            await service.getAllPlaybackPositionsOrThrow('playlist-1');
            expect(known()).toEqual([[101, 42]]);

            // A failed read leaves them as they are.
            read.mockRejectedValue(new Error('database is locked'));
            await expect(
                service.getAllPlaybackPositions('playlist-1')
            ).rejects.toThrow('locked');
            expect(known()).toEqual([[101, 42]]);
        });

        it.each([
            [
                'a save',
                (row: PlaybackPositionData) =>
                    service.savePlaybackPosition('playlist-1', row),
            ],
            [
                'a strict save',
                (row: PlaybackPositionData) =>
                    service.savePlaybackPositionOrThrow('playlist-1', row),
            ],
            [
                'a batch',
                (row: PlaybackPositionData) =>
                    service.savePlaybackPositionsBatch('playlist-1', [row]),
            ],
        ])('carry %s once confirmed, as the storage does', async (_, save) => {
            await service.getAllPlaybackPositions('playlist-1');
            const later = createPosition({
                positionSeconds: 900,
                durationSeconds: undefined,
            });

            write.mockResolvedValue({ success: false });
            await save(later).catch(() => undefined);
            expect(known()).toEqual([
                [100, 42],
                [101, 42],
            ]);

            write.mockResolvedValue({ success: true });
            await save(later);
            expect(known()).toEqual([
                [100, 900],
                [101, 42],
            ]);
            // Its duration, left out by the write, stays; it is the newest.
            const row = service.knownPlaybackPositions('playlist-1')?.[0];
            expect(row?.durationSeconds).toBe(5400);
            expect(Date.parse(row?.updatedAt ?? '')).not.toBeNaN();
        });

        it.each([
            [
                'a clear',
                () => service.clearPlaybackPosition('playlist-1', 100, 'vod'),
            ],
            [
                'a strict clear',
                () =>
                    service.clearPlaybackPositionOrThrow(
                        'playlist-1',
                        100,
                        'vod'
                    ),
            ],
            [
                'a batch clear',
                () =>
                    service.clearPlaybackPositionsBatch('playlist-1', [
                        { contentXtreamId: 100, contentType: 'vod' },
                    ]),
            ],
        ])('lose a row to %s', async (_, clear) => {
            await service.getAllPlaybackPositions('playlist-1');
            await clear();
            expect(known()).toEqual([[101, 42]]);
        });

        it('are unknown again once everything was replaced', async () => {
            await service.getAllPlaybackPositions('playlist-1');
            await service.replaceAllPlaybackPositions('playlist-1', [film]);
            expect(known()).toBeUndefined();
        });

        it('keep a write that a read answered without', async () => {
            await service.getAllPlaybackPositions('playlist-1');
            let answer: (rows: PlaybackPositionData[]) => void = () =>
                undefined;
            read.mockReturnValue(
                new Promise((resolve) => {
                    answer = resolve;
                })
            );

            const crossed = service.getAllPlaybackPositions('playlist-1');
            await service.savePlaybackPosition(
                'playlist-1',
                createPosition({ positionSeconds: 900 })
            );
            answer([film, episode]);

            // Its caller gets it as it came; it is not what is known.
            await expect(crossed).resolves.toEqual([film, episode]);
            expect(known()).toEqual([
                [100, 900],
                [101, 42],
            ]);
        });
    });

    it('subscribes to playback-position updates only when update events are supported', () => {
        const unsubscribe = jest.fn();
        const onPlaybackPositionUpdate = jest.fn(() => unsubscribe);
        window.electron = {
            ...window.electron,
            onPlaybackPositionUpdate,
        } as unknown as typeof window.electron;

        const callback = jest.fn();

        expect(service.onPlaybackPositionUpdate(callback)).toBeUndefined();
        expect(onPlaybackPositionUpdate).not.toHaveBeenCalled();

        runtimeCapabilities.supportsPlaybackPositionUpdates = true;

        expect(service.onPlaybackPositionUpdate(callback)).toBe(unsubscribe);
        expect(onPlaybackPositionUpdate).toHaveBeenCalledWith(callback);
    });

    describe.each([
        {
            name: 'save',
            installBridge: (implementation: jest.Mock) => {
                window.electron = {
                    ...window.electron,
                    dbSavePlaybackPosition: implementation,
                } as unknown as typeof window.electron;
            },
            invokeLenient: (target: PlaybackPositionRuntimeBridgeService) =>
                target.savePlaybackPosition('playlist-1', createPosition()),
            invokeStrict: (target: PlaybackPositionRuntimeBridgeService) =>
                target.savePlaybackPositionOrThrow(
                    'playlist-1',
                    createPosition()
                ),
        },
        {
            name: 'clear',
            installBridge: (implementation: jest.Mock) => {
                window.electron = {
                    ...window.electron,
                    dbClearPlaybackPosition: implementation,
                } as unknown as typeof window.electron;
            },
            invokeLenient: (target: PlaybackPositionRuntimeBridgeService) =>
                target.clearPlaybackPosition('playlist-1', 100, 'vod'),
            invokeStrict: (target: PlaybackPositionRuntimeBridgeService) =>
                target.clearPlaybackPositionOrThrow('playlist-1', 100, 'vod'),
        },
    ])('$name persistence', (operation) => {
        it('accepts only an explicit success result', async () => {
            runtimeCapabilities.supportsPlaybackPositionStorage = true;
            operation.installBridge(
                jest.fn().mockResolvedValue({ success: true })
            );

            await expect(
                operation.invokeStrict(service)
            ).resolves.toBeUndefined();
        });

        it('propagates rejected IPC', async () => {
            const error = new Error('database is locked');
            runtimeCapabilities.supportsPlaybackPositionStorage = true;
            operation.installBridge(jest.fn().mockRejectedValue(error));

            await expect(operation.invokeStrict(service)).rejects.toBe(error);
        });

        it.each([{ success: false }, {}, undefined])(
            'rejects a non-success result %#',
            async (result) => {
                runtimeCapabilities.supportsPlaybackPositionStorage = true;
                operation.installBridge(jest.fn().mockResolvedValue(result));

                await expect(operation.invokeStrict(service)).rejects.toThrow(
                    'did not succeed'
                );
            }
        );

        it('rejects when the storage capability is unavailable', async () => {
            const bridgeMethod = jest.fn().mockResolvedValue({ success: true });
            operation.installBridge(bridgeMethod);

            await expect(operation.invokeStrict(service)).rejects.toThrow(
                'storage is unavailable'
            );
            expect(bridgeMethod).not.toHaveBeenCalled();
        });

        it('rejects when the expected bridge method is unavailable', async () => {
            runtimeCapabilities.supportsPlaybackPositionStorage = true;

            await expect(operation.invokeStrict(service)).rejects.toThrow(
                'method is unavailable'
            );
        });

        it.each([{ success: false }, {}, undefined])(
            'ignores a non-success result through the lenient method %#',
            async (result) => {
                runtimeCapabilities.supportsPlaybackPositionStorage = true;
                operation.installBridge(jest.fn().mockResolvedValue(result));

                await expect(
                    operation.invokeLenient(service)
                ).resolves.toBeUndefined();
            }
        );

        it('resolves the lenient method when its bridge method is missing', async () => {
            runtimeCapabilities.supportsPlaybackPositionStorage = true;

            await expect(
                operation.invokeLenient(service)
            ).resolves.toBeUndefined();
        });

        it('propagates rejected IPC through the lenient method', async () => {
            const error = new Error('database is locked');
            runtimeCapabilities.supportsPlaybackPositionStorage = true;
            operation.installBridge(jest.fn().mockRejectedValue(error));

            await expect(operation.invokeLenient(service)).rejects.toBe(error);
        });
    });

    describe.each([
        {
            name: 'batch save',
            items: batchSaveItems as unknown[],
            installBridge: (implementation: jest.Mock) => {
                window.electron = {
                    ...window.electron,
                    dbSavePlaybackPositionsBatch: implementation,
                } as unknown as typeof window.electron;
            },
            invoke: (target: PlaybackPositionRuntimeBridgeService) =>
                target.savePlaybackPositionsBatch('playlist-1', batchSaveItems),
            invokeEmpty: (target: PlaybackPositionRuntimeBridgeService) =>
                target.savePlaybackPositionsBatch('playlist-1', []),
        },
        {
            name: 'batch clear',
            items: batchClearItems as unknown[],
            installBridge: (implementation: jest.Mock) => {
                window.electron = {
                    ...window.electron,
                    dbClearPlaybackPositionsBatch: implementation,
                } as unknown as typeof window.electron;
            },
            invoke: (target: PlaybackPositionRuntimeBridgeService) =>
                target.clearPlaybackPositionsBatch(
                    'playlist-1',
                    batchClearItems
                ),
            invokeEmpty: (target: PlaybackPositionRuntimeBridgeService) =>
                target.clearPlaybackPositionsBatch('playlist-1', []),
        },
    ])('$name persistence', (operation) => {
        it('silently no-ops when the storage capability is unavailable', async () => {
            const bridgeMethod = jest.fn().mockResolvedValue({ success: true });
            operation.installBridge(bridgeMethod);

            await expect(operation.invoke(service)).resolves.toBeUndefined();
            expect(bridgeMethod).not.toHaveBeenCalled();
        });

        it('silently no-ops on an empty item list', async () => {
            runtimeCapabilities.supportsPlaybackPositionStorage = true;
            const bridgeMethod = jest.fn().mockResolvedValue({ success: true });
            operation.installBridge(bridgeMethod);

            await expect(
                operation.invokeEmpty(service)
            ).resolves.toBeUndefined();
            expect(bridgeMethod).not.toHaveBeenCalled();
        });

        it('invokes the batch bridge method with the playlist and items', async () => {
            runtimeCapabilities.supportsPlaybackPositionStorage = true;
            const bridgeMethod = jest.fn().mockResolvedValue({ success: true });
            operation.installBridge(bridgeMethod);

            await expect(operation.invoke(service)).resolves.toBeUndefined();
            expect(bridgeMethod).toHaveBeenCalledWith(
                'playlist-1',
                operation.items
            );
        });

        it.each([{ success: false }, {}, undefined])(
            'rejects a non-success result %#',
            async (result) => {
                runtimeCapabilities.supportsPlaybackPositionStorage = true;
                operation.installBridge(jest.fn().mockResolvedValue(result));

                await expect(operation.invoke(service)).rejects.toThrow(
                    'did not succeed'
                );
            }
        );

        it('rejects when the batch bridge method is unavailable', async () => {
            runtimeCapabilities.supportsPlaybackPositionStorage = true;

            await expect(operation.invoke(service)).rejects.toThrow(
                'method is unavailable'
            );
        });

        it('propagates rejected IPC', async () => {
            const error = new Error('database is locked');
            runtimeCapabilities.supportsPlaybackPositionStorage = true;
            operation.installBridge(jest.fn().mockRejectedValue(error));

            await expect(operation.invoke(service)).rejects.toBe(error);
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
