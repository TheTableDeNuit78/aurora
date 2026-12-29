import { installApplicationMenu } from './app/services/application-menu';
import { hideNativeMenuBar } from './app/services/native-title-bar';
// Select persistence before eager imports (notably electron-conf) cache userData.
import './app/services/electron-profile-bootstrap';
import { app, BrowserWindow, ipcMain } from 'electron';
import App from './app/app';
import PlaylistOpenEvents from './app/events/playlist-open.events';
import SquirrelEvents from './app/events/squirrel.events';
import {
    isPerformanceCaptureEnabled,
    isSqlStatementCountEnabled,
    isStartupTraceEnabled,
    performanceCounters,
    traceStartupPhase,
} from './app/services/debug-trace';
import { registerPerformanceCountersHandler } from './app/services/performance-counters';
import { countMainProcessSqlStatements } from './app/services/main-sql-statement-count';
import { readCompileCacheOutcome } from './app/services/compile-cache';
import { applyElectronNetworkDefaults } from './app/util/network-defaults';
import { registerMediaRedemandGate } from './app/services/media-redemand-gate';
import { registerStaticHeaderShims } from './app/services/request-header-overrides.service';
import {
    keptMovedSites,
    redirectMovedPictures,
} from './app/services/moved-pictures';
import WindowEvents from './app/events/window.events';
import { bootstrapWindowCloseGuard } from './app/services/window-close-guard.service';
import { bootstrapCloseToTray } from './app/services/close-to-tray.service';
import { reviveFallenWindow } from './app/services/fallen-window';
import { applyAppUserModelId } from './app/services/app-user-model-id';
import {
    createDeferredBootstrap,
    type DeferredBootstrap,
} from './app/startup/deferred-bootstrap';
import type { DeferredEventsModule } from './app/startup/deferred-events';
import { installErrorJournal } from './app/services/error-journal-install';
import { acquireSingleInstanceLock } from './app/services/single-instance';
import { holdQuitUntilSettled } from './app/services/quit-hold';
import {
    createPlaylistOpenRequest,
    extractPlaylistOpenRequestsFromArgv,
    playlistOpenRequests,
} from './app/services/playlist-open-request';
import { HOSTED_SERVER_ENABLED, store } from './app/services/store.service';
import {
    registerHostedServerEvents,
    restoreHostedServer,
    stopHostedServerOnQuit,
} from './app/services/hosted-server.service';

app.setName('iptvnator');
// Before the first window: Windows drops a notification from an app id it
// does not know (4-15-B, the titles he was waiting for).
applyAppUserModelId(app);

traceStartupPhase('compile-cache', () => readCompileCacheOutcome());
// Before anything can open the shared database connection.
countMainProcessSqlStatements(
    performanceCounters,
    isSqlStatementCountEnabled()
);

// Before the first portal, playlist or update request leaves this process.
applyElectronNetworkDefaults((line) => {
    if (isStartupTraceEnabled()) {
        console.log(`[IPTVnator Trace][startup] ${line}`);
    }
});

/** Set once bootstrapAppEvents() arms the deferred group; read at quit. */
let deferredEvents: DeferredBootstrap<DeferredEventsModule, void> | null = null;

export default class Main {
    static initialize() {
        if (SquirrelEvents.handleEvents()) {
            // squirrel event handled (except first run event) and app will exit in 1000ms, so don't do anything else
            app.quit();
        }
    }

    static bootstrapApp() {
        traceStartupPhase('bootstrap-app');
        App.main(app, BrowserWindow);
    }

    /**
     * Everything the renderer may call before its first paint registers
     * here, synchronously, before the window loads. The rest lives in
     * app/startup/deferred-events.ts and is loaded inside the window's
     * `did-start-loading` listener (see deferred-bootstrap.ts for why that
     * still guarantees the handlers exist before any renderer invoke).
     */
    static async bootstrapAppEvents() {
        traceStartupPhase('bootstrap-events:start');
        // Only with IPTVNATOR_PERF_CAPTURE=1; the preload never exposes it.
        registerPerformanceCountersHandler(
            ipcMain,
            performanceCounters,
            isPerformanceCaptureEnabled()
        );

        bootstrapWindowCloseGuard((listener) =>
            App.onMainWindowCreated(listener)
        );
        // After the close guard, so its unsaved-settings dialog decides first.
        bootstrapCloseToTray((listener) => App.onMainWindowCreated(listener));
        App.onMainWindowCreated((window) => {
            installApplicationMenu(window);
            // After the menu: set on a window, a menu draws its bar again.
            hideNativeMenuBar(window);
            // After the close guard: it forgets the page that is gone first.
            reviveFallenWindow(window);
        });
        registerStaticHeaderShims();
        registerMediaRedemandGate(() => App.mainWindow);
        redirectMovedPictures(keptMovedSites());
        WindowEvents.bootstrapWindowEvents();
        PlaylistOpenEvents.bootstrapPlaylistOpenEvents();
        registerHostedServerEvents(() => App.mainWindow);

        const deferred = createDeferredBootstrap<DeferredEventsModule, void>({
            load: () =>
                import(
                    /* webpackChunkName: "deferred-events" */ './app/startup/deferred-events.js'
                ),
            run: (module) => module.bootstrapDeferredEvents(),
            onTrigger: (source) => {
                traceStartupPhase('deferred-events:start', () => ({
                    source,
                }));
            },
            onDone: (durationMs) => {
                traceStartupPhase('deferred-events:done', () => ({
                    durationMs,
                }));
            },
            // The window is open by now; without this a missing chunk would
            // only show up as an unhandled rejection with no context.
            onError: (error) => {
                console.error(
                    'Deferred main-process startup failed; portal, EPG, database and download handlers are unavailable:',
                    error
                );
                traceStartupPhase('deferred-events:failed', () => error);
            },
        });
        deferredEvents = deferred;
        deferred.armOn(App.mainWindow?.webContents);

        // Load the renderer only after the pre-paint handlers are registered.
        // The deferred group registers as soon as the navigation starts; the
        // fallback below covers a load that never gets that far. Its errors
        // surface through the awaited trigger(), so they are swallowed here.
        const loadingMainWindow = App.loadMainWindow();
        void loadingMainWindow
            .catch(() => undefined)
            .then(() => deferred.trigger())
            .catch(() => undefined);
        // Beside the page, never ahead of it: waited for, the phone's server
        // kept the window hidden until its process answered (20 s at most).
        // The page needs none of it: Settings reads its state again every
        // 3 s, and what the page hands it is kept until it is ready.
        if (store.get(HOSTED_SERVER_ENABLED, false)) {
            restoreHostedServer().catch((error: unknown) =>
                console.error("The phone's server could not start:", error)
            );
        }
        await loadingMainWindow;
        // No update check at startup: Aurora has no automatic updates
        // (Hugo #434, 16 Nov 2026 at 23:35).
        const { module } = await deferred.trigger();

        await module.finishStartupAfterFirstLoad();

        traceStartupPhase('bootstrap-events:done');
    }
}

/**
 * The app's start. It ran behind the embedded MPV runtime probe switch,
 * which answered a packaging check instead of starting the app; that player
 * left with C318 c (Hugo, 3 Dec 2026), and the switch with it.
 */
function startApp(): void {
    // File associations and plain `Aurora playlist.m3u` launches arrive as
    // arguments, one per file when several come in a single launch. The
    // renderer drains the queue once it is ready.
    playlistOpenRequests.enqueueAll(
        extractPlaylistOpenRequestsFromArgv(process.argv)
    );

    // handle setup events as quickly as possible
    Main.initialize();

    // A second instance sharing this userData directory cannot take the
    // Chromium storage lock, so its renderer silently loses every settings
    // write. Focus the window that already owns the profile instead — or
    // re-create it, when that process has none left.
    if (
        !acquireSingleInstanceLock(
            app,
            () => App.mainWindow,
            () => App.ensureMainWindow(),
            {
                // A second launch is also how the OS says "open this playlist
                // in the app you already have running". Its argv is the only
                // carrier for that, and it is relative to *its* cwd.
                onSecondInstance: (argv, workingDirectory) => {
                    playlistOpenRequests.enqueueAll(
                        extractPlaylistOpenRequestsFromArgv(
                            argv,
                            workingDirectory
                        )
                    );
                },
            }
        )
    ) {
        return;
    }

    // IDEE-199: what fails from here on is kept on this PC, by the instance
    // that owns the profile alone.
    installErrorJournal(app);

    // bootstrap app
    Main.bootstrapApp();

    // Bootstrap app events after Electron app is ready
    app.whenReady().then(async () => {
        traceStartupPhase('app.whenReady');
        await Main.bootstrapAppEvents();
    });

    // 'will-quit', not 'before-quit': the unsaved-settings close guard can
    // cancel a quit mid-flight by preventing the window close, and
    // 'before-quit' has already fired by then — tearing sessions and the DB
    // worker down there would leave a cancelled quit with the app open but
    // playback and database work destroyed. 'will-quit' only fires once
    // every window close was allowed through.
    //
    // A film playing on the TV (C228 d) holds the quit: its last second is
    // asked and written (3 s at most for the TV), then the quit starts
    // again and that second 'will-quit' tears everything down — unless
    // Aurora was opened again meanwhile (`quit-hold.ts`).
    holdQuitUntilSettled(app, {
        beforeQuit: () =>
            deferredEvents?.module?.beforeQuitDeferredServices() ?? null,
        tearDown: () => {
            // Nothing to tear down when the deferred group never loaded.
            stopHostedServerOnQuit();
            deferredEvents?.module?.shutdownDeferredServices();
        },
        onWindowCreated: (listener) =>
            App.onMainWindowCreated(() => listener()),
    });
}

startApp();
