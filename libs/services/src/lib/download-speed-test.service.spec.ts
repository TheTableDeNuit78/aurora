import { TestBed } from '@angular/core/testing';
import type { ElectronDownloadSpeedTestResult } from '@iptvnator/shared/interfaces';
import { DownloadSpeedTestService } from './download-speed-test.service';
import { DownloadsService } from './downloads.service';

describe('DownloadSpeedTestService', () => {
    const testWindow = window as unknown as {
        electron?: {
            downloadsSpeedTest?: jest.Mock<
                Promise<ElectronDownloadSpeedTestResult>,
                [string | undefined]
            >;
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
