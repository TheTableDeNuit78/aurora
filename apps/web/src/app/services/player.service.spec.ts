import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { DataService } from '@iptvnator/services';
import {
    ExternalPlayerSession,
    VideoPlayer,
} from '@iptvnator/shared/interfaces';
import { SettingsStore } from './settings-store.service';
import { PlayerService } from './player.service';

/**
 * Hears a rejection left unhandled. With zone.js loaded, `Promise` is
 * zone's: node never hears its lost rejections, and jest's sandbox keeps a
 * spec's `process.on('unhandledRejection')` deaf anyway (its `process` is
 * a copy). zone.js calls this hook itself for each one whose zone lets the
 * error through (never inside an NgZone: it keeps it for onError). Only
 * zone's promises reach it: a native one (an `async` function left native)
 * is never heard here. The previous hook still hears each one; returns what
 * puts it back.
 */
function listenToUnhandledRejections(
    listener: (reason: unknown) => void
): () => void {
    const zone = (
        globalThis as unknown as {
            Zone?: { __symbol__(name: string): string; [key: string]: unknown };
        }
    ).Zone;
    if (!zone) {
        throw new Error('zone.js is not loaded: this guard would hear nothing');
    }
    const hook = zone.__symbol__('unhandledPromiseRejectionHandler');
    const previous = zone[hook];
    zone[hook] = function (this: unknown, reason: unknown): void {
        listener(reason);
        if (typeof previous === 'function') {
            (previous as (reason: unknown) => void).call(this, reason);
        }
    };
    return () => {
        zone[hook] = previous;
    };
}

describe('PlayerService', () => {
    let service: PlayerService;
    const dialog = {
        open: jest.fn(),
    };
    const dataService = {
        sendIpcEvent: jest.fn(),
    };
    const settingsStore = {
        player: jest.fn(() => VideoPlayer.Html5Player),
    };

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                PlayerService,
                {
                    provide: MatDialog,
                    useValue: dialog,
                },
                {
                    provide: DataService,
                    useValue: dataService,
                },
                {
                    provide: SettingsStore,
                    useValue: settingsStore,
                },
            ],
        });

        service = TestBed.inject(PlayerService);
        dialog.open.mockReset();
        dataService.sendIpcEvent.mockReset();
        settingsStore.player.mockReset();
        settingsStore.player.mockReturnValue(VideoPlayer.Html5Player);
    });

    it('identifies embedded players', () => {
        expect(service.isEmbeddedPlayer(VideoPlayer.Html5Player)).toBe(true);
        // C318 c: ArtPlayer and the embedded MPV are gone; their old names
        // are no player any more.
        expect(
            service.isEmbeddedPlayer('artplayer' as unknown as VideoPlayer)
        ).toBe(false);
        expect(
            service.isEmbeddedPlayer('embedded-mpv' as unknown as VideoPlayer)
        ).toBe(false);
        expect(service.isEmbeddedPlayer(VideoPlayer.MPV)).toBe(false);
        expect(service.isEmbeddedPlayer(VideoPlayer.VLC)).toBe(false);
    });

    it('does not open a dialog or IPC for embedded players', async () => {
        const result = await service.openResolvedPlayback({
            streamUrl: 'https://example.com/video.mp4',
            title: 'Example Video',
        });

        expect(result).toBeUndefined();
        expect(dialog.open).not.toHaveBeenCalled();
        expect(dataService.sendIpcEvent).not.toHaveBeenCalled();
    });

    it('forwards external playback launches through IPC', async () => {
        const session: ExternalPlayerSession = {
            id: 'session-1',
            player: 'mpv',
            status: 'opened',
            title: 'Example Video',
            streamUrl: 'https://example.com/video.mp4',
            startedAt: '2026-03-07T10:00:00.000Z',
            updatedAt: '2026-03-07T10:00:00.000Z',
            canClose: true,
        };
        settingsStore.player.mockReturnValue(VideoPlayer.MPV);
        dataService.sendIpcEvent.mockResolvedValue(session);

        const result = await service.openResolvedPlayback({
            streamUrl: 'https://example.com/video.mp4',
            title: 'Example Video',
            launchId: 'synthetic-launch',
        });

        expect(dataService.sendIpcEvent).toHaveBeenCalledWith(
            'OPEN_MPV_PLAYER',
            expect.objectContaining({
                url: 'https://example.com/video.mp4',
                title: 'Example Video',
                launchId: 'synthetic-launch',
            })
        );
        expect(result).toEqual(session);
    });

    it('opens the external-player info dialog once its chunk has loaded', async () => {
        settingsStore.player.mockReturnValue(VideoPlayer.MPV);
        dataService.sendIpcEvent.mockResolvedValue(undefined);

        await service.openResolvedPlayback(
            { streamUrl: 'https://example.com/video.mp4', title: 'Example' },
            false
        );
        await new Promise((resolve) => setTimeout(resolve));

        expect(dialog.open).toHaveBeenCalledTimes(1);
        expect(dataService.sendIpcEvent).toHaveBeenCalledWith(
            'OPEN_MPV_PLAYER',
            expect.anything()
        );
    });

    it('still starts playback and logs when the info dialog fails to load', async () => {
        const unhandled = jest.fn();
        const stopListening = listenToUnhandledRejections(unhandled);
        const error = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        try {
            settingsStore.player.mockReturnValue(VideoPlayer.VLC);
            dataService.sendIpcEvent.mockResolvedValue(undefined);
            const failure = new Error('chunk failed');
            service.loadExternalPlayerInfoDialog = () =>
                Promise.reject(failure);

            await service.openResolvedPlayback(
                {
                    streamUrl: 'https://example.com/video.mp4',
                    title: 'Example',
                },
                false
            );
            await new Promise((resolve) => setTimeout(resolve));

            expect(dialog.open).not.toHaveBeenCalled();
            expect(dataService.sendIpcEvent).toHaveBeenCalledWith(
                'OPEN_VLC_PLAYER',
                expect.anything()
            );
            expect(error).toHaveBeenCalledTimes(1);
            expect(error).toHaveBeenCalledWith(
                'Could not load the external player info dialog:',
                failure
            );
            expect(error.mock.calls[0]?.[1]).toBe(failure);
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            stopListening();
            error.mockRestore();
        }
    });

    it('forces external playback without changing the selected embedded player', async () => {
        const session: ExternalPlayerSession = {
            id: 'session-2',
            player: 'vlc',
            status: 'opened',
            title: 'Example Live',
            streamUrl: 'https://example.com/live.m3u8',
            startedAt: '2026-03-07T10:00:00.000Z',
            updatedAt: '2026-03-07T10:00:00.000Z',
            canClose: true,
        };
        settingsStore.player.mockReturnValue(VideoPlayer.Html5Player);
        dataService.sendIpcEvent.mockResolvedValue(session);

        const result = await service.openExternalPlayback(
            {
                streamUrl: 'https://example.com/live.m3u8',
                title: 'Example Live',
                userAgent: 'IPTVnator Test',
                referer: 'https://referrer.example.com',
                origin: 'https://origin.example.com',
            },
            'vlc'
        );

        expect(dataService.sendIpcEvent).toHaveBeenCalledWith(
            'OPEN_VLC_PLAYER',
            expect.objectContaining({
                url: 'https://example.com/live.m3u8',
                title: 'Example Live',
                'user-agent': 'IPTVnator Test',
                referer: 'https://referrer.example.com',
                origin: 'https://origin.example.com',
            })
        );
        expect(dialog.open).not.toHaveBeenCalled();
        expect(result).toEqual(session);
    });
});

describe('listenToUnhandledRejections (the guard of these specs)', () => {
    it('hears a rejection left unhandled while it listens, and only then', async () => {
        // zone.js may write one line per planted rejection (zone-testing
        // silences it today): kept quiet either way.
        const error = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const heard = jest.fn();
        // An outer listener stands for the hook found before: it must still
        // hear both rejections, the one heard by `heard` too.
        const outer = jest.fn();
        const stopOuter = listenToUnhandledRejections(outer);
        try {
            const stopListening = listenToUnhandledRejections(heard);
            try {
                void Promise.reject(new Error('planted while listening'));
                void Promise.reject(new Error('held')).catch(() => undefined);
                await new Promise((resolve) => setTimeout(resolve));

                expect(heard).toHaveBeenCalledTimes(1);
                expect(String(heard.mock.calls[0]?.[0])).toContain(
                    'planted while listening'
                );
            } finally {
                stopListening();
            }

            void Promise.reject(new Error('planted after'));
            await new Promise((resolve) => setTimeout(resolve));

            expect(heard).toHaveBeenCalledTimes(1);
            expect(outer).toHaveBeenCalledTimes(2);
        } finally {
            stopOuter();
            error.mockRestore();
        }
    });
});
