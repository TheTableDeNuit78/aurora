import { inject, Injectable, Injector, Provider, Type } from '@angular/core';
import type { MatDialog } from '@angular/material/dialog';
import { PORTAL_SHELL_ACTIONS } from '@iptvnator/portal/shared/util/tokens';
import { LazyMatDialog } from '@iptvnator/ui/components/lazy-dialog';
import { dialogSize } from '@iptvnator/ui/components/dialog-size';
import {
    WORKSPACE_SHELL_ACTIONS,
    WorkspaceBackupRestoreResult,
    WorkspacePlaylistType,
    WorkspaceShellActions,
} from '@iptvnator/workspace/shell/util';

/**
 * « Add an account », then the dialog of the kind chosen: one veil to the eye
 * (styles.scss). The first's holds until the second opens, whose own is there
 * from its first image: the page never shows between the two.
 */
const VEIL_HOLDS = {
    backdropClass: ['cdk-overlay-dark-backdrop', 'app-dialog-veil-holds'],
};
const VEIL_FOLLOWS = {
    backdropClass: ['cdk-overlay-dark-backdrop', 'app-dialog-veil-follows'],
};

/**
 * Named by the app's providers (`provideWorkspaceShellActions`), so it sits
 * in the first bundle: every dialog it opens, and Material's dialog service
 * itself, is imported on first use.
 */
@Injectable({ providedIn: 'root' })
export class AppWorkspaceShellActionsService implements WorkspaceShellActions {
    private readonly lazyDialog = inject(LazyMatDialog);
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

    /**
     * An account, or nothing said: our own screen, the welcome in a box
     * (3R-AJOUTER-COMPTE-NOTRE-ECRAN-F5). IPTVnator's dialog keeps what ours
     * does not do, and takes over when ours closes on one of those.
     */
    openAddPlaylistDialog(type?: WorkspacePlaylistType): void {
        if (type && type !== 'xtream') {
            this.openImportDialog(type);
            return;
        }
        this.openDialog(
            import('@iptvnator/playlist/import/feature'),
            (dialog, feature) => {
                dialog
                    .open<unknown, unknown, WorkspacePlaylistType>(
                        feature.AddAccountDialogComponent,
                        // Wider than the large preset: the welcome's two
                        // columns, the form and its checks.
                        {
                            ...dialogSize('lg'),
                            ...VEIL_HOLDS,
                            width: '1040px',
                        }
                    )
                    .afterClosed()
                    .subscribe((chosen) => {
                        if (!chosen) return;
                        // In the very task that closes ours: no image falls
                        // between the two veils.
                        this.showImportDialog(
                            dialog,
                            feature.AddPlaylistDialogComponent,
                            { type: chosen },
                            VEIL_FOLLOWS
                        );
                    });
            }
        );
    }

    /**
     * « Partager » of the phone (`phone-shared-list.ts`): the same dialog,
     * filled in. Nothing is added before the user's own click there.
     */
    openSharedSource(shared: { text: string } | { file: File }): void {
        this.openImportDialog('text' in shared ? 'auto' : 'file', shared);
    }

    private openImportDialog(
        type: WorkspacePlaylistType,
        shared: { text?: string; file?: File } = {}
    ): void {
        this.openDialog(
            import('@iptvnator/playlist/import/feature'),
            (dialog, { AddPlaylistDialogComponent }) =>
                this.showImportDialog(dialog, AddPlaylistDialogComponent, {
                    type,
                    ...shared,
                })
        );
    }

    private showImportDialog(
        dialog: MatDialog,
        component: Type<unknown>,
        data: { type: WorkspacePlaylistType; text?: string; file?: File },
        veil: { backdropClass?: string[] } = {}
    ): void {
        dialog.open(component, {
            // The method-card grid collapses through its own breakpoints
            // inside the large preset.
            ...dialogSize('lg'),
            ...veil,
            data,
        });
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
