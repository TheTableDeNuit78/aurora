/**
 * Main-process work that only has to exist once the renderer has started
 * loading: portal, EPG, download, player, probe and remote-control IPC, the
 * database, and the recovery passes that follow the first load.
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
 * before the window can load at all.
 *
 * Keep `bootstrapDeferredEvents()` synchronous: the guarantee that no
 * renderer `invoke` finds a missing handler depends on it.
 */
import { registerM3uSourceProbe } from '../events/m3u-source-probe';
import { registerSourceProbeCancellation } from '../events/source-probe-control';
import App from '../app';
import { initDatabase } from '../database/connection';
import DatabaseEvents from '../events/database.events';
import {
    resetStaleDownloads,
    setMainWindow as setDownloadsMainWindow,
} from '../events/database/downloads.events';
import { setRecordingsMainWindow } from '../events/database/recording-broadcast';
import { reconcileStaleRecordings } from '../events/database/recording-recovery';
import ElectronEvents from '../events/electron.events';
import EmbeddedMpvEvents, {
    shutdownEmbeddedMpv,
} from '../events/embedded-mpv.events';
import EpgEvents from '../events/epg.events';
import { registerMediaKeysEvents } from '../events/media-keys.events';
import { disposePrivatePlayerIpcEndpoints } from '../events/mpv-ipc-endpoint';
import { shutdownMpvSession } from '../events/mpv-session.service';
import PlayerEvents from '../events/player.events';
import { shutdownVlcSession } from '../events/vlc-session.service';
import PlaylistEvents from '../events/playlist.events';
import RemoteControlEvents from '../events/remote-control.events';
import SettingsEvents from '../events/settings.events';
import SharedEvents from '../events/shared.events';
import StalkerEvents from '../events/stalker.events';
import XtreamEvents from '../events/xtream.events';
import { registerStreamProbeHandlers } from '../events/stream-probe';
import {
    registerAudioRelayEvents,
    shutdownAudioRelay,
} from '../events/audio-relay.events';
import { registerConnectivityGuardHandlers } from '../events/connectivity-guard.events';
import { traceStartupPhase } from '../services/debug-trace';
import { databaseWorkerClient } from '../services/database-worker-client';
import type { bootstrapWindowCloseGuard } from '../services/window-close-guard.service';
import type { bootstrapCloseToTray } from '../services/close-to-tray.service';
import { scheduleDeferredFixPath } from './login-shell-path';
import { stopHostedServerForRestart } from '../services/hosted-server.service';
import { registerSourceSyncEvents } from '../events/source-sync.events';
import {
    scheduledRecordings,
    startScheduledRecordings,
} from '../services/scheduled-recordings/scheduled-recordings.instance';
import {
    startFrenchAudioListening,
    stopFrenchAudioListening,
} from '../services/french-audio-listening.instance';
import {
    startSeriesBackdropFill,
    stopSeriesBackdropFill,
} from '../services/series-backdrop-fill.instance';

export { scheduleDeferredFixPath };

export interface DeferredEventsContext {
    readonly appVersion: string;
    readonly windowCloseGuard: ReturnType<typeof bootstrapWindowCloseGuard>;
    /** Aurora's close-to-tray (Windows); null where the close button quits. */
    readonly closeToTray?: ReturnType<typeof bootstrapCloseToTray>;
}

/** Nothing to hand back since the updater left (Hugo #434). */
export type DeferredEventsHandles = Record<string, never>;

export function bootstrapDeferredEvents(
    _context: DeferredEventsContext
): DeferredEventsHandles {
    ElectronEvents.bootstrapElectronEvents();
    EmbeddedMpvEvents.bootstrapEmbeddedMpvEvents();
    registerMediaKeysEvents();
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
    registerM3uSourceProbe();
    registerSourceProbeCancellation();
    registerConnectivityGuardHandlers();
    registerSourceSyncEvents(async () => {
        await stopHostedServerForRestart();
        shutdownDeferredServices();
    });
    DatabaseEvents.bootstrapDatabaseEvents();
    EpgEvents.bootstrapEpgEvents();
    RemoteControlEvents.bootstrapRemoteControlEvents();

    // Keep the downloads broadcaster bound to the live window. macOS can
    // rebuild the window while the process runs, and a stale reference
    // silently swallows every DOWNLOADS_UPDATE_EVENT.
    App.onMainWindowCreated(setDownloadsMainWindow);
    App.onMainWindowCreated(setRecordingsMainWindow);

    return {};
}

/**
 * Database initialization and recovery, after the first renderer load is
 * underway so Linux Electron E2E can observe a BrowserWindow even when
 * SQLite startup or download recovery is slow. IPC handlers call
 * getDatabase() lazily and share the same initialization promise.
 */
export async function finishStartupAfterFirstLoad(): Promise<void> {
    await initDatabase();

    traceStartupPhase('init-database:done');

    await resetStaleDownloads();

    traceStartupPhase('reset-stale-downloads:done');

    await reconcileStaleRecordings();

    traceStartupPhase('reconcile-stale-recordings:done');

    // After the repair: a capture a previous run left open is closed first,
    // then what still airs is captured again into a new file.
    await startScheduledRecordings().catch((error) =>
        console.error('[Recordings] Scheduled recordings not started:', error)
    );

    // The films and series in French that their tag hides (C142 a).
    startFrenchAudioListening();

    // Once per account: the series list backdrops an older import lacks (C158 a).
    startSeriesBackdropFill();
}

/** Tears down sessions and the DB worker; safe when nothing was started. */
export function shutdownDeferredServices(): void {
    shutdownEmbeddedMpv();
    shutdownMpvSession();
    shutdownVlcSession();
    // A running ffmpeg would outlive Aurora on Windows.
    shutdownAudioRelay();
    scheduledRecordings.shutdown();
    // Before the worker goes: no sheet answer lands on a closed database.
    stopFrenchAudioListening();
    // Nor a series list.
    stopSeriesBackdropFill();
    disposePrivatePlayerIpcEndpoints();
    void databaseWorkerClient.shutdown();
}

/** The module shape main.ts receives from its dynamic import. */
export type DeferredEventsModule = {
    readonly bootstrapDeferredEvents: typeof bootstrapDeferredEvents;
    readonly finishStartupAfterFirstLoad: typeof finishStartupAfterFirstLoad;
    readonly scheduleDeferredFixPath: typeof scheduleDeferredFixPath;
    readonly shutdownDeferredServices: typeof shutdownDeferredServices;
};
