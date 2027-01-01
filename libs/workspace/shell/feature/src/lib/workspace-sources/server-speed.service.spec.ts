import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    DownloadsService,
    DownloadSpeedTestService,
} from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { PlayingAnywhereService } from '@iptvnator/ui/playback/playing-anywhere';
import { AccountFactsService } from './account-facts.service';
import { ServerSpeedService } from './server-speed.service';

// 4-19 « Mesurer »: one account at a time, never at the cost of a place.
const SALON = {
    _id: 'salon',
    title: 'Salon',
    serverUrl: 'http://main.example.test',
    username: 'hugo',
    password: 'secret',
} as unknown as PlaylistMeta;
const BUREAU = { ...SALON, _id: 'bureau' } as PlaylistMeta;

describe('ServerSpeedService (4-19)', () => {
    const playingNow = signal<readonly string[]>([]);
    const downloads = signal<{ status: string }[]>([]);
    const available = signal(true);
    let connections: { active: number; max: number } | null;
    let read: jest.Mock;
    let run: jest.Mock;
    let cancel: jest.Mock;
    let service: ServerSpeedService;
    const page = globalThis as { AuroraPhone?: unknown };

    beforeEach(() => {
        playingNow.set([]);
        downloads.set([]);
        available.set(true);
        connections = { active: 0, max: 1 };
        read = jest.fn().mockResolvedValue(undefined);
        run = jest.fn().mockResolvedValue({
            ok: true,
            bytes: 8_000_000,
            seconds: 2,
            samples: [],
            server: 's',
        });
        cancel = jest.fn();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DownloadsService,
                    useValue: { isAvailable: available, downloads },
                },
                {
                    provide: DownloadSpeedTestService,
                    useValue: { run, cancel },
                },
                { provide: PlayingAnywhereService, useValue: { playingNow } },
                {
                    provide: AccountFactsService,
                    useValue: { read, factsOf: () => ({ connections }) },
                },
            ],
        });
        service = TestBed.inject(ServerSpeedService);
    });

    afterEach(() => {
        delete page.AuroraPhone;
    });

    it('reads the account again, then a film of it', async () => {
        const order: string[] = [];
        read.mockImplementation(async () => void order.push('read'));
        const measured = await run();
        run.mockClear();
        run.mockImplementation(async () => {
            order.push('run');
            return measured;
        });

        const done = service.measure(SALON);
        expect(service.speedOf(SALON)).toEqual({ kind: 'running' });
        expect(service.running()).toBe(true);
        await done;

        expect(order).toEqual(['read', 'run']);
        expect(read).toHaveBeenCalledWith([SALON], { fresh: true });
        expect(run).toHaveBeenCalledWith('salon', { orCatalogue: true });
        expect(service.speedOf(SALON)).toEqual({
            kind: 'done',
            bytesPerSecond: 4_000_000,
        });
        expect(service.speedOf(BUREAU)).toBeNull();
        expect(service.running()).toBe(false);
    });

    it.each([
        ['a film plays, here or on the phone', () => playingNow.set(['u'])],
        ['a download runs', () => downloads.set([{ status: 'downloading' }])],
        ['no file can be read here', () => available.set(false)],
        [
            'the phone downloads by itself (6.3)',
            () => {
                page.AuroraPhone = { tell: jest.fn(), downloads: {} };
            },
        ],
    ])('measures nothing while %s', async (_why, set) => {
        set();
        await service.measure(SALON);

        expect(read).not.toHaveBeenCalled();
        expect(run).not.toHaveBeenCalled();
        expect(service.speedOf(SALON)).toBeNull();
    });

    it('lets a waiting or finished download be', () => {
        downloads.set([{ status: 'queued' }, { status: 'completed' }]);
        expect(service.busy()).toBe(false);
    });

    it('never presses a place someone else holds', async () => {
        connections = { active: 1, max: 1 };
        await service.measure(SALON);

        expect(run).not.toHaveBeenCalled();
        expect(service.speedOf(SALON)).toEqual({
            kind: 'none',
            reason: 'full',
        });

        // No limit said (0), or a place left: measured.
        connections = { active: 3, max: 0 };
        await service.measure(SALON);
        connections = { active: 1, max: 2 };
        await service.measure(SALON);
        expect(run).toHaveBeenCalledTimes(2);
    });

    it('leaves its place to a film started while the account was read', async () => {
        read.mockImplementation(async () => playingNow.set(['film']));
        await service.measure(SALON);

        expect(run).not.toHaveBeenCalled();
    });

    it('measures one account at a time', async () => {
        const first = service.measure(SALON);
        await service.measure(BUREAU);
        await first;

        expect(run).toHaveBeenCalledTimes(1);
        expect(service.speedOf(BUREAU)).toBeNull();
    });

    it('says why there is no rate, and can measure again', async () => {
        run.mockResolvedValueOnce({ ok: false, reason: 'nothing-to-test' });
        await service.measure(SALON);
        expect(service.speedOf(SALON)).toEqual({
            kind: 'none',
            reason: 'nothing-to-test',
        });

        read.mockRejectedValueOnce(new Error('ipc closed'));
        await expect(service.measure(SALON)).rejects.toThrow('ipc closed');
        expect(service.speedOf(SALON)).toEqual({
            kind: 'none',
            reason: 'failed',
        });
        expect(service.running()).toBe(false);
    });

    it('cuts the measure under way, and only that', async () => {
        service.stop();
        expect(cancel).not.toHaveBeenCalled();

        const done = service.measure(SALON);
        service.stop();
        expect(cancel).toHaveBeenCalledTimes(1);
        await done;
    });
});
