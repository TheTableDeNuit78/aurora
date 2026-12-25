import { ipcMain } from 'electron';
import { normalizeStartupWindowMode } from '@iptvnator/shared/interfaces';
import { redactSensitiveData } from '@iptvnator/shared/logging';
import {
    FRENCH_CONTENT_ONLY,
    STARTUP_WINDOW_MODE,
    PORTAL_CONNECTIVITY_GUARD,
    WAIT_DURING_GAMES,
    store,
} from '../services/store.service';
import { setHostConnectivityGuardEnabled } from '../util/host-connectivity-guard';
import { setFrenchContentOnlySetting } from '../services/french-content-only-setting';
import { setWaitDuringGames } from '../services/game/game-mode';
import { forgetRetiredStoreKeys } from '../services/retired-store-keys';

export default class SettingsEvents {
    static bootstrapSettingsEvents(): Electron.IpcMain {
        // The embedded MPV player's keys (C318 c), the outside MPV/VLC's
        // (3R-LECTEURS-P18F-2-3) and the remote control's
        // (3R-TELECOMMANDE-SUPPRIMER-F5): nothing reads them now.
        forgetRetiredStoreKeys(store);
        setHostConnectivityGuardEnabled(
            store.get(PORTAL_CONNECTIVITY_GUARD, true) !== false
        );
        setFrenchContentOnlySetting(
            store.get(FRENCH_CONTENT_ONLY, true) !== false
        );
        setWaitDuringGames(store.get(WAIT_DURING_GAMES, true) !== false);
        return ipcMain;
    }
}

ipcMain.handle('SETTINGS_UPDATE', (_event, arg) => {
    console.log(
        'Received SETTINGS_UPDATE with data:',
        redactSensitiveData(arg)
    );

    if (arg.portalConnectivityGuard !== undefined) {
        const enabled = arg.portalConnectivityGuard !== false;
        store.set(PORTAL_CONNECTIVITY_GUARD, enabled);
        setHostConnectivityGuardEnabled(enabled);
    }

    // Applied at once: turned off during a game, what waited goes on.
    if (arg.waitDuringGames !== undefined) {
        const wait = arg.waitDuringGames !== false;
        store.set(WAIT_DURING_GAMES, wait);
        setWaitDuringGames(wait);
    }

    // Applied at once: the next catalog read of the worker is filtered.
    if (arg.showFrenchContentOnly !== undefined) {
        const enabled = arg.showFrenchContentOnly !== false;
        store.set(FRENCH_CONTENT_ONLY, enabled);
        setFrenchContentOnlySetting(enabled);
    }

    // Read by initMainWindow before any renderer exists, so it applies on
    // the next launch. Normalized here so a junk value never reaches the
    // config file.
    if (arg.startupWindowMode !== undefined) {
        store.set(
            STARTUP_WINDOW_MODE,
            normalizeStartupWindowMode(arg.startupWindowMode)
        );
    }

    // No `updateChannel`: Aurora has no updater (Hugo #434, 16 Nov 2026),
    // and its channel left with it (3R-CODE-MORT-MAJ-DEBRANCHEES-F1).
    // The remote control left the app (3R-TELECOMMANDE-SUPPRIMER-F5): its
    // switch and port an older renderer may still send are stored nowhere.
});
