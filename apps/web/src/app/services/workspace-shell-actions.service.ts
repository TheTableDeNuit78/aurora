import { inject, Injectable, Injector, Provider } from '@angular/core';
import type { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { PORTAL_SHELL_ACTIONS } from '@iptvnator/portal/shared/util/tokens';
import { LazyMatDialog } from '@iptvnator/ui/components/lazy-dialog';
import { dialogSize } from '@iptvnator/ui/components/dialog-size';
import {
    WORKSPACE_SHELL_ACTIONS,
    WorkspaceAccountInfoData,
    WorkspaceBackupRestoreResult,
    WorkspacePlaylistType,
    WorkspaceShellActions,
    WorkspaceStalkerAccountInfoData,
} from '@iptvnator/workspace/shell/util';

/**
 * Created with the app (the shell's keyboard shortcuts reach it from the
 * root), so every dialog it opens, and Material's dialog service itself,
 * is imported on first use.
 */
@Injectable({ providedIn: 'root' })
export class AppWorkspaceShellActionsService implements WorkspaceShellActions {
    private readonly lazyDialog = inject(LazyMatDialog);
    private readonly router = inject(Router);
    private readonly injector = inject(Injector);

    /**
     * 3B-SAUVEGARDE-FICHIER: a backup file dropped on the workspace; the
     * restore (the backup service and its stores) loads with the first one.
     */
    async restoreBackupFile(file: File): Promise<WorkspaceBackupRestoreResult> {
        const { restoreDroppedBackup } =
            await import('../settings/backup-file-import');
        return restoreDroppedBackup(this.injector, file);
    }

    openAddPlaylistDialog(type?: WorkspacePlaylistType): void {
        this.openDialog(
            import('@iptvnator/playlist/import/feature'),
            (dialog, { AddPlaylistDialogComponent }) => {
                dialog.open(AddPlaylistDialogComponent, {
                    // The method-card grid collapses through its own
                    // breakpoints inside the large preset.
                    ...dialogSize('lg'),
                    data: type ? { type } : {},
                });
            }
        );
    }

    openGlobalRecent(): void {
        void this.router.navigate(['/workspace/global-recent']);
    }

    openAccountInfo(data: WorkspaceAccountInfoData): void {
        this.openDialog(
            import('@iptvnator/portal/xtream/feature'),
            (dialog, { AccountInfoComponent }) => {
                dialog.open(AccountInfoComponent, {
                    width: '960px',
                    maxWidth: 'calc(100vw - 32px)',
                    maxHeight: '90vh',
                    data,
                });
            }
        );
    }

    openStalkerAccountInfo(data: WorkspaceStalkerAccountInfoData): void {
        this.openDialog(
            import('@iptvnator/portal/stalker/feature'),
            (dialog, { StalkerAccountInfoComponent }) => {
                dialog.open(StalkerAccountInfoComponent, {
                    width: '960px',
                    maxWidth: 'calc(100vw - 32px)',
                    maxHeight: '90vh',
                    data,
                });
            }
        );
    }

    /** Opens once both the dialog service and the component's chunk are in. */
    private openDialog<T>(
        load: Promise<T>,
        open: (dialog: MatDialog, module: T) => void
    ): void {
        void Promise.all([this.lazyDialog.resolve(), load]).then(
            ([dialog, module]) => open(dialog, module)
        );
    }
}

export function provideWorkspaceShellActions(): Provider[] {
    return [
        AppWorkspaceShellActionsService,
        {
            provide: WORKSPACE_SHELL_ACTIONS,
            useExisting: AppWorkspaceShellActionsService,
        },
        {
            provide: PORTAL_SHELL_ACTIONS,
            useExisting: AppWorkspaceShellActionsService,
        },
    ];
}
