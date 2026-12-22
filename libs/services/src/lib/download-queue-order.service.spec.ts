import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
    ElectronDownloadMovePlacement,
    ElectronDownloadMoveResult,
} from '@iptvnator/shared/interfaces';
import { DownloadQueueOrderService } from './download-queue-order.service';
import { DownloadsService } from './downloads.service';

// 4-22, monter ou descendre un téléchargement (C553 A, A, A): the page asks
// Electron to move a waiting download; put first, a paused one resumes, so the
// download folder goes with it, as for Resume.
describe('DownloadQueueOrderService', () => {
    const testWindow = window as unknown as {
        electron?: { downloadsMove?: jest.Mock };
    };
    const originalElectron = testWindow.electron;
    let available: ReturnType<typeof signal<boolean>>;
    let loadDownloadFolder: jest.Mock<Promise<string>, []>;
    let downloadsMove: jest.Mock<
        Promise<ElectronDownloadMoveResult>,
        [number, ElectronDownloadMovePlacement, string]
    >;
    let service: DownloadQueueOrderService;

    beforeEach(() => {
        available = signal(true);
        loadDownloadFolder = jest.fn(async () => '/downloads');
        downloadsMove = jest.fn<
            Promise<ElectronDownloadMoveResult>,
            [number, ElectronDownloadMovePlacement, string]
        >(async () => ({ success: true }));
        testWindow.electron = { downloadsMove };
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DownloadsService,
                    useValue: { isAvailable: available, loadDownloadFolder },
                },
            ],
        });
        service = TestBed.inject(DownloadQueueOrderService);
    });

    afterEach(() => {
        testWindow.electron = originalElectron;
        jest.restoreAllMocks();
    });

    it('can move only in an Electron that knows the move', () => {
        expect(service.canMove()).toBe(true);

        available.set(false);
        expect(service.canMove()).toBe(false);

        available.set(true);
        testWindow.electron = {};
        expect(service.canMove()).toBe(false);
    });

    it('puts one first with the download folder, for a paused one to resume', async () => {
        await expect(
            service.moveDownload(3, { position: 'first' })
        ).resolves.toEqual({ success: true });

        expect(loadDownloadFolder).toHaveBeenCalledTimes(1);
        expect(downloadsMove).toHaveBeenCalledWith(
            3,
            { position: 'first' },
            '/downloads'
        );
    });

    it('moves up or down without asking for the folder', async () => {
        await service.moveDownload(3, { position: 'after', targetId: 4 });

        expect(loadDownloadFolder).not.toHaveBeenCalled();
        expect(downloadsMove).toHaveBeenCalledWith(
            3,
            { position: 'after', targetId: 4 },
            ''
        );
    });

    it('passes on what Electron says (behind a server that cannot resume)', async () => {
        downloadsMove.mockResolvedValueOnce({
            startsAfterActive: true,
            success: true,
        });

        await expect(
            service.moveDownload(3, { position: 'first' })
        ).resolves.toEqual({ startsAfterActive: true, success: true });
    });

    it('never throws to the page', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        downloadsMove.mockRejectedValueOnce(new Error('bridge gone'));

        await expect(
            service.moveDownload(3, { position: 'before', targetId: 2 })
        ).resolves.toEqual({ error: 'bridge gone', success: false });

        loadDownloadFolder.mockRejectedValueOnce(new Error('no folder'));
        await expect(
            service.moveDownload(3, { position: 'first' })
        ).resolves.toEqual({ error: 'no folder', success: false });
    });

    it('says so where downloads are not available', async () => {
        available.set(false);

        await expect(
            service.moveDownload(3, { position: 'first' })
        ).resolves.toEqual({
            error: 'Downloads not available',
            success: false,
        });
        expect(downloadsMove).not.toHaveBeenCalled();
    });
});
