import { Injectable, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { take } from 'rxjs';
import {
    type DownloadItem,
    DownloadFileDeletionService,
    DownloadQueueOrderService,
    DownloadsService,
} from '@iptvnator/services';
import { copyTextToClipboard } from '@iptvnator/services/clipboard-copy';
import { playsInApp } from '@iptvnator/shared/interfaces';
import { DialogService, dialogSize } from '@iptvnator/ui/components';
import type {
    DownloadActionResult,
    DownloadFileActionType,
    DownloadItemAction,
} from './download-actions';
import {
    type DiskRemovalDialogData,
    diskRemovalDialogData,
    diskRemovalMessage,
} from './library/download-disk-removal';
import { DownloadDiskRemovalDialogComponent } from './library/download-disk-removal-dialog.component';
import { DownloadOfflinePlaybackService } from './offline-detail/download-offline-playback.service';

interface DownloadOperationResult {
    readonly success: boolean;
    readonly error?: string;
    readonly recoveryPath?: string;
}

/** A finished download whose file was not seen gone: it is in « Sur le disque ». */
function isFileOnDisk(item: DownloadItem): boolean {
    return item.status === 'completed' && item.fileAvailability !== 'missing';
}

@Injectable()
export class DownloadManagerActionsService {
    private readonly downloads = inject(DownloadsService);
    private readonly dialogs = inject(DialogService);
    private readonly translate = inject(TranslateService);
    private readonly snackBar = inject(MatSnackBar);
    private readonly matDialog = inject(MatDialog);
    private readonly fileDeletion = inject(DownloadFileDeletionService);
    private readonly queueOrder = inject(DownloadQueueOrderService);
    /** Idea 130: the offline sheet has the app’s own player, the page none. */
    private readonly player = inject(DownloadOfflinePlaybackService, {
        optional: true,
    });

    readonly pendingIds = signal<ReadonlySet<number>>(new Set());
    readonly isClearing = signal(false);
    /**
     * The files on their way out of the disk: out of the page at the click,
     * erased behind it. One the disk keeps comes back, with the message that
     * says why (5-SUR-LE-DISQUE-OTER-101MS-F8).
     */
    private readonly leavingIds = signal<ReadonlySet<number>>(new Set());
    /**
     * 4-22 (C553 A, question 2): put first, a download waits for the running
     * one, whose server cannot resume — its line says so while that one runs
     * (`download-queue.component.html`). Its id → the running one's.
     */
    readonly waitsBehindActive = signal<ReadonlyMap<number, number>>(new Map());

    /** What the page shows of `items`: all but the files leaving the disk. */
    staying(items: readonly DownloadItem[]): readonly DownloadItem[] {
        const leaving = this.leavingIds();
        return leaving.size === 0
            ? items
            : items.filter(({ id }) => !leaving.has(id));
    }

    private noteWaitBehindActive(
        item: DownloadItem,
        waits: boolean | undefined
    ): void {
        const running = this.downloads
            .downloads()
            .find((download) => download.status === 'downloading');
        this.waitsBehindActive.update((ids) => {
            const next = new Map(ids);
            if (waits && running) next.set(item.id, running.id);
            else next.delete(item.id);
            return next;
        });
    }

    async run(action: DownloadItemAction): Promise<DownloadActionResult> {
        const { item, type } = action;
        if (this.pendingIds().has(item.id)) {
            return 'ignored';
        }
        if (type === 'remove') {
            // C214 a (Hugo, 29 Nov 2026 at 20:41): a finished file still on
            // the disk never leaves the list alone — « Retirer du disque »
            // deletes the file, then its row.
            if (isFileOnDisk(item)) this.removeFromDisk([item]);
            else this.confirmRemove(item);
            return 'ignored';
        }
        if (type === 'copy-url') {
            return this.copyUrl(item);
        }
        if (type === 'play' || type === 'play-outside' || type === 'reveal') {
            return this.runFileAction(type, item);
        }
        if (type === 'move') {
            const placement = action.placement;
            if (!placement) return 'ignored';
            return this.withPending(item.id, async () => {
                const result = await this.queueOrder.moveDownload(
                    item.id,
                    placement
                );
                this.noteWaitBehindActive(item, result.startsAfterActive);
                return result;
            });
        }
        const operations = {
            cancel: () => this.downloads.cancelDownload(item.id),
            pause: () => this.downloads.pauseDownload(item.id),
            redownload: () => this.downloads.redownloadMissing(item.id),
            resume: () => this.downloads.resumeDownload(item.id),
            retry: () => this.downloads.retryDownload(item.id),
        };
        return this.withPending(item.id, operations[type]);
    }

    /** Idea 136: each as by its own « Réessayer », in the order given. */
    async retryAll(items: readonly DownloadItem[]): Promise<void> {
        for (const item of items) await this.run({ type: 'retry', item });
    }

    clearFinished(scopePlaylistId?: string): void {
        this.dialogs.openConfirmDialog({
            title: this.translate.instant(
                'DOWNLOADS.CLEAR_FINISHED_DIALOG.TITLE'
            ),
            message: this.translate.instant(
                'DOWNLOADS.CLEAR_FINISHED_DIALOG.MESSAGE'
            ),
            confirmLabel: this.translate.instant('DOWNLOADS.CLEAR_FINISHED'),
            tone: 'destructive',
            onConfirm: () => this.performClearFinished(scopePlaylistId),
        });
    }

    /**
     * The « Bibliothèque » list's bar (Idée 4), « Retirer du disque · libère
     * X Go » (C66 3 B, Hugo, 18 Nov 2026 at 12:55): one confirmation that
     * lists each chosen file with its size, then Electron deletes the files
     * and their rows; one message says what went and what stayed, and why.
     */
    removeFromDisk(items: readonly DownloadItem[]): void {
        const chosen = items.filter(
            (item, index) =>
                !this.pendingIds().has(item.id) &&
                items.findIndex((other) => other.id === item.id) === index
        );
        if (chosen.length === 0) {
            return;
        }
        this.matDialog
            .open<
                DownloadDiskRemovalDialogComponent,
                DiskRemovalDialogData,
                boolean
            >(DownloadDiskRemovalDialogComponent, {
                ...dialogSize('md'),
                data: diskRemovalDialogData(chosen, this.translate),
            })
            .afterClosed()
            .pipe(take(1))
            .subscribe((confirmed) => {
                if (confirmed === true) void this.performRemoveFromDisk(chosen);
            });
    }

    private performRemoveFromDisk(
        items: readonly DownloadItem[]
    ): Promise<void> {
        return this.withAllPending(items, async (ids) => {
            this.leavingIds.update((leaving) => new Set([...leaving, ...ids]));
            const result = await this.fileDeletion.deleteFiles(ids);
            // The list is read again first: a file gone never shows once more.
            void this.downloads.loadDownloads().then(() => {
                this.leavingIds.update((leaving) => {
                    const next = new Set(leaving);
                    for (const id of ids) next.delete(id);
                    return next;
                });
            });
            if (!result.success) {
                this.showActionError(result.error);
                return;
            }
            const message = diskRemovalMessage(result, this.translate);
            if (message) {
                const kept = result.results.some((entry) => !entry.deleted);
                this.snackBar.open(message, undefined, {
                    duration: kept ? 8000 : 4000,
                });
            }
        });
    }

    /** Work on several files at once: each is busy until it ends. */
    async withAllPending(
        items: readonly DownloadItem[],
        work: (ids: number[]) => Promise<void>
    ): Promise<void> {
        // A file taken by another action since it was chosen stays out.
        const ids = [...new Set(items.map((item) => item.id))].filter(
            (id) => !this.pendingIds().has(id)
        );
        if (ids.length === 0) {
            return;
        }
        this.pendingIds.update((pending) => {
            const next = new Set(pending);
            for (const id of ids) next.add(id);
            return next;
        });
        try {
            await work(ids);
        } finally {
            this.pendingIds.update((pending) => {
                const next = new Set(pending);
                for (const id of ids) next.delete(id);
                return next;
            });
        }
    }

    showActionError(error?: string): void {
        const base = this.translate.instant('DOWNLOADS.ACTION_FAILED');
        this.snackBar.open(error ? `${base}: ${error}` : base, undefined, {
            duration: 4000,
        });
    }

    showMessage(key: string, duration: number): void {
        this.snackBar.open(this.translate.instant(key), undefined, {
            duration,
        });
    }

    /**
     * A row that leaves the list: a download that never finished
     * (`REMOVE_PARTIAL_DIALOG`), or a finished one whose file is already
     * gone (`REMOVE_COMPLETED_DIALOG`) — never a file still on the disk.
     */
    private confirmRemove(item: DownloadItem): void {
        const dialogKey =
            item.status === 'completed'
                ? 'DOWNLOADS.REMOVE_COMPLETED_DIALOG'
                : 'DOWNLOADS.REMOVE_PARTIAL_DIALOG';
        this.dialogs.openConfirmDialog({
            title: this.translate.instant(`${dialogKey}.TITLE`),
            message: this.translate.instant(`${dialogKey}.MESSAGE`),
            confirmLabel: this.translate.instant(
                'DOWNLOADS.REMOVE_FROM_MANAGER'
            ),
            tone: 'destructive',
            onConfirm: () =>
                this.withPending(item.id, () =>
                    this.downloads.removeDownload(item.id)
                ),
        });
    }

    private async performClearFinished(
        scopePlaylistId?: string
    ): Promise<void> {
        if (this.isClearing()) {
            return;
        }
        this.isClearing.set(true);
        try {
            const result = await this.downloads.clearCompleted(scopePlaylistId);
            if (!result.success) {
                if (result.recoveryPath) this.showRecovery(result.recoveryPath);
                else this.showActionError();
            }
        } catch (error) {
            this.showActionError(
                error instanceof Error ? error.message : String(error)
            );
        } finally {
            this.isClearing.set(false);
        }
    }

    private async runFileAction(
        type: DownloadFileActionType,
        item: DownloadItem
    ): Promise<DownloadActionResult> {
        const filePath = item.filePath;
        if (!filePath) {
            this.showMessage('DOWNLOADS.FILE_NOT_FOUND', 3000);
            return 'file-missing';
        }
        return this.withPending(
            item.id,
            () => {
                if (type === 'reveal')
                    return this.downloads.revealFile(filePath);
                return type === 'play' && this.player && playsInApp(filePath)
                    ? this.player.play(item)
                    : this.downloads.playDownload(filePath);
            },
            async (error) => {
                if (error === 'File not found') {
                    await this.downloads.loadDownloads();
                }
                this.showFileActionError(error);
            },
            (error) => (error === 'File not found' ? 'file-missing' : 'failed')
        );
    }

    private async copyUrl(item: DownloadItem): Promise<DownloadActionResult> {
        return this.withPending(
            item.id,
            async () => {
                try {
                    await copyTextToClipboard(item.url);
                    this.showMessage('DOWNLOADS.URL_COPIED', 2000);
                    return { success: true };
                } catch {
                    return { success: false };
                }
            },
            () => this.showMessage('DOWNLOADS.URL_COPY_FAILED', 3000)
        );
    }

    private async withPending(
        itemId: number,
        operation: () => Promise<DownloadOperationResult>,
        onFailure: (error?: string) => void | Promise<void> = (error) =>
            this.showActionError(error),
        failureResult: (error?: string) => DownloadActionResult = () => 'failed'
    ): Promise<DownloadActionResult> {
        if (this.pendingIds().has(itemId)) {
            return 'ignored';
        }
        this.pendingIds.update((ids) => new Set(ids).add(itemId));
        try {
            let failure: string | undefined;
            let failed = false;
            try {
                const result = await operation();
                if (result.recoveryPath) {
                    this.showRecovery(result.recoveryPath);
                    return 'failed';
                }
                failed = !result.success;
                failure = result.error;
            } catch (error) {
                failed = true;
                failure =
                    error instanceof Error ? error.message : String(error);
            }
            if (failed) {
                try {
                    await onFailure(failure);
                } catch (error) {
                    this.showActionError(
                        error instanceof Error ? error.message : String(error)
                    );
                }
                return failureResult(failure);
            }
            return 'success';
        } finally {
            this.pendingIds.update((ids) => {
                const next = new Set(ids);
                next.delete(itemId);
                return next;
            });
        }
    }

    private showRecovery(path: string): void {
        this.dialogs.openConfirmDialog({
            title: this.translate.instant('DOWNLOADS.RECOVERY.TITLE'),
            keepOpenOnConfirm: true,
            cancelLabel: this.translate.instant('CLOSE'),
            width: '600px',
            message: this.translate.instant('DOWNLOADS.RECOVERY.MESSAGE', {
                path,
            }),
            confirmLabel: this.translate.instant(
                'DOWNLOADS.RECOVERY.COPY_PATH'
            ),
            onConfirm: async () => {
                try {
                    await copyTextToClipboard(path);
                } catch {
                    this.showActionError();
                }
            },
        });
    }

    private showFileActionError(error?: string): void {
        this.showMessage(
            error === 'File not found'
                ? 'DOWNLOADS.FILE_NOT_FOUND'
                : 'DOWNLOADS.FILE_ACTION_ERROR',
            3000
        );
    }
}
