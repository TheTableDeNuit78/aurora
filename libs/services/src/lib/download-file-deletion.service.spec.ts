import { TestBed } from '@angular/core/testing';
import type {
    ElectronDownloadFileDeletionResult,
    ElectronDownloadFileRemovalMode,
    ElectronDownloadFileSheetResult,
} from '@iptvnator/shared/interfaces';
import { DownloadFileDeletionService } from './download-file-deletion.service';
import { DownloadsService } from './downloads.service';

describe('DownloadFileDeletionService (C66 3 B)', () => {
    const testWindow = window as unknown as {
        electron?: {
            downloadsDeleteFiles?: jest.Mock<
                Promise<ElectronDownloadFileDeletionResult>,
                [number[]]
            >;
        };
    };
    const originalElectron = testWindow.electron;
    const answer: ElectronDownloadFileDeletionResult = {
        success: true,
        freedBytes: 2000,
        results: [
            { id: 1, deleted: true, bytes: 2000 },
            { id: 2, deleted: false, reason: 'in-use' },
        ],
    };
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
        jest.fn<Promise<ElectronDownloadFileDeletionResult>, [number[]]>(
            async () => answer
        );

    it('hands the chosen ids to the bridge, in a plain array, and returns its answer', async () => {
        const downloadsDeleteFiles = bridge();
        testWindow.electron = { downloadsDeleteFiles };
        const chosen: readonly number[] = Object.freeze([1, 2]);

        await expect(
            TestBed.inject(DownloadFileDeletionService).deleteFiles(chosen)
        ).resolves.toEqual(answer);
        expect(downloadsDeleteFiles).toHaveBeenCalledWith([1, 2]);
        expect(downloadsDeleteFiles.mock.calls[0][0]).not.toBe(chosen);
    });

    it('deletes nothing without the bridge or outside Electron', async () => {
        const none = {
            success: false,
            results: [],
            freedBytes: 0,
            error: 'Downloads not available',
        };
        testWindow.electron = {};
        await expect(
            TestBed.inject(DownloadFileDeletionService).deleteFiles([1])
        ).resolves.toEqual(none);

        const downloadsDeleteFiles = bridge();
        testWindow.electron = { downloadsDeleteFiles };
        available = false;
        await expect(
            TestBed.inject(DownloadFileDeletionService).deleteFiles([1])
        ).resolves.toEqual(none);
        expect(downloadsDeleteFiles).not.toHaveBeenCalled();
    });

    it('answers a failure with the reason when the bridge throws, and logs it', async () => {
        const downloadsDeleteFiles = bridge();
        downloadsDeleteFiles.mockRejectedValueOnce(new Error('ipc closed'));
        testWindow.electron = { downloadsDeleteFiles };
        const error = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        await expect(
            TestBed.inject(DownloadFileDeletionService).deleteFiles([1])
        ).resolves.toEqual({
            success: false,
            results: [],
            freedBytes: 0,
            error: 'ipc closed',
        });
        expect(error).toHaveBeenCalledTimes(1);
    });
});

describe('DownloadFileDeletionService — the film sheet (S2-15)', () => {
    type SheetBridge = {
        downloadsRemoveFile?: jest.Mock<
            Promise<ElectronDownloadFileSheetResult>,
            [number, ElectronDownloadFileRemovalMode]
        >;
        downloadsRedownloadFile?: jest.Mock<
            Promise<ElectronDownloadFileSheetResult>,
            [number]
        >;
    };
    const testWindow = window as unknown as { electron?: SheetBridge };
    const originalElectron = testWindow.electron;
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

    it('hands the id and the mode to the bridge, and returns its answer', async () => {
        const removed: ElectronDownloadFileSheetResult = {
            outcome: 'removed',
            mode: 'trash',
            bytes: 2000,
        };
        const downloadsRemoveFile = jest.fn(
            async (
                _id: number,
                _mode: ElectronDownloadFileRemovalMode
            ): Promise<ElectronDownloadFileSheetResult> => removed
        );
        const downloadsRedownloadFile = jest.fn(
            async (_id: number): Promise<ElectronDownloadFileSheetResult> => ({
                outcome: 'requeued',
            })
        );
        testWindow.electron = { downloadsRemoveFile, downloadsRedownloadFile };
        const service = TestBed.inject(DownloadFileDeletionService);

        await expect(service.removeFile(7, 'trash')).resolves.toEqual(removed);
        expect(downloadsRemoveFile).toHaveBeenCalledWith(7, 'trash');
        await expect(service.redownloadFile(7)).resolves.toEqual({
            outcome: 'requeued',
        });
        expect(downloadsRedownloadFile).toHaveBeenCalledWith(7);
    });

    it('touches nothing without the bridge or outside Electron', async () => {
        const none = {
            outcome: 'unavailable',
            error: 'Downloads not available',
        };
        testWindow.electron = {};
        const service = TestBed.inject(DownloadFileDeletionService);
        await expect(service.removeFile(7, 'permanent')).resolves.toEqual(none);
        await expect(service.redownloadFile(7)).resolves.toEqual(none);

        const downloadsRemoveFile = jest.fn(
            async (
                _id: number,
                _mode: ElectronDownloadFileRemovalMode
            ): Promise<ElectronDownloadFileSheetResult> => ({
                outcome: 'requeued',
            })
        );
        testWindow.electron = { downloadsRemoveFile };
        available = false;
        await expect(service.removeFile(7, 'trash')).resolves.toEqual(none);
        expect(downloadsRemoveFile).not.toHaveBeenCalled();
    });

    it('answers « unavailable » with the reason when the bridge throws, and logs it', async () => {
        testWindow.electron = {
            downloadsRedownloadFile: jest.fn(
                async (
                    _id: number
                ): Promise<ElectronDownloadFileSheetResult> => {
                    throw new Error('ipc closed');
                }
            ),
        };
        const error = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        await expect(
            TestBed.inject(DownloadFileDeletionService).redownloadFile(7)
        ).resolves.toEqual({ outcome: 'unavailable', error: 'ipc closed' });
        expect(error).toHaveBeenCalledTimes(1);
    });
});
