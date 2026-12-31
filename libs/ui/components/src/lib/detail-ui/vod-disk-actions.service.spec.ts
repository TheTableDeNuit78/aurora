import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
    DownloadFileDeletionService,
    DownloadsService,
    type DownloadItem,
} from '@iptvnator/services';
import type { ElectronDownloadFileSheetResult } from '@iptvnator/shared/interfaces';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { LazyMatDialog } from '../lazy-dialog/lazy-mat-dialog';
import { DiskRemovalDialogComponent } from './disk-removal-dialog.component';
import {
    VOD_DISK_ACTION,
    type VodDiskTarget,
    VodDiskActionsService,
} from './vod-disk-actions.service';

describe('DiskRemovalDialogComponent', () => {
    const shown = () => {
        const fixture = TestBed.createComponent(DiskRemovalDialogComponent);
        fixture.detectChanges();
        const host: HTMLElement = fixture.nativeElement;
        return Array.from(
            host.querySelectorAll('[data-test-id^="disk-removal-"]'),
            (element) => element.getAttribute('data-test-id')
        );
    };

    it('offers the recycle bin on the PC; the phone has none, nor a path to show (6.3)', () => {
        TestBed.configureTestingModule({
            imports: [DiskRemovalDialogComponent, TranslateModule.forRoot()],
            providers: [
                { provide: MatDialogRef, useValue: { close: jest.fn() } },
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: { title: 'Orbite Basse', path: 'D:\\a.mp4' },
                },
            ],
        });
        expect(shown()).toEqual([
            'disk-removal-path',
            'disk-removal-cancel',
            'disk-removal-permanent',
            'disk-removal-trash',
        ]);
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn(), downloads: {} };
        try {
            expect(shown()).toEqual([
                'disk-removal-cancel',
                'disk-removal-permanent',
            ]);
        } finally {
            delete app.AuroraPhone;
        }
    });
});

/**
 * S2-15 (C118 F4 and F5): « Retélécharger » and « Supprimer du disque » in
 * a film sheet's « ⋯ », only while the finished file is on the disk; the
 * dialog chooses the recycle bin or for good; each outcome names the film.
 */
describe('VodDiskActionsService (S2-15)', () => {
    const FILE = 'D:\\Films\\Orbite Basse (2026).mp4';
    const downloads = signal<DownloadItem[]>([]);
    const available = signal(true);
    const target = signal<VodDiskTarget | null>({
        vodId: 7,
        playlistId: 'playlist-1',
    });
    const sheetTitle = signal('Orbite Basse');
    let onDisk: boolean;
    let dialogAnswer: 'trash' | 'permanent' | undefined;
    const open = jest.fn(() => ({ afterClosed: () => of(dialogAnswer) }));
    const removeFile = jest.fn<
        Promise<ElectronDownloadFileSheetResult>,
        [number, 'trash' | 'permanent']
    >();
    const redownloadFile = jest.fn<
        Promise<ElectronDownloadFileSheetResult>,
        [number]
    >();
    const snack = jest.fn();
    const playDownload = jest.fn();
    let service: VodDiskActionsService;

    const row = {
        id: 41,
        xtreamId: 7,
        playlistId: 'playlist-1',
        contentType: 'vod',
        status: 'completed',
        title: 'FR - Orbite Basse',
        filePath: FILE,
    } as DownloadItem;

    beforeEach(() => {
        jest.clearAllMocks();
        onDisk = true;
        dialogAnswer = 'trash';
        downloads.set([row]);
        available.set(true);
        target.set({ vodId: 7, playlistId: 'playlist-1' });
        sheetTitle.set('Orbite Basse');
        TestBed.configureTestingModule({
            providers: [
                VodDiskActionsService,
                {
                    provide: DownloadsService,
                    useValue: {
                        downloads,
                        isAvailable: available,
                        playDownload,
                        isDownloaded: (id: number, playlist: string) =>
                            onDisk && id === 7 && playlist === 'playlist-1',
                        getDownloadByContent: (id: number) =>
                            downloads().find((item) => item.xtreamId === id),
                    },
                },
                {
                    provide: DownloadFileDeletionService,
                    useValue: { removeFile, redownloadFile },
                },
                {
                    provide: LazyMatDialog,
                    useValue: { resolve: async () => ({ open }) },
                },
                { provide: MatSnackBar, useValue: { open: snack } },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string, params?: object) =>
                            params ? `${key} ${JSON.stringify(params)}` : key,
                    },
                },
            ],
        });
        service = TestBed.inject(VodDiskActionsService);
        service.loadDialog = async () =>
            ({ DiskRemovalDialogComponent: class {} }) as never;
        service.bind({ target, title: sheetTitle });
    });

    const items = () => service.section().items;
    const said = () => snack.mock.calls.at(-1)?.[0] as string | undefined;

    it('offers both rows while the finished file is on the disk', () => {
        expect(items().map((item) => item.id)).toEqual([
            VOD_DISK_ACTION.Redownload,
            VOD_DISK_ACTION.Remove,
        ]);
        const [redownload, remove] = items();
        expect(redownload).toMatchObject({
            labelKey: 'PORTALS.DETAIL.DISK.REDOWNLOAD',
            icon: 'refresh',
            tooltipKey: 'PORTALS.DETAIL.DISK.REDOWNLOAD_HINT',
            testId: 'vod-menu-redownload',
        });
        // The old row: red, its tooltip the file's path.
        expect(remove).toMatchObject({
            labelKey: 'PORTALS.DETAIL.DISK.REMOVE',
            icon: 'delete_outline',
            tone: 'danger',
            tooltip: FILE,
            testId: 'vod-menu-remove-from-disk',
        });
        expect(items().some((item) => item.disabled)).toBe(false);
    });

    it('adds « Ouvrir dans Windows » where the sheet plays the file itself (idea 130)', async () => {
        service.bind({ target, title: sheetTitle, playsHere: true });
        expect(items()).toHaveLength(3);
        expect(items()[0]).toMatchObject({
            id: VOD_DISK_ACTION.OpenOutside,
            labelKey: 'DOWNLOADS.OPEN_IN_SYSTEM',
            testId: 'vod-menu-open-outside',
        });
        await expect(service.run(VOD_DISK_ACTION.OpenOutside)).resolves.toBe(
            true
        );
        expect(playDownload).toHaveBeenCalledWith(FILE);

        // A format the app does not read: its own button opens Windows.
        downloads.set([{ ...row, filePath: 'D:/Films/Orbite Basse.avi' }]);
        expect(items()).toHaveLength(2);
    });

    it('on the phone, opens nothing outside and shows no path (6.3)', () => {
        service.bind({ target, title: sheetTitle, playsHere: true });
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn(), downloads: {} };
        try {
            downloads.set([{ ...row }]);
            expect(items().map(({ id }) => id)).toEqual([
                VOD_DISK_ACTION.Redownload,
                VOD_DISK_ACTION.Remove,
            ]);
            expect(items()[1].tooltip).toBeUndefined();
        } finally {
            delete app.AuroraPhone;
        }
    });

    it.each([
        ['the file is not on the disk', () => (onDisk = false)],
        ['outside Electron', () => available.set(false)],
        ['the sheet shows no film', () => target.set(null)],
    ])('offers no row when %s', (_what, arrange) => {
        arrange();
        // A fresh read, as after a broadcast.
        downloads.set([{ ...row }]);
        expect(items()).toEqual([]);
    });

    it('« Supprimer du disque » asks first, then sends the chosen mode', async () => {
        removeFile.mockResolvedValueOnce({
            outcome: 'removed',
            mode: 'trash',
            bytes: 2000,
        });

        await expect(service.run(VOD_DISK_ACTION.Remove)).resolves.toBe(true);

        expect(open).toHaveBeenCalledTimes(1);
        expect(open.mock.calls[0]).toEqual([
            expect.anything(),
            expect.objectContaining({
                data: { title: 'Orbite Basse', path: FILE },
            }),
        ]);
        expect(removeFile).toHaveBeenCalledWith(41, 'trash');
        expect(said()).toBe(
            'PORTALS.DETAIL.DISK.TRASHED {"title":"Orbite Basse"}'
        );
    });

    it('erases for good only when the dialog says so', async () => {
        dialogAnswer = 'permanent';
        removeFile.mockResolvedValueOnce({
            outcome: 'removed',
            mode: 'permanent',
            bytes: 2000,
        });

        await service.run(VOD_DISK_ACTION.Remove);

        expect(removeFile).toHaveBeenCalledWith(41, 'permanent');
        expect(said()).toBe(
            'PORTALS.DETAIL.DISK.DELETED {"title":"Orbite Basse"}'
        );
    });

    it('a cancelled dialog touches nothing and says nothing', async () => {
        dialogAnswer = undefined;

        await service.run(VOD_DISK_ACTION.Remove);

        expect(removeFile).not.toHaveBeenCalled();
        expect(snack).not.toHaveBeenCalled();
    });

    it('a recycle bin Windows refused says the film stayed, and why', async () => {
        removeFile.mockResolvedValueOnce({
            outcome: 'kept',
            reason: 'trash-refused',
        });

        await service.run(VOD_DISK_ACTION.Remove);

        expect(said()).toBe(
            'PORTALS.DETAIL.DISK.KEPT {"title":"Orbite Basse","reason":"PORTALS.DETAIL.DISK.TRASH_REFUSED"}'
        );
    });

    it('« Retélécharger » goes straight to the queue, and says so', async () => {
        redownloadFile.mockResolvedValueOnce({ outcome: 'requeued' });

        await expect(service.run(VOD_DISK_ACTION.Redownload)).resolves.toBe(
            true
        );

        expect(open).not.toHaveBeenCalled();
        expect(redownloadFile).toHaveBeenCalledWith(41);
        expect(said()).toBe(
            'PORTALS.DETAIL.DISK.REQUEUED {"title":"Orbite Basse"}'
        );
    });

    it.each<[ElectronDownloadFileSheetResult, string]>([
        [
            { outcome: 'requeue-failed', error: 'Blocked URL' },
            'PORTALS.DETAIL.DISK.REQUEUE_FAILED {"title":"Orbite Basse"}',
        ],
        [
            { outcome: 'kept', reason: 'in-use' },
            'PORTALS.DETAIL.DISK.KEPT {"title":"Orbite Basse","reason":"DOWNLOADS.LIBRARY.DISK_RESULT.REASON.IN_USE"}',
        ],
        [
            { outcome: 'unavailable', error: 'ipc closed' },
            'PORTALS.DETAIL.DISK.UNAVAILABLE {"title":"Orbite Basse"}',
        ],
    ])('says what happened: %o', async (result, message) => {
        redownloadFile.mockResolvedValueOnce(result);

        await service.run(VOD_DISK_ACTION.Redownload);

        expect(said()).toBe(message);
    });

    it('greys both rows while one runs, and sends no second action', async () => {
        let finish!: (result: ElectronDownloadFileSheetResult) => void;
        redownloadFile.mockReturnValueOnce(
            new Promise((resolve) => (finish = resolve))
        );

        const first = service.run(VOD_DISK_ACTION.Redownload);
        expect(items().every((item) => item.disabled)).toBe(true);
        await service.run(VOD_DISK_ACTION.Redownload);
        await service.run(VOD_DISK_ACTION.Remove);
        finish({ outcome: 'requeued' });
        await first;

        expect(redownloadFile).toHaveBeenCalledTimes(1);
        expect(open).not.toHaveBeenCalled();
        expect(items().some((item) => item.disabled)).toBe(false);
    });

    it("names the download's own title when the sheet has none yet", async () => {
        sheetTitle.set('  ');
        redownloadFile.mockResolvedValueOnce({ outcome: 'requeued' });

        await service.run(VOD_DISK_ACTION.Redownload);

        expect(said()).toBe(
            'PORTALS.DETAIL.DISK.REQUEUED {"title":"FR - Orbite Basse"}'
        );
    });

    it('leaves every other row to the sheet', async () => {
        await expect(service.run('copy-url')).resolves.toBe(false);
        expect(removeFile).not.toHaveBeenCalled();
        expect(redownloadFile).not.toHaveBeenCalled();
    });
});
