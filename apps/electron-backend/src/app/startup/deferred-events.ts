/**
 * Main-process work that only has to exist once the renderer has started
 * loading: portal, EPG, download, player and probe IPC, the phone's
 * server, the database, and the recovery passes that follow the first load.
 *
 * Aurora has no automatic updates (Hugo, 16 Nov 2026 at 23:35: « Et sup les
 * maj auto aussi »): IPTVnator's updater would fetch and install
 * IPTVnator's own releases over Aurora. Nothing here creates it, so no
 * update IPC is registered and nothing asks GitHub at startup.
 *
 * main.ts loads this module through a dynamic import inside the main
 * window's `did-start-loading` listener (see deferred-bootstrap.ts), so the
 * heavy dependencies it pulls in (axios, drizzle-orm, better-sqlite3) are
 * evaluated while the renderer parses and runs its own bundle instead of
 * before the window can load at all. `main.spec.ts` keeps them out of what
 * main.ts loads at once.
 *
 * Keep `bootstrapDeferredEvents()` synchronous: the guarantee that no
 * renderer `invoke` finds a missing handler depends on it.
 */
import { registerM3uSourceProbe } from '../events/m3u-source-probe';
import { registerSourceProbeCancellation } from '../events/source-probe-control';
import App from '../app';
import { initDatabase } from '../database/connection';
import {
    announceDatabaseSetAside,
    explainDatabaseNotKept,
    installTooRecentDatabaseQuestion,
    isTooRecentDatabaseQuit,
} from '../services/database-set-aside-notice';
import {
    announceDatabaseRebuilt,
    installDatabaseCheckBeforeOpen,
    scheduleWeeklyDatabaseCheck,
} from '../services/database-damage-check';
import DatabaseEvents from '../events/database.events';
import { askGameBeforeStarting } from '../events/database/download-game';
import { showDownloadsOnIcon } from '../events/database/download-icon';
import { settleLeftMoves } from '../events/database/download-relocate-journal';
import { holdDownloads } from '../events/database/download-runtime';
import {
    resetStaleDownloads,
    setMainWindow as setDownloadsMainWindow,
} from '../events/database/downloads.events';
import ElectronEvents from '../events/electron.events';
import EpgEvents from '../events/epg.events';
import PlayerEvents from '../events/player.events';
import PlaylistEvents from '../events/playlist.events';
import SettingsEvents from '../events/settings.events';
import SharedEvents from '../events/shared.events';
import StalkerEvents from '../events/stalker.events';
import XtreamEvents from '../events/xtream.events';
import { registerStreamProbeHandlers } from '../events/stream-probe';
import {
    registerAudioRelayEvents,
    shutdownAudioRelay,
} from '../events/audio-relay.events';
import {
    castService,
    onCastStatus,
    registerCastEvents,
    shutdownCast,
    stopCastBeforeQuit,
} from '../events/cast.events';
import { registerConnectivityGuardHandlers } from '../events/connectivity-guard.events';
import { registerErrorReportHandlers } from '../events/error-report.events';
import { registerOtherPlayerHandlers } from '../events/other-player.events';
import {
    registerPcLibraryEvents,
    setPcLibraryWindow,
} from '../events/pc-library.events';
import { openConnectionsAhead } from '../services/connections-ahead';
import { traceStartupPhase } from '../services/debug-trace';
import { databaseWorkerClient } from '../services/database-worker-client';
import {
    followGames,
    isGameRunning,
    registerGameMode,
    stopGameMode,
} from '../services/game/game-mode';
import { settleHeldWrites } from '../services/held-writes';
import {
    connectHostedTv,
    hostedTvStatusChanged,
    registerHostedServerEvents,
    restoreHostedServer,
    stopHostedServerOnQuit,
} from '../services/hosted-server.service';
import { pcLibrary } from '../services/pc-library/pc-library.instance';
import { HOSTED_SERVER_ENABLED, store } from '../services/store.service';
import {
    registerFirebaseBackupEvents,
    startFirebaseBackup,
    stopFirebaseBackup,
    withFirebaseBackupBeforeQuit,
} from '../events/firebase-backup.events';
import { registerFirebaseBackupListsEvents } from '../events/firebase-backup-lists.events';
import { registerWaitedArrivalNotices } from '../services/waited-arrival-notices';
import {
    startFrenchAudioListening,
    stopFrenchAudioListening,
} from '../services/french-audio-listening.instance';
import {
    registerSoundTracksReading,
    stopSoundTracksReading,
} from '../services/sound-tracks-reading.instance';
import {
    startMovedPictures,
    stopMovedPictures,
} from '../services/moved-pictures.instance';
import {
    startSeriesBackdropFill,
    stopSeriesBackdropFill,
} from '../services/series-backdrop-fill.instance';

/**
 * Needs nothing from main.ts and hands nothing back: its only reader of a
 * context and only handle were IPTVnator's updater, gone (Hugo #434), and
 * Aurora shows no app version (3R-CODE-MORT-VERSION-APP-F1).
 */
export function bootstrapDeferredEvents(): void {
    // 4-24 b: before any handler can open the base — a base of a newer
    // Aurora is asked about once, and every database call waits for it.
    installTooRecentDatabaseQuestion();
    // 4-24 c: a base marked damaged is checked, and rebuilt if it must,
    // before the same open — an unmarked one costs a `stat`.
    installDatabaseCheckBeforeOpen();
    ElectronEvents.bootstrapElectronEvents();
    PlaylistEvents.bootstrapPlaylistEvents();
    SharedEvents.bootstrapSharedEvents();
    PlayerEvents.bootstrapPlayerEvents();
    SettingsEvents.bootstrapSettingsEvents();
    // The worker loads on its own thread while the window does; the first
    // read then waits for initDatabase() alone (finishStartupAfterFirstLoad).
    // Started after the settings are restored, so its `workerData` already
    // carries the stored "Show French content only".
    databaseWorkerClient.prewarm();
    StalkerEvents.bootstrapStalkerEvents();
    XtreamEvents.bootstrapXtreamEvents();
    registerStreamProbeHandlers();
    registerAudioRelayEvents();
    // The titles kept for their French sound, checked in their own files;
    // the page says when (nothing plays).
    registerSoundTracksReading();
    // The TV (C228 d): nothing reaches it without a click — the PC's, or
    // the phone's, which the PC's server hands to the same service (C249 b).
    registerCastEvents();
    registerHostedServerEvents(() => App.mainWindow);
    onCastStatus(hostedTvStatusChanged);
    connectHostedTv(castService);
    registerM3uSourceProbe();
    registerSourceProbeCancellation();
    registerConnectivityGuardHandlers();
    // « Mes fichiers »: no disk is read before a page asks for the list.
    registerPcLibraryEvents(pcLibrary);
    // IDEE-199: « Copier le rapport » of the settings.
    registerErrorReportHandlers();
    // « Lire dans un autre lecteur »: Windows is asked at the press alone.
    registerOtherPlayerHandlers();
    // Idea 172: the connection a fiche's film starts on, open before its click.
    openConnectionsAhead();
    // 3R-FIREBASE: Settings → Backup's commands (nothing starts here).
    registerFirebaseBackupEvents();
    // 3R-FIREBASE-TOUT-PETIT: the ⚠ titles and the Home page's, for the backup.
    registerFirebaseBackupListsEvents();
    // 4-15-B: Windows says the titles he was waiting for, Aurora not in front.
    registerWaitedArrivalNotices(() => App.mainWindow);
    // Idea 148: while he plays, the downloads wait. Windows is first asked by
    // the first of them, never at the start.
    registerGameMode();
    askGameBeforeStarting(isGameRunning);
    followGames(holdDownloads);
    DatabaseEvents.bootstrapDatabaseEvents();
    EpgEvents.bootstrapEpgEvents();

    // Keep the downloads broadcaster bound to the live window. macOS can
    // rebuild the window while the process runs, and a stale reference
    // silently swallows every DOWNLOADS_UPDATE_EVENT.
    App.onMainWindowCreated(setDownloadsMainWindow);
    // Idea 197: how far the downloads are, on that window's taskbar icon.
    App.onMainWindowCreated(showDownloadsOnIcon);
    App.onMainWindowCreated(setPcLibraryWindow);

    // Beside the page, never ahead of it: waited for, the phone's server
    // kept the window hidden until its process answered (20 s at most).
    // The page needs none of it: Settings reads its state again every
    // 3 s, and what the page hands it is kept until it is ready.
    if (store.get(HOSTED_SERVER_ENABLED, false)) {
        restoreHostedServer().catch((error: unknown) =>
            console.error("The phone's server could not start:", error)
        );
    }
}

/**
 * Database initialization and recovery, after the first renderer load is
 * underway so Linux Electron E2E can observe a BrowserWindow even when
 * SQLite startup or download recovery is slow. IPC handlers call
 * getDatabase() lazily and share the same initialization promise.
 */
export async function finishStartupAfterFirstLoad(): Promise<void> {
    try {
        await initDatabase();
    } catch (error) {
        // 4-24: a base to replace that could not be kept — said, then quit.
        if (await explainDatabaseNotKept(error)) return;
        // 4-24 b: a base of a newer Aurora, and Quit chosen — it quits, the
        // base as it was.
        if (isTooRecentDatabaseQuit(error)) return;
        throw error;
    }
    // 4-24: a base set aside at this open is said, with its folder.
    announceDatabaseSetAside();
    // 4-24 c: a base rebuilt at this open is said, with what it lost of his.
    announceDatabaseRebuilt();

    traceStartupPhase('init-database:done');

    await resetStaleDownloads();

    traceStartupPhase('reset-stale-downloads:done');

    // Idea 145: a file the last session left between two folders. Not waited
    // for: a sleeping disk must not hold the start.
    void settleLeftMoves().catch((error: unknown) =>
        console.error('[Downloads] A cut move could not be ended:', error)
    );

    // 4-24 c: once a week, well after the start, the base is read whole
    // off the main process; a damage found is mended at the next start.
    scheduleWeeklyDatabaseCheck();

    // No recording is repaired or resumed: the recordings left Aurora (C125,
    // Hugo, 24 Nov 2026: « si on peut totalement la supprimer »). Their table
    // and the files already on disk stay untouched.

    // The films and series in French that their tag hides (C142 a).
    startFrenchAudioListening();

    // Once per account: the series list backdrops an older import lacks (C158 a).
    startSeriesBackdropFill();

    // The logos and posters whose site moved (idea 55).
    startMovedPictures();

    // 3R-FIREBASE: last, once the window and the base are up — the read-back
    // first (2 a), then each change sent; nothing at all without a sign-in.
    startFirebaseBackup();
}

/** Tears down sessions and the DB worker; safe when nothing was started. */
export function shutdownDeferredServices(): void {
    // First: nothing that waits for the end of a game starts now.
    stopGameMode();
    // The phone's server is a process of its own: it would outlive Aurora.
    stopHostedServerOnQuit();
    // A running ffmpeg would outlive Aurora on Windows.
    shutdownAudioRelay();
    // The TV's relays too; its last second was written before (will-quit).
    shutdownCast();
    // Before the worker goes: no sheet answer lands on a closed database.
    stopFrenchAudioListening();
    stopSoundTracksReading();
    // Nor a series list.
    stopSeriesBackdropFill();
    stopMovedPictures();
    // Nor the backup: its last send is over (beforeQuitDeferredServices), but
    // a window reopened during it starts a new engine, which the quit then
    // left listening and writing to the end. What waits stays on the disk.
    stopFirebaseBackup();
    void databaseWorkerClient.shutdown();
}

/**
 * Aurora is closing while a film plays (Hugo, 30 Nov 2026 at 20:04: « au
 * moment où je quitte la série ou le film, ça doit bien enregistrer la
 * dernière position »): what the quit waits for, else null — the TV's last
 * second and the page's last write still on its way; then (3R-FIREBASE) the
 * backup's last send, bounded to 5 s from the quit's start. Without a
 * backup, the local wait comes back as it is.
 */
export function beforeQuitDeferredServices(): Promise<void> | null {
    const waits = [stopCastBeforeQuit(), settleHeldWrites()].filter(
        (wait): wait is Promise<void> => wait !== null
    );
    const local =
        waits.length === 0
            ? null
            : waits.length === 1
              ? waits[0]
              : Promise.all(waits).then(() => undefined);
    return withFirebaseBackupBeforeQuit(local);
}

/** The module shape main.ts receives from its dynamic import. */
export type DeferredEventsModule = {
    readonly bootstrapDeferredEvents: typeof bootstrapDeferredEvents;
    readonly finishStartupAfterFirstLoad: typeof finishStartupAfterFirstLoad;
    readonly shutdownDeferredServices: typeof shutdownDeferredServices;
    readonly beforeQuitDeferredServices: typeof beforeQuitDeferredServices;
};
