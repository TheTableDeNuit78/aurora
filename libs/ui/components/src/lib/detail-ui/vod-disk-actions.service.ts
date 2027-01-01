import { computed, inject, Injectable, Signal, signal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
    DownloadFileDeletionService,
    downloadsOnPhone,
    DownloadsService,
    type DownloadItem,
} from '@iptvnator/services';
import {
    type ElectronDownloadFileSheetKeptReason,
    type ElectronDownloadFileSheetResult,
    playsInApp,
} from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import { dialogSize } from '../dialog-shell/dialog-size';
import { LazyMatDialog } from '../lazy-dialog/lazy-mat-dialog';
import type {
    DiskRemovalDialogComponent,
    DiskRemovalDialogData,
    DiskRemovalDialogResult,
} from './disk-removal-dialog.component';
import type { VodMoreMenuSection } from './vod-more-menu.model';

export const VOD_DISK_ACTION = {
    OpenOutside: 'disk-open-outside',
    Redownload: 'disk-redownload',
    Remove: 'disk-remove',
} as const;

/** The film a sheet shows: its provider id and its source. */
export interface VodDiskTarget {
    readonly vodId: number;
    readonly playlistId: string;
}

export interface VodDiskBindings {
    /** Null while the sheet has no film, or shows the provider's view only. */
    readonly target: Signal<VodDiskTarget | null>;
    /** The title the sheet shows; the download's own when absent or empty. */
    readonly title?: Signal<string>;
    /**
     * Idea 130: the sheet's own button plays the file in the app, so the
     * system's player has its row here.
     */
    readonly playsHere?: boolean;
}

/** Every key written out, so the i18n usage check sees each of them. */
const KEPT_REASON_KEYS: Readonly<
    Record<ElectronDownloadFileSheetKeptReason, string>
> = {
    'not-found': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.NOT_FOUND',
    'not-finished': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.NOT_FINISHED',
    busy: 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.BUSY',
    'not-media': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.NOT_MEDIA',
    'shared-path': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.SHARED_PATH',
    missing: 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.MISSING',
    'not-a-file': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.NOT_A_FILE',
    'size-unknown': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.SIZE_UNKNOWN',
    'size-changed': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.SIZE_CHANGED',
    'in-use': 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.IN_USE',
    timeout: 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.TIMEOUT',
    failed: 'DOWNLOADS.LIBRARY.DISK_RESULT.REASON.FAILED',
    'trash-refused': 'PORTALS.DETAIL.DISK.TRASH_REFUSED',
};

/** Long enough to read « … relance-le depuis Téléchargements ». */
const MESSAGE_MS = 6000;

/**
 * The film sheet's disk rows (S2-15, C118, Hugo, 24 Nov 2026: « F4 oui »,
 * « F5 oui »): « Retélécharger » and « Supprimer du disque », in the « ⋯ »
 * of both film sheets (Xtream, Stalker), only while the finished file is on
 * the disk — as the old sheet (MovieDetailPage.tsx:412-421). Each sheet
 * provides one, binds its film and adds `section()` to its menu.
 */
@Injectable()
export class VodDiskActionsService {
    private readonly downloads = inject(DownloadsService);
    private readonly files = inject(DownloadFileDeletionService);
    private readonly lazyDialog = inject(LazyMatDialog);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);
    private readonly bindings = signal<VodDiskBindings | null>(null);
    private readonly pending = signal(false);

    /** The dynamic import; a field so specs can substitute it. */
    loadDialog = () => import('./disk-removal-dialog.component');

    bind(bindings: VodDiskBindings): void {
        this.bindings.set(bindings);
    }

    /** The finished download of this film whose file is on the disk. */
    readonly onDisk = computed<(DownloadItem & { filePath: string }) | null>(
        () => {
            const target = this.bindings()?.target() ?? null;
            // Read so the rows follow every update the main broadcasts.
            this.downloads.downloads();
            if (!target || !this.downloads.isAvailable()) return null;
            const { vodId, playlistId } = target;
            if (!this.downloads.isDownloaded(vodId, playlistId, 'vod'))
                return null;
            const row = this.downloads.getDownloadByContent(
                vodId,
                playlistId,
                'vod'
            );
            return row?.filePath
                ? (row as DownloadItem & { filePath: string })
                : null;
        }
    );

    /** A third group of the « ⋯ », empty while no file is on the disk. */
    readonly section = computed<VodMoreMenuSection>(() => {
        const row = this.onDisk();
        if (!row) return { items: [] };
        // One disk action at a time: a second one would race the first.
        const busy = this.pending();
        const onPhone = downloadsOnPhone();
        const outside =
            !onPhone && this.bindings()?.playsHere && playsInApp(row.filePath);
        return {
            items: [
                ...(outside
                    ? [
                          {
                              id: VOD_DISK_ACTION.OpenOutside,
                              labelKey: 'DOWNLOADS.OPEN_IN_SYSTEM',
                              icon: 'open_in_new',
                              testId: 'vod-menu-open-outside',
                          },
                      ]
                    : []),
                {
                    id: VOD_DISK_ACTION.Redownload,
                    labelKey: 'PORTALS.DETAIL.DISK.REDOWNLOAD',
                    icon: 'refresh',
                    tooltipKey: 'PORTALS.DETAIL.DISK.REDOWNLOAD_HINT',
                    disabled: busy,
                    testId: 'vod-menu-redownload',
                },
                {
                    id: VOD_DISK_ACTION.Remove,
                    labelKey: 'PORTALS.DETAIL.DISK.REMOVE',
                    icon: 'delete_outline',
                    tone: 'danger',
                    tooltip: onPhone ? undefined : row.filePath,
                    disabled: busy,
                    testId: 'vod-menu-remove-from-disk',
                },
            ],
        };
    });

    /** Runs a disk row; false for a row that is not one of them. */
    async run(actionId: string): Promise<boolean> {
        if (actionId === VOD_DISK_ACTION.OpenOutside) {
            const row = this.onDisk();
            if (row) await this.downloads.playDownload(row.filePath);
            return true;
        }
        if (actionId === VOD_DISK_ACTION.Redownload) {
            await this.redownload();
            return true;
        }
        if (actionId === VOD_DISK_ACTION.Remove) {
            await this.remove();
            return true;
        }
        return false;
    }

    private async redownload(): Promise<void> {
        const row = this.onDisk();
        if (!row || this.pending()) return;
        await this.act(this.titleOf(row), () =>
            this.files.redownloadFile(row.id)
        );
    }

    private async remove(): Promise<void> {
        const row = this.onDisk();
        if (!row || this.pending()) return;
        const title = this.titleOf(row);
        const mode = await this.askMode({ title, path: row.filePath });
        if (!mode) return;
        await this.act(title, () => this.files.removeFile(row.id, mode));
    }

    private async askMode(
        data: DiskRemovalDialogData
    ): Promise<DiskRemovalDialogResult> {
        let dialog: Awaited<ReturnType<LazyMatDialog['resolve']>>;
        let dialogModule: Awaited<ReturnType<typeof this.loadDialog>>;
        try {
            [dialog, dialogModule] = await Promise.all([
                this.lazyDialog.resolve(),
                this.loadDialog(),
            ]);
        } catch (error) {
            console.error('Could not open the disk removal dialog:', error);
            return undefined;
        }
        const dialogRef = dialog.open<
            DiskRemovalDialogComponent,
            DiskRemovalDialogData,
            DiskRemovalDialogResult
        >(dialogModule.DiskRemovalDialogComponent, {
            ...dialogSize('md'),
            data,
        });
        return firstValueFrom(dialogRef.afterClosed(), {
            defaultValue: undefined,
        });
    }

    private async act(
        title: string,
        call: () => Promise<ElectronDownloadFileSheetResult>
    ): Promise<void> {
        this.pending.set(true);
        let result: ElectronDownloadFileSheetResult;
        try {
            result = await call();
        } finally {
            this.pending.set(false);
        }
        this.snackBar.open(this.message(result, title), undefined, {
            duration: MESSAGE_MS,
        });
    }

    /** What happened to the file, in a sentence that names the film. */
    message(result: ElectronDownloadFileSheetResult, title: string): string {
        switch (result.outcome) {
            case 'removed':
                return this.translate.instant(
                    result.mode === 'trash'
                        ? 'PORTALS.DETAIL.DISK.TRASHED'
                        : 'PORTALS.DETAIL.DISK.DELETED',
                    { title }
                );
            case 'requeued':
                return this.translate.instant('PORTALS.DETAIL.DISK.REQUEUED', {
                    title,
                });
            case 'requeue-failed':
                return this.translate.instant(
                    'PORTALS.DETAIL.DISK.REQUEUE_FAILED',
                    { title }
                );
            case 'kept':
                return this.translate.instant('PORTALS.DETAIL.DISK.KEPT', {
                    title,
                    reason: this.translate.instant(
                        KEPT_REASON_KEYS[result.reason]
                    ),
                });
            case 'unavailable':
                return this.translate.instant(
                    'PORTALS.DETAIL.DISK.UNAVAILABLE',
                    { title }
                );
        }
    }

    private titleOf(row: DownloadItem): string {
        return this.bindings()?.title?.().trim() || row.title;
    }
}
