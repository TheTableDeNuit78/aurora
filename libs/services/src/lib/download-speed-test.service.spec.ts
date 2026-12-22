import { TestBed } from '@angular/core/testing';
import type { ElectronDownloadSpeedTestResult } from '@iptvnator/shared/interfaces';
import { DownloadSpeedTestService } from './download-speed-test.service';
import { DownloadsService } from './downloads.service';
import { StreamProbeService } from './stream-probe.service';

describe('DownloadSpeedTestService', () => {
    const testWindow = window as unknown as {
        electron?: {
            downloadsSpeedTest?: jest.Mock<
                Promise<ElectronDownloadSpeedTestResult>,
                [string | undefined]
            >;
            downloadsCancelSpeedTest?: jest.Mock<Promise<void>, []>;
        };
    };
    const originalElectron = testWindow.electron;
    const measured: ElectronDownloadSpeedTestResult = {
        ok: true,
        bytes: 10,
        seconds: 1,
        samples: [10],
        server: 'synthetic-edge',
    };
    const failed = { ok: false, reason: 'failed' };
    let available: boolean;

    beforeEach(() => {
        available = true;
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DownloadsService,
                    useValue: { isAvailable: () => available },
                },
            ],
        });
    });

    afterEach(() => {
        testWindow.electron = originalElectron;
        jest.restoreAllMocks();
    });

    const bridge = () =>
        jest.fn<Promise<ElectronDownloadSpeedTestResult>, [string | undefined]>(
            async () => measured
        );

    it('asks the bridge for this source, or for every source, and returns its answer', async () => {
        const downloadsSpeedTest = bridge();
        testWindow.electron = { downloadsSpeedTest };
        const service = TestBed.inject(DownloadSpeedTestService);

        await expect(service.run('playlist-1')).resolves.toEqual(measured);
        await expect(service.run('')).resolves.toEqual(measured);
        expect(downloadsSpeedTest.mock.calls).toEqual([
            ['playlist-1'],
            [undefined],
        ]);
    });

    // 4-19 « Santé des serveurs »
    it('asks for a film of the catalogue only when told to', async () => {
        const downloadsSpeedTest = bridge();
        testWindow.electron = { downloadsSpeedTest };

        await TestBed.inject(DownloadSpeedTestService).run('playlist-1', {
            orCatalogue: true,
        });
        expect(downloadsSpeedTest.mock.calls).toEqual([['playlist-1', true]]);
    });

    it('keeps the stream it read as one of ours, for « Compte plein »', async () => {
        const downloadsSpeedTest = bridge();
        const read = 'http://main.example.test/movie/u/p/1.mkv';
        downloadsSpeedTest.mockResolvedValueOnce({ ...measured, url: read });
        testWindow.electron = { downloadsSpeedTest };
        const service = TestBed.inject(DownloadSpeedTestService);
        const streams = TestBed.inject(StreamProbeService);

        await service.run('playlist-1');
        expect(streams.openedWithin(60_000, Date.now())).toEqual([read]);

        // A test that read nothing opened nothing.
        downloadsSpeedTest.mockResolvedValueOnce({
            ok: false,
            reason: 'nothing-to-test',
        });
        await service.run('playlist-1');
        expect(streams.openedWithin(60_000, Date.now())).toEqual([read]);
    });

    it('cuts the test under way, in Electron only', () => {
        const downloadsCancelSpeedTest = jest.fn(async () => undefined);
        testWindow.electron = { downloadsCancelSpeedTest };
        const service = TestBed.inject(DownloadSpeedTestService);

        service.cancel();
        expect(downloadsCancelSpeedTest).toHaveBeenCalledTimes(1);
        available = false;
        service.cancel();
        expect(downloadsCancelSpeedTest).toHaveBeenCalledTimes(1);
        testWindow.electron = {};
        available = true;
        expect(() => service.cancel()).not.toThrow();
    });

    it('answers « failed » without the bridge or outside Electron', async () => {
        testWindow.electron = {};
        await expect(
            TestBed.inject(DownloadSpeedTestService).run('playlist-1')
        ).resolves.toEqual(failed);

        const downloadsSpeedTest = bridge();
        testWindow.electron = { downloadsSpeedTest };
        available = false;
        await expect(
            TestBed.inject(DownloadSpeedTestService).run('playlist-1')
        ).resolves.toEqual(failed);
        expect(downloadsSpeedTest).not.toHaveBeenCalled();
    });

    it('answers « failed » when the bridge throws, and logs it', async () => {
        const downloadsSpeedTest = bridge();
        downloadsSpeedTest.mockRejectedValueOnce(new Error('ipc closed'));
        testWindow.electron = { downloadsSpeedTest };
        const error = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        await expect(
            TestBed.inject(DownloadSpeedTestService).run('playlist-1')
        ).resolves.toEqual(failed);
        expect(error).toHaveBeenCalledTimes(1);
    });
});
