import { EnvironmentInjector } from '@angular/core';
import {
    PlaylistBackupService,
    type PlaylistBackupExportPayload,
} from '@iptvnator/services/playlist-backup';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { PhoneFirebaseService } from '../phone-firebase/phone-firebase.service';
import { activityEnabled } from '../services/activity-consent';
import { loadActivityRuntime } from '../services/activity-sync.providers';
import { favoritesProfileUsed } from '../services/favorites-consent';
import { loadFavoritesRuntime } from '../services/favorites-sync.providers';
import { historyProfileUsed } from '../services/history-consent';
import { loadHistoryRuntime } from '../services/history-sync.providers';

/**
 * Everything this device holds, as a backup file: the accounts, the settings,
 * and the resumes, favourites and history of the profile shared with the PC
 * when there is one. For Settings → « Exporter » and for the phone, which
 * joins it with Hugo's Firebase backup (`phone-firebase.ts`).
 */
export function exportAppBackup(
    environment: EnvironmentInjector
): Promise<PlaylistBackupExportPayload> {
    return environment.get(PlaylistBackupService).exportBackup(
        async (sourceId, local) =>
            activityEnabled()
                ? (await loadActivityRuntime(environment)).exportPositions(
                      sourceId,
                      local
                  )
                : local,
        async (playlist, entry) => {
            const favorites = favoritesProfileUsed()
                ? await (
                      await loadFavoritesRuntime(environment)
                  ).exportFavorites(playlist, entry)
                : entry;
            return historyProfileUsed()
                ? (await loadHistoryRuntime(environment)).exportHistory(
                      playlist,
                      favorites
                  )
                : favorites;
        },
        phoneApp()
            ? () => environment.get(PhoneFirebaseService).connectionForFile()
            : undefined
    );
}
