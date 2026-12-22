import { InjectionToken } from '@angular/core';
import type {
    StalkerAccountInfoDialogData,
    XtreamAccountInfoDialogData,
} from '@iptvnator/shared/interfaces';

export type WorkspacePlaylistType =
    | 'xtream'
    | 'url'
    | 'text'
    | 'file'
    | 'stalker'
    | 'auto';
export type PlaylistCategory = 'm3u' | 'xtream' | 'stalker';
export type M3uSubType = 'url' | 'file' | 'text';

export type WorkspaceAccountInfoData = XtreamAccountInfoDialogData;
export type WorkspaceStalkerAccountInfoData = StalkerAccountInfoDialogData;

/**
 * What an Aurora backup file dropped on the workspace did
 * (3B-SAUVEGARDE-FICHIER): `restored` counts the sources taken back,
 * `failed` the ones the file could not bring back.
 */
export type WorkspaceBackupRestoreResult =
    | { ok: true; restored: number; failed: number }
    | { ok: false; reason: 'not-backup' | 'read-error' | 'restore-failed' };

export interface WorkspaceShellActions {
    openAddPlaylistDialog(type?: WorkspacePlaylistType): void;
    openGlobalRecent(): void;
    openAccountInfo(data: WorkspaceAccountInfoData): void;
    openStalkerAccountInfo(data: WorkspaceStalkerAccountInfoData): void;
    /**
     * Takes a backup file back, as Settings → Backup and data does, then,
     * on a fresh install, opens the first source it brought back. Optional:
     * without it, a dropped file is only ever a playlist.
     */
    restoreBackupFile?(file: File): Promise<WorkspaceBackupRestoreResult>;
}

export const WORKSPACE_SHELL_ACTIONS =
    new InjectionToken<WorkspaceShellActions>('WORKSPACE_SHELL_ACTIONS');
