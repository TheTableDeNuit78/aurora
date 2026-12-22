import { EnvironmentInjector, Injector } from '@angular/core';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { filter, firstValueFrom, take, timeout } from 'rxjs';
import { PlaylistActions, selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    PlaylistsService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    PlaylistBackupImportSummary,
    PlaylistBackupService,
} from '@iptvnator/services/playlist-backup';
import { PLAYLIST_BACKUP_KIND } from '@iptvnator/shared/interfaces';
import { getPlaylistLink } from '@iptvnator/workspace/dashboard/data-access';
import type { WorkspaceBackupRestoreResult } from '@iptvnator/workspace/shell/util';
import { favoritesProfileUsed } from '../services/favorites-consent';
import { loadFavoritesRuntime } from '../services/favorites-sync.providers';
import { historyProfileUsed } from '../services/history-consent';
import { loadHistoryRuntime } from '../services/history-sync.providers';

/** How long the restored sources may take to reach the store before Aurora gives up opening one. */
export const RESTORED_SOURCES_WAIT_MS = 15_000;

/**
 * The whole restore of a backup file's text: sources, logins, favorites,
 * history and settings, then the source list reloaded. Settings → Backup and
 * data and a file dropped on the workspace both take a backup back here.
 */
export async function importBackupText(
    injector: Injector,
    json: string
): Promise<PlaylistBackupImportSummary> {
    const environment = injector.get(EnvironmentInjector);
    const restoreFavorites = favoritesProfileUsed()
        ? (await loadFavoritesRuntime(environment)).backupRestorer()
        : undefined;
    const restoreHistory = historyProfileUsed()
        ? (await loadHistoryRuntime(environment)).backupRestorer()
        : undefined;
    const summary = await injector
        .get(PlaylistBackupService)
        .importBackup(json, async (sourceId, entry) => {
            await restoreFavorites?.(sourceId, entry);
            await restoreHistory?.(sourceId, entry);
        });
    injector.get(XtreamStore, null)?.reconcilePendingRestoreBlock();

    if (summary.imported > 0 || summary.merged > 0 || summary.failed > 0) {
        const store = injector.get(Store);
        store.dispatch(PlaylistActions.removeAllPlaylists());
        store.dispatch(PlaylistActions.loadPlaylists());
    }
    return summary;
}

/**
 * 3B-SAUVEGARDE-FICHIER (Hugo, 1 Dec 2026 at 13:06: « quand je reset mon PC
 * et que je remets l'application, j'ai plus qu'à déposer ce fichier, ça se
 * connecte automatiquement »): the backup file dropped on the workspace is
 * taken back; on a fresh install (no source before it), the first source it
 * brought back opens, so the account connects with its restored login.
 */
export async function restoreDroppedBackup(
    injector: Injector,
    file: File
): Promise<WorkspaceBackupRestoreResult> {
    let json: string;
    try {
        json = await file.text();
    } catch {
        return { ok: false, reason: 'read-error' };
    }
    if (!isBackupManifest(json)) return { ok: false, reason: 'not-backup' };

    const freshInstall = await hasNoSource(injector);
    let summary: PlaylistBackupImportSummary;
    try {
        summary = await importBackupText(injector, json);
    } catch {
        return { ok: false, reason: 'restore-failed' };
    }

    const restored = summary.imported + summary.merged;
    if (restored === 0 && summary.failed > 0) {
        return { ok: false, reason: 'restore-failed' };
    }
    if (freshInstall && restored > 0) await openRestoredSource(injector);
    return { ok: true, restored, failed: summary.failed };
}

/**
 * No source saved yet — a fresh install, or every account deleted: a restore
 * then opens what it brought back. Unknown (the list unreadable) counts as
 * sources there, so nothing moves.
 */
export async function hasNoSource(injector: Injector): Promise<boolean> {
    try {
        const sources = await firstValueFrom(
            injector.get(PlaylistsService).getAllData()
        );
        return sources.length === 0;
    } catch {
        return false;
    }
}

function isBackupManifest(json: string): boolean {
    try {
        const parsed: unknown = JSON.parse(json);
        return (
            typeof parsed === 'object' &&
            parsed !== null &&
            (parsed as { kind?: unknown }).kind === PLAYLIST_BACKUP_KIND
        );
    } catch {
        return false;
    }
}

/**
 * Hugo, 3 Dec 2026 at 19:25: « quand j'importe ma save il remet mon compte
 * mais je n'ai pas les vitrines ect et quand je suis aller sur compte j'ai eu
 * l'ecran de chargement de compte alors quil doit se faire direct quand je
 * met ma save ». A backup brings back an account's login, not its catalog:
 * the catalog is imported on the account's page. So, once the reloaded list
 * has it, the first Xtream account restored opens at once — its import
 * starts with the restore, and the dashboard's showcases fill from it —;
 * without one, the first source as the app lists it.
 *
 * `onlyToPrepare` (Settings → Backup and data): Settings is left only for an
 * Xtream account whose catalog the app stores and must import (the PC app);
 * elsewhere — the browser, the phone, an M3U list alone — nothing is to
 * prepare, and the restore's summary stays on screen.
 */
export async function openRestoredSource(
    injector: Injector,
    options: { readonly onlyToPrepare?: boolean } = {}
): Promise<void> {
    if (
        options.onlyToPrepare &&
        !injector.get(RuntimeCapabilitiesService).supportsXtreamSqliteDataSource
    )
        return;
    try {
        const sources = await firstValueFrom(
            injector
                .get(Store)
                .select(selectAllPlaylistsMeta)
                .pipe(
                    filter((list) => list.length > 0),
                    take(1),
                    timeout({ first: RESTORED_SOURCES_WAIT_MS })
                )
        );
        const xtream = sources.find((source) => Boolean(source.serverUrl));
        if (options.onlyToPrepare && !xtream) return;
        await injector
            .get(Router)
            .navigate(getPlaylistLink(xtream ?? sources[0]));
    } catch {
        // The sources are back either way: they show on the dashboard.
    }
}
