import { EnvironmentInjector, Injector } from '@angular/core';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { filter, firstValueFrom, take, timeout } from 'rxjs';
import { PlaylistActions, selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    PlaylistsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import {
    PlaylistBackupImportSummary,
    PlaylistBackupService,
} from '@iptvnator/services/playlist-backup';
import {
    Language,
    normalizeAppLanguage,
    phoneApp,
    PLAYLIST_BACKUP_KIND,
} from '@iptvnator/shared/interfaces';
import { getPlaylistLink } from '@iptvnator/workspace/dashboard/data-access';
import type { WorkspaceBackupRestoreResult } from '@iptvnator/workspace/shell/util';
import { AppDateLocaleService } from '../app-date-locales';
import { PhoneFirebaseService } from '../phone-firebase/phone-firebase.service';
import { favoritesProfileUsed } from '../services/favorites-consent';
import { loadFavoritesRuntime } from '../services/favorites-sync.providers';
import { historyProfileUsed } from '../services/history-consent';
import { loadHistoryRuntime } from '../services/history-sync.providers';

/** How long the restored sources may take to reach the store before Aurora gives up opening one. */
export const RESTORED_SOURCES_WAIT_MS = 15_000;

/** How long a restore waits for the language it brought back to show. */
const RESTORED_LANGUAGE_WAIT_MS = 3_000;

/**
 * Settles once the restore last started has ended, whether it succeeded or
 * failed; it never rejects. Settings and a file dropped on the workspace each
 * guard only themselves: without turns, two restores crossing would each
 * compare the language with the one shown before the other switched it, and
 * leave the screen in one language, Settings' list in another.
 */
let restoreTail: Promise<void> = Promise.resolve();

/**
 * The whole restore of a backup file's text: sources, logins, favorites,
 * history and settings, then the source list reloaded, in turns: a restore
 * starts only once the one before it ended — its language switch included,
 * waited for 3 s at most (a switch still running after that loses to a later
 * one: the language asked last wins) — and one that fails still lets the
 * next one start. Settings → Backup and data and a file dropped on the
 * workspace take a backup back through restoreBackupText, which shares these
 * turns; no screen calls importBackupText itself, its tests do.
 */
export function importBackupText(
    injector: Injector,
    json: string
): Promise<PlaylistBackupImportSummary> {
    return inTurn(() => runBackupImport(injector, json));
}

/**
 * A restore, and whether the app had no source when its turn came (false
 * when the source list could not be read).
 */
export interface BackupTextRestore {
    freshInstall: boolean;
    summary: PlaylistBackupImportSummary;
}

/**
 * importBackupText, the fresh install read in the same turn: a restore
 * crossing another one on an empty app sees the sources the first one
 * brought back, so only the first opens its source.
 *
 * `inPlace` (the phone's Firebase backup, 4.65): under an open page, the
 * account it shows is never taken out of the list, not even for a moment.
 */
export function restoreBackupText(
    injector: Injector,
    json: string,
    options: { readonly inPlace?: boolean } = {}
): Promise<BackupTextRestore> {
    return inTurn(async () => {
        const freshInstall = await hasNoSource(injector);
        const summary = await runBackupImport(injector, json, options.inPlace);
        return { freshInstall, summary };
    });
}

function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const restore = restoreTail.then(run);
    restoreTail = restore.then(
        () => undefined,
        () => undefined
    );
    return restore;
}

async function runBackupImport(
    injector: Injector,
    json: string,
    inPlace = false
): Promise<PlaylistBackupImportSummary> {
    const environment = injector.get(EnvironmentInjector);
    const restoreFavorites = favoritesProfileUsed()
        ? (await loadFavoritesRuntime(environment)).backupRestorer()
        : undefined;
    const restoreHistory = historyProfileUsed()
        ? (await loadHistoryRuntime(environment)).backupRestorer()
        : undefined;
    const languageBefore = storedLanguage(injector);
    const summary = await injector.get(PlaylistBackupService).importBackup(
        json,
        async (sourceId, entry) => {
            await restoreFavorites?.(sourceId, entry);
            await restoreHistory?.(sourceId, entry);
        },
        phoneApp()
            ? (value) => injector.get(PhoneFirebaseService).takeFromFile(value)
            : undefined
    );
    injector.get(XtreamStore, null)?.reconcilePendingRestoreBlock();

    if (summary.imported > 0 || summary.merged > 0 || summary.failed > 0) {
        const store = injector.get(Store);
        if (inPlace) store.dispatch(PlaylistActions.loadSharedPlaylists());
        else {
            store.dispatch(PlaylistActions.removeAllPlaylists());
            store.dispatch(PlaylistActions.loadPlaylists());
        }
    }
    await showRestoredLanguage(injector, languageBefore);
    return summary;
}

/**
 * The language the settings store holds: the one on screen before a
 * restore (the Settings form applies a language only once saved), the
 * file's own right after it, until the switch shows it.
 */
function storedLanguage(injector: Injector): Language {
    return normalizeAppLanguage(
        injector.get(SettingsStore).getSettings().language
    );
}

/**
 * 3R-SAUVEGARDE-LANGUE-TOUT-DE-SUITE (Hugo, 7 Dec 2026 at 03:14: « 6. Oui »):
 * the language a backup brought back shows at once, not at the next start —
 * awaited, so a text read right after the restore is in it; for 3 s at most:
 * past that (the browser app on a stalling network), the restore gives its
 * result and the switch goes on by itself. The screen follows the settings
 * store, which the backup service writes before the sources: even
 * when no source came back, Settings' list and the next start already hold the
 * file's language. The language the store already held (the one shown,
 * unless an earlier switch could not happen), or a file with none (the
 * store keeps its own), switches nothing; a refused file throws before the
 * settings are written, and before this. An import whose settings write
 * fails throws too, before this: the screen keeps its language, and the
 * settings store puts the saved one back in memory itself
 * (3R-SAUVEGARDE-LANGUE-ECRITURE-RATEE). A switch that cannot happen (a
 * translation file that fails to load: the switch keeps the previous
 * language and ends; or no language service) leaves the restore done: the
 * language then shows at the next start.
 */
async function showRestoredLanguage(
    injector: Injector,
    before: Language
): Promise<void> {
    const restored = storedLanguage(injector);
    if (restored === before) return;
    let wait: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            injector.get(AppDateLocaleService).use(restored),
            new Promise<void>((resolve) => {
                wait = setTimeout(resolve, RESTORED_LANGUAGE_WAIT_MS);
            }),
        ]);
    } catch {
        // No language service, or a switch that threw: the restore is done
        // either way.
    } finally {
        clearTimeout(wait);
    }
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

    let restore: BackupTextRestore;
    try {
        restore = await restoreBackupText(injector, json);
    } catch {
        return { ok: false, reason: 'restore-failed' };
    }
    const { freshInstall, summary } = restore;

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
async function hasNoSource(injector: Injector): Promise<boolean> {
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
        // C536 A: a Live-only account opens on Live, not on an empty Movies
        // page (its first enabled section, where the selection applies).
        await injector.get(Router).navigate(
            getPlaylistLink(xtream ?? sources[0], {
                contentSelection: injector.get(RuntimeCapabilitiesService)
                    .supportsXtreamSqliteDataSource,
            })
        );
    } catch {
        // The sources are back either way: they show on the dashboard.
    }
}
