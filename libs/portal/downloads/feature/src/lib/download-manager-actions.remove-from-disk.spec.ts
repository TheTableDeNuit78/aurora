import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    type DownloadItem,
    DownloadFileDeletionService,
    DownloadsService,
} from '@iptvnator/services';
import type { ElectronDownloadFileDeletionResult } from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { Subject } from 'rxjs';
import { DownloadManagerActionsService } from './download-manager-actions.service';
import { DownloadDiskRemovalDialogComponent } from './library/download-disk-removal-dialog.component';

// C66 3 B (Hugo, 18 Nov 2026 at 12:55): the Library bar's « Retirer du
// disque » — one confirmation that lists each file with its size, then the
// files deleted; one message says what went and what stayed. The real French
// texts: checked as Hugo reads them.
const FR = JSON.parse(
    readFileSync(
        join(__dirname, '../../../../../../apps/web/src/assets/i18n/fr.json'),
        'utf8'
    )
);
const NBSP = '\u00a0';

function item(id: number, bytes = 3_200_000_000): DownloadItem {
    return {
        id,
        playlistId: 'playlist-a',
        xtreamId: 100 + id,
        contentType: 'vod',
        title: `Film ${id}`,
        url: `https://media.example.test/${id}`,
        status: 'completed',
        bytesDownloaded: bytes,
    };
}

describe('DownloadManagerActionsService.removeFromDisk', () => {
    let closed: Subject<boolean | undefined>;
    let open: jest.Mock;
    let deleteFiles: jest.Mock<
        Promise<ElectronDownloadFileDeletionResult>,
        [readonly number[]]
    >;
    let snack: jest.Mock;
    let service: DownloadManagerActionsService;

    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    beforeEach(() => {
        closed = new Subject();
        open = jest.fn(() => ({ afterClosed: () => closed }));
        deleteFiles = jest.fn(async (ids: readonly number[]) => ({
            success: true,
            freedBytes: ids.length * 3_200_000_000,
            results: ids.map((id) => ({
                id,
                deleted: true as const,
                bytes: 3_200_000_000,
            })),
        }));
        snack = jest.fn();
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                DownloadManagerActionsService,
                { provide: DownloadsService, useValue: {} },
                { provide: DialogService, useValue: {} },
                { provide: MatSnackBar, useValue: { open: snack } },
                { provide: MatDialog, useValue: { open } },
                {
                    provide: DownloadFileDeletionService,
                    useValue: { deleteFiles },
                },
            ],
        });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fr', FR);
        translate.use('fr');
        service = TestBed.inject(DownloadManagerActionsService);
    });

    it('asks once, listing each chosen file with its size and what it frees, then deletes them', async () => {
        service.removeFromDisk([item(1), item(2, 2_400_000_000), item(1)]);

        expect(open).toHaveBeenCalledTimes(1);
        const [component, config] = open.mock.calls[0];
        expect(component).toBe(DownloadDiskRemovalDialogComponent);
        expect(config.width).toBe('560px');
        expect(config.data).toEqual({
            files: [
                { title: 'Film 1', size: `3${NBSP}Go` },
                { title: 'Film 2', size: `2,2${NBSP}Go` },
            ],
            total: `5,2${NBSP}Go`,
        });
        expect(deleteFiles).not.toHaveBeenCalled();

        closed.next(true);
        expect(deleteFiles).toHaveBeenCalledWith([1, 2]);
        expect([...service.pendingIds()]).toEqual([1, 2]);
        await settle();
        expect(service.pendingIds().size).toBe(0);
        expect(snack).toHaveBeenCalledWith(
            `2 fichiers effacés du disque (6${NBSP}Go)`,
            undefined,
            { duration: 4000 }
        );
    });

    it.each([
        ['Cancel, Escape or the backdrop', undefined],
        ['a close without confirming', false],
    ])('%s deletes nothing', async (_what, result) => {
        service.removeFromDisk([item(1)]);
        closed.next(result);
        await settle();
        expect(deleteFiles).not.toHaveBeenCalled();
        expect(snack).not.toHaveBeenCalled();
    });

    it('says what went and which files stayed, and why, a while longer', async () => {
        deleteFiles.mockResolvedValueOnce({
            success: true,
            freedBytes: 3_200_000_000,
            results: [
                { id: 1, deleted: true, bytes: 3_200_000_000 },
                { id: 2, deleted: false, reason: 'in-use' },
                { id: 3, deleted: false, reason: 'shared-path' },
                { id: 4, deleted: false, reason: 'in-use' },
            ],
        });
        service.removeFromDisk([item(1), item(2), item(3), item(4)]);
        closed.next(true);
        await settle();

        expect(snack).toHaveBeenCalledWith(
            `1 fichier effacé du disque (3${NBSP}Go) · 3 fichiers gardés${NBSP}: ` +
                'ouvert dans un lecteur, utilisé aussi par un autre ' +
                'téléchargement ou un enregistrement',
            undefined,
            { duration: 8000 }
        );
    });

    it('says « 1 fichier » for one kept file', async () => {
        deleteFiles.mockResolvedValueOnce({
            success: true,
            freedBytes: 0,
            results: [{ id: 1, deleted: false, reason: 'size-changed' }],
        });
        service.removeFromDisk([item(1)]);
        closed.next(true);
        await settle();

        expect(snack.mock.calls[0][0]).toBe(
            `1 fichier gardé${NBSP}: fichier changé depuis le téléchargement`
        );
    });

    it('a failed bridge says the action failed', async () => {
        deleteFiles.mockResolvedValueOnce({
            success: false,
            results: [],
            freedBytes: 0,
            error: 'ipc closed',
        });
        service.removeFromDisk([item(1)]);
        closed.next(true);
        await settle();

        expect(snack.mock.calls[0][0]).toBe(
            `${FR.DOWNLOADS.ACTION_FAILED}: ipc closed`
        );
        expect(service.pendingIds().size).toBe(0);
    });

    it('asks nothing for none, and leaves a file already being handled alone', async () => {
        service.removeFromDisk([]);
        expect(open).not.toHaveBeenCalled();

        service.pendingIds.set(new Set([1]));
        service.removeFromDisk([item(1), item(2)]);
        expect(open.mock.calls[0][1].data.files).toEqual([
            { title: 'Film 2', size: `3${NBSP}Go` },
        ]);
        closed.next(true);
        await settle();
        expect(deleteFiles).toHaveBeenCalledWith([2]);
    });

    it('a file another action took while the confirmation was open stays out', async () => {
        service.removeFromDisk([item(1), item(2)]);
        service.pendingIds.set(new Set([2]));
        closed.next(true);
        await settle();
        expect(deleteFiles).toHaveBeenCalledWith([1]);
        expect([...service.pendingIds()]).toEqual([2]);
    });
});
