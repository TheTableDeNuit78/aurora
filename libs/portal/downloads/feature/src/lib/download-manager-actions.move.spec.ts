import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateModule } from '@ngx-translate/core';
import {
    type DownloadItem,
    DownloadFileDeletionService,
    DownloadQueueOrderService,
    DownloadsService,
} from '@iptvnator/services';
import type { ElectronDownloadMoveResult } from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { DownloadManagerActionsService } from './download-manager-actions.service';

// 4-22, monter ou descendre un téléchargement (C553 A, A, A): the action asks
// Electron to move the line; put first behind a server that cannot resume, the
// line remembers which running download it waits for.

function item(id: number, status: DownloadItem['status']): DownloadItem {
    return {
        id,
        playlistId: 'playlist-a',
        xtreamId: 100 + id,
        contentType: 'vod',
        title: `Film ${id}`,
        url: `https://media.example.test/${id}`,
        status,
    };
}

describe('DownloadManagerActionsService — move (4-22)', () => {
    let moveDownload: jest.Mock<
        Promise<ElectronDownloadMoveResult>,
        [number, unknown]
    >;
    let snack: jest.Mock;
    let service: DownloadManagerActionsService;
    const downloads = signal<DownloadItem[]>([
        item(1, 'downloading'),
        item(2, 'queued'),
        item(3, 'queued'),
    ]);

    beforeEach(() => {
        moveDownload = jest.fn<
            Promise<ElectronDownloadMoveResult>,
            [number, unknown]
        >(async () => ({ success: true }));
        snack = jest.fn();
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                DownloadManagerActionsService,
                { provide: DownloadsService, useValue: { downloads } },
                {
                    provide: DownloadQueueOrderService,
                    useValue: { moveDownload },
                },
                { provide: DialogService, useValue: {} },
                { provide: MatSnackBar, useValue: { open: snack } },
                { provide: MatDialog, useValue: {} },
                { provide: DownloadFileDeletionService, useValue: {} },
            ],
        });
        service = TestBed.inject(DownloadManagerActionsService);
    });

    it('asks Electron to move the line where the user put it', async () => {
        await expect(
            service.run({
                type: 'move',
                item: item(3, 'queued'),
                placement: { position: 'before', targetId: 2 },
            })
        ).resolves.toBe('success');

        expect(moveDownload).toHaveBeenCalledWith(3, {
            position: 'before',
            targetId: 2,
        });
        expect(service.waitsBehindActive().size).toBe(0);
        expect(snack).not.toHaveBeenCalled();
    });

    it('a move without a placement does nothing', async () => {
        await expect(
            service.run({ type: 'move', item: item(3, 'queued') })
        ).resolves.toBe('ignored');
        expect(moveDownload).not.toHaveBeenCalled();
    });

    it('put first behind a server that cannot resume: it waits for the running one, then the note goes', async () => {
        moveDownload.mockResolvedValueOnce({
            startsAfterActive: true,
            success: true,
        });
        await service.run({
            type: 'move',
            item: item(3, 'queued'),
            placement: { position: 'first' },
        });
        expect([...service.waitsBehindActive()]).toEqual([[3, 1]]);

        // Moved again, and this time nothing to wait for: the note goes.
        await service.run({
            type: 'move',
            item: item(3, 'queued'),
            placement: { position: 'first' },
        });
        expect(service.waitsBehindActive().size).toBe(0);
    });

    it('a refused move says so, and the line can be moved again', async () => {
        moveDownload.mockResolvedValueOnce({
            error: 'Download is not waiting in the queue',
            success: false,
        });

        await expect(
            service.run({
                type: 'move',
                item: item(2, 'queued'),
                placement: { position: 'first' },
            })
        ).resolves.toBe('failed');
        expect(snack).toHaveBeenCalledTimes(1);
        expect(service.pendingIds().has(2)).toBe(false);
    });

    it('one move at a time per line', async () => {
        let release: (value: ElectronDownloadMoveResult) => void = () =>
            undefined;
        moveDownload.mockImplementationOnce(
            () => new Promise((resolve) => (release = resolve))
        );
        const first = service.run({
            type: 'move',
            item: item(2, 'queued'),
            placement: { position: 'after', targetId: 3 },
        });

        await expect(
            service.run({
                type: 'move',
                item: item(2, 'queued'),
                placement: { position: 'first' },
            })
        ).resolves.toBe('ignored');
        release({ success: true });
        await expect(first).resolves.toBe('success');
        expect(moveDownload).toHaveBeenCalledTimes(1);
    });
});
