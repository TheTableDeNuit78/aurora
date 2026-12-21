import {
    DestroyRef,
    Directive,
    ElementRef,
    HostListener,
    OnInit,
    inject,
    signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslateService } from '@ngx-translate/core';
import { PlaylistFileImportService } from '@iptvnator/playlist/shared/util';
import {
    WORKSPACE_SHELL_ACTIONS,
    type WorkspaceBackupRestoreResult,
} from '@iptvnator/workspace/shell/util';
import { fromEvent, merge } from 'rxjs';
import type {
    PlaylistDropOverlayState,
    PlaylistDropRejection,
} from './playlist-drop-overlay.component';

const REJECTED_DISMISS_MS = 1800;

type BackupRestorer = (file: File) => Promise<WorkspaceBackupRestoreResult>;

/** The backup Settings → Backup and data exports: `aurora-sauvegarde-<day>.json`. */
const isBackupFileName = (name: string): boolean =>
    name.trim().toLowerCase().endsWith('.json');

@Directive({
    selector: '[appPlaylistDropZone]',
    exportAs: 'playlistDropZone',
})
export class PlaylistDropZoneDirective implements OnInit {
    private readonly host = inject(ElementRef<HTMLElement>);
    private readonly destroyRef = inject(DestroyRef);
    private readonly importService = inject(PlaylistFileImportService);
    private readonly snackBar = inject(MatSnackBar);
    private readonly translate = inject(TranslateService);
    private readonly shellActions = inject(WORKSPACE_SHELL_ACTIONS, {
        optional: true,
    });

    private rejectionTimer: ReturnType<typeof setTimeout> | null = null;
    /**
     * The page hears no mouse while a file is held over it: the first move
     * says nothing is held any more, whatever end of the drag was lost.
     */
    private readonly onMouseBack = (): void => {
        if (this.overlayState().kind === 'dragging') {
            this.overlayState.set({ kind: 'idle' });
        }
    };

    readonly overlayState = signal<PlaylistDropOverlayState>({ kind: 'idle' });

    ngOnInit(): void {
        this.destroyRef.onDestroy(() =>
            window.removeEventListener('pointermove', this.onMouseBack)
        );
        merge(
            fromEvent<KeyboardEvent>(window, 'keydown'),
            fromEvent(window, 'blur')
        )
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((event) => {
                if (event instanceof KeyboardEvent && event.key !== 'Escape') {
                    return;
                }
                this.resetState();
            });
    }

    @HostListener('dragenter', ['$event'])
    onDragEnter(event: DragEvent): void {
        if (!this.isFileDrag(event)) return;
        event.preventDefault();
        this.showDragging(event);
    }

    @HostListener('dragover', ['$event'])
    onDragOver(event: DragEvent): void {
        if (!this.isFileDrag(event)) return;
        event.preventDefault();
        if (event.dataTransfer) {
            event.dataTransfer.dropEffect = 'copy';
        }
        if (this.overlayState().kind === 'idle') this.showDragging(event);
    }

    /**
     * Where the file goes, never a count of the enters and leaves: an element
     * the page removes under the file takes its leave with it, the count never
     * came back to zero, and the box stayed (3R-DEPOT-FICHIER-BOITE-RESTE-F4;
     * Hugo, 20 Dec 2026).
     */
    @HostListener('dragleave', ['$event'])
    onDragLeave(event: DragEvent): void {
        if (!this.isFileDrag(event)) return;
        const towards = event.relatedTarget;
        if (
            towards instanceof Node &&
            this.host.nativeElement.contains(towards)
        ) {
            return;
        }
        if (this.overlayState().kind === 'dragging') {
            this.overlayState.set({ kind: 'idle' });
        }
    }

    @HostListener('drop', ['$event'])
    async onDrop(event: DragEvent): Promise<void> {
        if (!this.isFileDrag(event)) return;
        event.preventDefault();
        // One backup at a time: a file dropped mid-restore is ignored.
        if (this.overlayState().kind === 'restoring') return;

        const file = event.dataTransfer?.files?.[0];
        if (!file) {
            this.overlayState.set({ kind: 'idle' });
            return;
        }

        const restore = this.backupRestorer();
        if (restore && isBackupFileName(file.name)) {
            await this.restoreBackup(file, restore);
            return;
        }

        const result = await this.importService.importFile(file);
        if (result.ok === true) {
            this.overlayState.set({ kind: 'idle' });
            this.snackBar.open(
                this.translate.instant(
                    'WORKSPACE.SHELL.DROP_IMPORT_SUCCESS',
                    { title: result.title }
                ),
                undefined,
                { duration: 3000 }
            );
            return;
        }

        this.flashRejection(result.reason);
    }

    /**
     * 3B-SAUVEGARDE-FICHIER: the same restore as Settings → Backup and data;
     * the overlay says so until it ends, whatever Escape or a lost focus do.
     */
    private async restoreBackup(
        file: File,
        restore: BackupRestorer
    ): Promise<void> {
        this.clearRejectionTimer();
        this.overlayState.set({ kind: 'restoring' });
        let result: WorkspaceBackupRestoreResult;
        try {
            result = await restore(file);
        } catch {
            // Never the error's text: it may quote the file.
            result = { ok: false, reason: 'restore-failed' };
        }

        if (result.ok === false) {
            this.flashRejection(result.reason);
            return;
        }

        this.overlayState.set({ kind: 'idle' });
        const partial = result.failed > 0;
        this.snackBar.open(
            this.translate.instant(
                partial
                    ? 'WORKSPACE.SHELL.DROP_BACKUP_PARTIAL'
                    : 'WORKSPACE.SHELL.DROP_BACKUP_RESTORED',
                { count: result.restored, failed: result.failed }
            ),
            undefined,
            { duration: partial ? 6000 : 4000 }
        );
    }

    private backupRestorer(): BackupRestorer | null {
        const actions = this.shellActions;
        if (!actions?.restoreBackupFile) return null;
        return actions.restoreBackupFile.bind(actions);
    }

    private showDragging(event: DragEvent): void {
        const kind = this.overlayState().kind;
        if (kind === 'rejected' || kind === 'restoring') return;
        this.overlayState.set({
            kind: 'dragging',
            backup: this.backupRestorer() !== null && this.dragsBackup(event),
        });
        window.addEventListener('pointermove', this.onMouseBack, {
            once: true,
        });
    }

    /** While dragging, only the type is known: a JSON file is the backup. */
    private dragsBackup(event: DragEvent): boolean {
        const item = Array.from(event.dataTransfer?.items ?? []).find(
            (entry) => entry.kind === 'file'
        );
        return item?.type === 'application/json';
    }

    private isFileDrag(event: DragEvent): boolean {
        const types = event.dataTransfer?.types;
        if (!types) return false;
        return Array.from(types).includes('Files');
    }

    private flashRejection(reason: PlaylistDropRejection): void {
        this.overlayState.set({ kind: 'rejected', reason });
        this.clearRejectionTimer();
        this.rejectionTimer = setTimeout(() => {
            this.overlayState.set({ kind: 'idle' });
            this.rejectionTimer = null;
        }, REJECTED_DISMISS_MS);
    }

    private resetState(): void {
        if (this.overlayState().kind === 'restoring') return;
        this.clearRejectionTimer();
        this.overlayState.set({ kind: 'idle' });
    }

    private clearRejectionTimer(): void {
        if (this.rejectionTimer !== null) {
            clearTimeout(this.rejectionTimer);
            this.rejectionTimer = null;
        }
    }
}
