import { app, BrowserWindow, Menu, screen, session, shell } from 'electron';
import { join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { rendererAppName, rendererAppPort } from './constants';
import {
    isPerformanceCaptureEnabled,
    isRendererConsoleTraceEnabled,
    isSqlStatementCountEnabled,
    isWindowTraceEnabled,
    performanceCounters,
    trace,
    traceStartupPhase,
} from './services/debug-trace';
import {
    MAIN_WINDOW_BACKGROUND_COLOR,
    showMainWindowWhenLoaded,
} from './services/main-window-first-show';
import { attachMainWindowPerformanceCounters } from './services/performance-counters';
import {
    MINI_FLOAT_KEPT_WIDTH,
    NATIVE_THEME_MODE,
    STARTUP_WINDOW_MODE,
    store,
    WINDOW_BOUNDS,
} from './services/store.service';
import { applyNativeThemeMode } from './services/native-title-bar';
import {
    attachRendererReloadFallback,
    resolveRoutedRendererUrl,
    restoreRendererRoute,
} from './services/renderer-reload-fallback';
import {
    FULLSCREEN_LAUNCH_SWITCH,
    resolveStartupWindowMode,
} from './services/startup-window-mode';
import {
    requestFullScreen,
    trackNativeFullScreen,
} from './services/native-fullscreen-transitions';
import {
    attachMiniFloat,
    miniFloatOpenResponse,
} from './services/mini-float-window';
import { attachWindowBackGestures } from './services/window-back-gestures';
import { resolveVisibleWindowBounds } from './services/window-bounds';
import { windowIconPath } from './services/app-icon';
import { editMenuStrings } from './services/native-strings';

const externalBrowserProtocols = new Set(['http:', 'https:']);
const trustedDevRendererHosts = new Set([
    'localhost',
    '127.0.0.1',
    '[::1]',
    '::1',
]);

function parseUrl(url: string): URL | null {
    try {
        return new URL(url);
    } catch {
        return null;
    }
}

function getPackagedRendererIndexPath(): string {
    return resolve(__dirname, '..', rendererAppName, 'index.html');
}

function getFilePathFromUrl(url: URL): string | null {
    try {
        return fileURLToPath(url);
    } catch {
        return null;
    }
}

export function isExternalBrowserUrl(url: string): boolean {
    const parsedUrl = parseUrl(url);
    return Boolean(
        parsedUrl && externalBrowserProtocols.has(parsedUrl.protocol)
    );
}

export function isTrustedRendererNavigationUrl(
    url: string,
    isDevelopmentMode: boolean,
    packagedRendererIndexPath = getPackagedRendererIndexPath()
): boolean {
    const parsedUrl = parseUrl(url);

    if (!parsedUrl) {
        return false;
    }

    if (parsedUrl.protocol === 'file:') {
        const filePath = getFilePathFromUrl(parsedUrl);

        if (isDevelopmentMode || !filePath) {
            return false;
        }

        return resolve(filePath) === resolve(packagedRendererIndexPath);
    }

    if (!isDevelopmentMode) {
        return false;
    }

    return (
        parsedUrl.protocol === 'http:' &&
        trustedDevRendererHosts.has(parsedUrl.hostname) &&
        parsedUrl.port === String(rendererAppPort)
    );
}

export function getMainWindowWebPreferences(): Electron.BrowserWindowConstructorOptions['webPreferences'] {
    // Always sandboxed: the one opt-in that relaxed it, the embedded MPV
    // frame-copy experiment (its preload loaded a native addon), left the
    // app with that player (C318 c, Hugo, 3 Dec 2026).
    return {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        // Chromium's default. A hidden or minimized window must report
        // `document.hidden` so idle timers can pause and the playback
        // keep-awake gate can release the display; Chromium itself keeps
        // audible media and picture-in-picture running at full rate.
        backgroundThrottling: true,
        // `video.audioTracks` exists only with this Blink feature. It is the
        // earliest sign of a sound Chromium cannot decode: its demuxer drops
        // an AC-3, E-AC-3 or DTS track, so an .mkv in AC-3 lists no audio
        // track as soon as its metadata load (4 ms, measured in Electron
        // 43.8.7 on 17 Nov 2026, `notes/mesures-hooks/sonde-son`), and the
        // HTML5 player hands it to the audio relay at once instead of playing
        // it mute. A read-only media API; it opens nothing to the network.
        // The other one lets V8 read the functions named first in each file of
        // the screens, and compile them while it loads (startup-code-hints.cjs).
        enableBlinkFeatures:
            'AudioVideoTracks,JavaScriptCompileHintsPerFunctionMagicRuntime',
        preload: join(__dirname, 'main.preload.js'),
    };
}

export async function clearElectronServiceWorkerStorage(
    electronSession: Pick<
        Electron.Session,
        'clearStorageData'
    > = session.defaultSession
): Promise<void> {
    try {
        await electronSession.clearStorageData({
            storages: ['serviceworkers', 'cachestorage'],
        });

        traceStartupPhase('electron-service-worker-storage:cleared');
    } catch (error) {
        console.warn('Failed to clear Electron service worker storage:', error);

        traceStartupPhase(
            'electron-service-worker-storage:clear-failed',
            () => error
        );
    }
}

function attachWindowTrace(mainWindow: Electron.BrowserWindow): void {
    if (!isWindowTraceEnabled()) {
        return;
    }

    const webContents = mainWindow.webContents;

    trace('window', 'created', {
        id: mainWindow.id,
    });

    mainWindow.on('unresponsive', () => {
        trace('window', 'unresponsive', {
            id: mainWindow.id,
            url: webContents.getURL(),
        });
    });
    mainWindow.on('responsive', () => {
        trace('window', 'responsive', {
            id: mainWindow.id,
            url: webContents.getURL(),
        });
    });

    webContents.on('did-start-loading', () => {
        trace('window', 'did-start-loading', {
            id: mainWindow.id,
            url: webContents.getURL(),
        });
    });
    webContents.on('dom-ready', () => {
        trace('window', 'dom-ready', {
            id: mainWindow.id,
            url: webContents.getURL(),
        });
    });
    webContents.on('did-finish-load', () => {
        trace('window', 'did-finish-load', {
            id: mainWindow.id,
            url: webContents.getURL(),
        });
    });
    webContents.on(
        'did-fail-load',
        (_event, errorCode, errorDescription, validatedURL) => {
            trace('window', 'did-fail-load', {
                errorCode,
                errorDescription,
                id: mainWindow.id,
                validatedURL,
            });
        }
    );
    webContents.on('did-navigate', (_event, url) => {
        trace('window', 'did-navigate', {
            id: mainWindow.id,
            url,
        });
    });
    webContents.on('render-process-gone', (_event, details) => {
        trace('window', 'render-process-gone', {
            details,
            id: mainWindow.id,
            url: webContents.getURL(),
        });
    });

    if (isRendererConsoleTraceEnabled()) {
        webContents.on(
            'console-message',
            (_event, level, message, line, sourceId) => {
                trace('renderer-console', 'message', {
                    level,
                    line,
                    message,
                    sourceId,
                });
            }
        );
    }
}

export default class App {
    // Keep a global reference of the window object, if you don't, the window will
    // be closed automatically when the JavaScript object is garbage collected.
    static mainWindow: Electron.BrowserWindow | null = null;
    private static readonly mainWindowListeners: Array<
        (mainWindow: Electron.BrowserWindow) => void
    > = [];
    static application: Electron.App;
    static BrowserWindow: typeof BrowserWindow;
    private static loadedMainWindow: Electron.BrowserWindow | null = null;
    private static mainWindowLoadPromise: Promise<void> | null = null;
    /**
     * Whether the `--fullscreen` launch switch has already shaped a window.
     * See initMainWindow: the switch is consumed by the first window so a
     * window re-created later in the same process follows the stored setting
     * instead.
     */
    private static launchFullscreenSwitchConsumed = false;
    private static rendererLoadingEnabled = false;

    private static shouldOpenDevTools() {
        return process.env.ELECTRON_OPEN_DEVTOOLS === '1';
    }

    public static isDevelopmentMode() {
        // First check ELECTRON_IS_DEV environment variable (used by E2E tests)
        // This allows E2E tests to run in production mode without packaging
        if ('ELECTRON_IS_DEV' in process.env) {
            return parseInt(process.env.ELECTRON_IS_DEV ?? '', 10) === 1;
        }
        // Fall back to Electron's built-in app.isPackaged
        // This is the most reliable way to detect if the app is packaged
        return !app.isPackaged;
    }

    private static onWindowAllClosed() {
        App.application.quit();
    }

    private static startMainWindowLoad(): void {
        void App.loadMainWindow().catch((error) => {
            console.error('Failed to load main window:', error);
        });
    }

    private static onReady() {
        // This method will be called when Electron has finished
        // initialization and is ready to create browser windows.
        // Some APIs can only be used after this event occurs.
        if (rendererAppName) {
            App.initMainWindow();
            if (App.rendererLoadingEnabled) {
                App.startMainWindowLoad();
            }
        }
    }

    /**
     * Registers a listener that needs the current main window, and re-runs it
     * whenever a new one is created.
     *
     * The main window may be created more than once per process: a second
     * launch handed over by the single-instance guard, or the menu, rebuilds
     * one that is gone (`ensureMainWindow`). Anything that
     * caches the window — `download-broadcast`'s module-level reference, for
     * one — would otherwise keep pointing at a destroyed window and silently
     * stop delivering to the renderer. Fires immediately when a window already
     * exists, so callers registering after startup do not miss the first one.
     */
    static onMainWindowCreated(
        listener: (mainWindow: Electron.BrowserWindow) => void
    ): void {
        App.mainWindowListeners.push(listener);

        if (App.mainWindow && !App.mainWindow.isDestroyed()) {
            listener(App.mainWindow);
        }
    }

    private static notifyMainWindowCreated(
        mainWindow: Electron.BrowserWindow
    ): void {
        for (const listener of App.mainWindowListeners) {
            listener(mainWindow);
        }
    }

    /**
     * Brings the app back to a windowed state, re-creating the main window if
     * it is gone.
     *
     * The recovery path of a second launch that the single-instance guard
     * hands over to this process, and of a menu entry chosen once the window is
     * gone (`activate`, application-menu.ts).
     */
    static ensureMainWindow() {
        if (App.mainWindow === null) {
            App.onReady();
        }
        if (App.rendererLoadingEnabled) {
            App.startMainWindowLoad();
        }
    }

    private static onActivate() {
        App.ensureMainWindow();
    }

    private static handleRendererNavigation(
        event: Electron.Event,
        url: string
    ): void {
        if (isTrustedRendererNavigationUrl(url, App.isDevelopmentMode())) {
            return;
        }

        event.preventDefault();

        // A renderer-initiated reload (`location.reload()`, e.g. the
        // settings unsaved-changes guard) on an in-app route arrives here as
        // a routed file:// URL with no file behind it. Send it straight to
        // the packaged index with that route instead of cancelling it.
        if (!App.isDevelopmentMode() && App.mainWindow) {
            const rendererIndexPath = getPackagedRendererIndexPath();
            const route = resolveRoutedRendererUrl(url, rendererIndexPath);

            if (route !== null) {
                restoreRendererRoute(App.mainWindow, rendererIndexPath, route);
                return;
            }
        }

        if (isExternalBrowserUrl(url)) {
            shell.openExternal(url);
        }
    }

    /**
     * Persist the window bounds, restored on the next launch. Runs from both
     * the window 'close' and app 'before-quit' handlers, since either can be
     * the last to run before the process ends.
     */
    private static persistWindowState(win: Electron.BrowserWindow): void {
        store.set(WINDOW_BOUNDS, win.getNormalBounds());
    }

    private static initMainWindow() {
        const workAreaSize = screen.getPrimaryDisplay().workAreaSize;
        const width = Math.min(1280, workAreaSize.width || 1280);
        const height = Math.min(720, workAreaSize.height || 720);

        const savedWindowBounds = resolveVisibleWindowBounds(
            store.get(WINDOW_BOUNDS),
            screen.getAllDisplays().map((display) => display.workArea)
        );
        const startupWindowMode = resolveStartupWindowMode({
            // One-shot: the switch describes the launch, not every window
            // this process ever opens. A window re-created through this same
            // path must follow the stored setting only.
            cliHasFullscreenSwitch:
                !App.launchFullscreenSwitchConsumed &&
                app.commandLine.hasSwitch(FULLSCREEN_LAUNCH_SWITCH),
            storedMode: store.get(STARTUP_WINDOW_MODE),
        });
        App.launchFullscreenSwitchConsumed = true;

        // Windows' title bar takes the app's theme before the window exists,
        // so its first frame is already dark (choice C50 A).
        applyNativeThemeMode(store.get(NATIVE_THEME_MODE));

        // Create the browser window.
        App.mainWindow = new BrowserWindow({
            title: 'Aurora',
            icon: windowIconPath(),
            width: width,
            height: height,
            show: false,
            // The splash colour: the window can be shown before its first
            // paint (main-window-first-show.ts).
            backgroundColor: MAIN_WINDOW_BACKGROUND_COLOR,
            webPreferences: getMainWindowWebPreferences(),
            ...savedWindowBounds,
            // Fullscreen is a constructor option: the window is created
            // hidden and enters fullscreen before its first paint. The saved
            // bounds stay spread in above — they are the normal bounds the
            // window returns to, and the close handler keeps persisting
            // getNormalBounds(), so a fullscreen session never corrupts them.
            ...(startupWindowMode === 'fullscreen' ? { fullscreen: true } : {}),
            minHeight: 600,
            minWidth: 900,
        });
        App.mainWindow.setMenu(null);
        attachMainWindowPerformanceCounters(
            App.mainWindow,
            performanceCounters,
            {
                capture: isPerformanceCaptureEnabled(),
                sqlStatements: isSqlStatementCountEnabled(),
            }
        );
        attachWindowTrace(App.mainWindow);
        // Mouse Back buttons and Browser Back run the workspace header's
        // Back.
        attachWindowBackGestures(App.mainWindow);
        // Seeds the F11 tracker's fullscreen state now, while no transition
        // can be in flight; from here on it follows the window's events.
        trackNativeFullScreen(App.mainWindow);
        App.notifyMainWindowCreated(App.mainWindow);
        if (!savedWindowBounds) {
            App.mainWindow.center();
        }

        // Shown at ready-to-show or did-finish-load, whichever comes first
        // (see main-window-first-show.ts).
        const mainWindow = App.mainWindow;
        showMainWindowWhenLoaded(mainWindow, () => {
            // maximize() on a hidden window shows it (Electron docs), so it
            // waits for the document like show() does — any earlier and a
            // blank window flashes before the splash is there.
            if (startupWindowMode === 'maximized') {
                mainWindow.maximize();
            }
            mainWindow.show();
            // macOS ignores the constructor's `fullscreen` while the window
            // is hidden — an NSWindow can only toggle fullscreen once it is
            // on screen — so the request is repeated after show() wherever
            // it has not taken yet. Windows/Linux honoured it at creation
            // (before the first paint) and are left alone. It goes through
            // the transition tracker so an F11 pressed during the animation
            // reads the pending target and leaves fullscreen instead of
            // asking for it again.
            if (
                startupWindowMode === 'fullscreen' &&
                !mainWindow.isFullScreen()
            ) {
                requestFullScreen(mainWindow, true);
            }
        });

        // Route target="_blank" / window.open() to the OS default browser —
        // except the PC's mini out of the app (4b-1 b): its own little
        // window, by its name and about:blank only (mini-float-window.ts).
        App.mainWindow.webContents.setWindowOpenHandler((details) => {
            const float = miniFloatOpenResponse(details, () => ({
                home: screen.getDisplayMatching(mainWindow.getBounds())
                    .workArea,
                areas: screen
                    .getAllDisplays()
                    .map((display) => display.workArea),
                width: store.get(MINI_FLOAT_KEPT_WIDTH),
            }));
            if (float) {
                return float;
            }
            if (isExternalBrowserUrl(details.url)) {
                shell.openExternal(details.url);
            }
            return { action: 'deny' };
        });
        attachMiniFloat(mainWindow, {
            keepWidth: (width) => store.set(MINI_FLOAT_KEPT_WIDTH, width),
            pointer: () => screen.getCursorScreenPoint(),
        });

        App.mainWindow.webContents.on(
            'will-navigate',
            App.handleRendererNavigation
        );
        App.mainWindow.webContents.on(
            'will-redirect',
            App.handleRendererNavigation
        );

        // A reload on an in-app route asks file:// for a path that does not
        // exist; re-load the packaged index with that route instead of
        // leaving Chromium's error page (see renderer-reload-fallback.ts).
        attachRendererReloadFallback(
            App.mainWindow,
            getPackagedRendererIndexPath()
        );

        // Emitted when the window is closed.
        App.mainWindow.on('closed', () => {
            // Dereference the window object, usually you would store windows
            // in an array if your app supports multi windows, this is the time
            // when you should delete the corresponding element.
            App.mainWindow = null;
            App.loadedMainWindow = null;
            App.mainWindowLoadPromise = null;
        });

        App.mainWindow.on('close', () => {
            if (App.mainWindow) {
                App.persistWindowState(App.mainWindow);
            }
        });

        // Enable context menu for input fields only
        App.mainWindow.webContents.on('context-menu', (event, params) => {
            const { isEditable, editFlags } = params;

            // Check if this is an editable field (input, textarea, contenteditable)
            // editFlags.canPaste is a good indicator of an input field
            if (isEditable && editFlags.canPaste) {
                // In Aurora's language (French only), like the native menu.
                const words = editMenuStrings();
                const menu = Menu.buildFromTemplate([
                    {
                        label: words.cut,
                        role: 'cut',
                        enabled: editFlags.canCut,
                    },
                    {
                        label: words.copy,
                        role: 'copy',
                        enabled: editFlags.canCopy,
                    },
                    {
                        label: words.paste,
                        role: 'paste',
                        enabled: editFlags.canPaste,
                    },
                    {
                        type: 'separator',
                    },
                    {
                        label: words.selectAll,
                        role: 'selectAll',
                        enabled: editFlags.canSelectAll,
                    },
                ]);

                menu.popup();
            }
        });
    }

    private static async loadMainWindowContent(
        mainWindow: Electron.BrowserWindow
    ): Promise<void> {
        // load the index.html of the app.
        if (App.isDevelopmentMode()) {
            const loadPromise = mainWindow.loadURL(
                `http://localhost:${rendererAppPort}`
            );
            if (App.shouldOpenDevTools()) {
                mainWindow.webContents.openDevTools();
            }
            await loadPromise;
        } else {
            await mainWindow.loadFile(getPackagedRendererIndexPath());
            // After the page, and waited for by nothing: a file:// page never
            // has a service worker, so what an old one left cannot reach it.
            void clearElectronServiceWorkerStorage();
        }
    }

    static async loadMainWindow(): Promise<void> {
        App.rendererLoadingEnabled = true;

        if (!rendererAppName || !App.mainWindow) {
            return;
        }

        if (App.loadedMainWindow === App.mainWindow) {
            return;
        }

        if (!App.mainWindowLoadPromise) {
            const mainWindow = App.mainWindow;
            App.mainWindowLoadPromise = App.loadMainWindowContent(mainWindow)
                .then(() => {
                    App.loadedMainWindow = mainWindow;
                })
                .finally(() => {
                    App.mainWindowLoadPromise = null;
                });
        }

        await App.mainWindowLoadPromise;
    }

    static main(app: Electron.App, browserWindow: typeof BrowserWindow) {
        // we pass the Electron.App object and the
        // Electron.BrowserWindow into this function
        // so this class has no dependencies. This
        // makes the code easier to write tests for

        App.BrowserWindow = browserWindow;
        App.application = app;

        App.application.on('window-all-closed', App.onWindowAllClosed); // Quit when all windows are closed.
        if (App.application.isReady()) {
            App.onReady();
        } else {
            App.application.on('ready', App.onReady); // App is ready to load data
        }
        App.application.on('activate', App.onActivate); // App is activated
        App.application.on('before-quit', () => {
            if (App.mainWindow) App.persistWindowState(App.mainWindow);
        });
    }
}
