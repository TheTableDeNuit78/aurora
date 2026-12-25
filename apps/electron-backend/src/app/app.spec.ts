const mockClearStorageData = jest.fn();
const mockHasSwitch = jest.fn<boolean, [string]>();

jest.mock('electron', () => ({
    app: {
        commandLine: {
            hasSwitch: mockHasSwitch,
        },
        getAppPath: jest.fn(() => '/app.asar'),
        getPath: jest.fn(() => '/tmp'),
        isPackaged: false,
        isReady: jest.fn(() => false),
        on: jest.fn(),
    },
    BrowserWindow: jest.fn(),
    Menu: {
        buildFromTemplate: jest.fn(),
    },
    nativeTheme: { themeSource: 'system' },
    screen: {
        getAllDisplays: jest.fn(),
        getPrimaryDisplay: jest.fn(),
    },
    session: {
        defaultSession: {
            clearStorageData: mockClearStorageData,
        },
    },
    shell: {
        openExternal: jest.fn(),
    },
}));

jest.mock('./services/store.service', () => ({
    store: {
        get: jest.fn(),
        set: jest.fn(),
    },
    NATIVE_THEME_MODE: 'NATIVE_THEME_MODE',
    STARTUP_WINDOW_MODE: 'startupWindowMode',
    WINDOW_BOUNDS: 'windowBounds',
}));

import {
    clearElectronServiceWorkerStorage,
    getMainWindowWebPreferences,
    isExternalBrowserUrl,
    isTrustedRendererNavigationUrl,
} from './app';
import App from './app';
import {
    app as electronApp,
    BrowserWindow,
    Menu,
    nativeTheme,
    screen,
    shell,
} from 'electron';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { store, WINDOW_BOUNDS } from './services/store.service';
import { getPendingFullScreenTarget } from './services/native-fullscreen-transitions';

type MockMainWindow = {
    center: jest.Mock<void, []>;
    getNormalBounds: jest.Mock<object, []>;
    // Read once to seed the fullscreen tracker (`trackNativeFullScreen`).
    isDestroyed: jest.Mock<boolean, []>;
    isFullScreen: jest.Mock<boolean, []>;
    loadFile: jest.Mock<Promise<void>, [string]>;
    loadURL: jest.Mock<Promise<void>, [string]>;
    maximize: jest.Mock<void, []>;
    on: jest.Mock<void, [string, (...args: unknown[]) => void]>;
    once: jest.Mock<void, [string, (...args: unknown[]) => void]>;
    removeListener: jest.Mock<void, [string, (...args: unknown[]) => void]>;
    setFullScreen: jest.Mock<void, [boolean]>;
    setMenu: jest.Mock<void, [unknown]>;
    show: jest.Mock<void, []>;
    webContents: {
        on: jest.Mock<void, [string, (...args: unknown[]) => void]>;
        once: jest.Mock<void, [string, (...args: unknown[]) => void]>;
        removeListener: jest.Mock<void, [string, (...args: unknown[]) => void]>;
        openDevTools: jest.Mock<void, []>;
        setWindowOpenHandler: jest.Mock<void, [unknown]>;
        isDestroyed: jest.Mock<boolean, []>;
    };
};

function createMockMainWindow(): MockMainWindow {
    return {
        center: jest.fn<void, []>(),
        getNormalBounds: jest.fn<object, []>().mockReturnValue({}),
        isFullScreen: jest.fn<boolean, []>().mockReturnValue(false),
        loadFile: jest.fn<Promise<void>, [string]>().mockResolvedValue(),
        loadURL: jest.fn<Promise<void>, [string]>().mockResolvedValue(),
        maximize: jest.fn<void, []>(),
        on: jest.fn<void, [string, (...args: unknown[]) => void]>(),
        once: jest.fn<void, [string, (...args: unknown[]) => void]>(),
        removeListener: jest.fn<void, [string, (...args: unknown[]) => void]>(),
        isDestroyed: jest.fn<boolean, []>().mockReturnValue(false),
        setFullScreen: jest.fn<void, [boolean]>(),
        setMenu: jest.fn<void, [unknown]>(),
        show: jest.fn<void, []>(),
        webContents: {
            on: jest.fn<void, [string, (...args: unknown[]) => void]>(),
            once: jest.fn<void, [string, (...args: unknown[]) => void]>(),
            removeListener: jest.fn<
                void,
                [string, (...args: unknown[]) => void]
            >(),
            openDevTools: jest.fn<void, []>(),
            setWindowOpenHandler: jest.fn<void, [unknown]>(),
            isDestroyed: jest.fn<boolean, []>().mockReturnValue(false),
        },
    };
}

type AppInternals = {
    launchFullscreenSwitchConsumed: boolean;
    loadedMainWindow: MockMainWindow | null;
    mainWindow: MockMainWindow | null;
    mainWindowListeners: Array<(mainWindow: MockMainWindow) => void>;
    mainWindowLoadPromise: Promise<void> | null;
    onReady: () => void;
    rendererLoadingEnabled: boolean;
    loadMainWindow: () => Promise<void>;
};

function getAppInternals(): AppInternals {
    return App as unknown as AppInternals;
}

describe('Electron app security helpers', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        delete process.env.ELECTRON_IS_DEV;
        delete process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT;
        delete process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY;
        const appInternals = getAppInternals();
        appInternals.launchFullscreenSwitchConsumed = false;
        appInternals.loadedMainWindow = null;
        appInternals.mainWindow = null;
        appInternals.mainWindowLoadPromise = null;
        appInternals.rendererLoadingEnabled = false;
        appInternals.mainWindowListeners.length = 0;
        (electronApp as unknown as { isPackaged: boolean }).isPackaged = false;
        const workAreaSize = { height: 720, width: 1280 };
        const primaryDisplay = {
            workAreaSize,
            workArea: { x: 0, y: 0, ...workAreaSize },
        };
        (screen.getPrimaryDisplay as jest.Mock).mockReturnValue(primaryDisplay);
        (screen.getAllDisplays as jest.Mock).mockReturnValue([primaryDisplay]);
        (store.get as jest.Mock).mockReturnValue(undefined);
        mockHasSwitch.mockReturnValue(false);
    });

    it('creates an explicitly hardened BrowserWindow webPreferences object', () => {
        expect(getMainWindowWebPreferences()).toEqual(
            expect.objectContaining({
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
                webSecurity: true,
                backgroundThrottling: true,
            })
        );
    });

    it('exposes video.audioTracks, the first sign of a sound Chromium cannot decode, and reads the startup code hints', () => {
        expect(getMainWindowWebPreferences()?.enableBlinkFeatures).toBe(
            'AudioVideoTracks,JavaScriptCompileHintsPerFunctionMagicRuntime'
        );
    });

    it('keeps the renderer sandboxed even when the old embedded MPV frame-copy switches are set (C318 c)', () => {
        // They once relaxed the sandbox for that player's native preload;
        // the player left the app, and no switch can relax it any more.
        process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_EXPERIMENT = '1';
        process.env.IPTVNATOR_ENABLE_EMBEDDED_MPV_FRAME_COPY = '1';

        expect(getMainWindowWebPreferences()).toEqual(
            expect.objectContaining({
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
            })
        );
    });

    it('treats only http and https URLs as external browser URLs', () => {
        expect(isExternalBrowserUrl('https://example.com')).toBe(true);
        expect(isExternalBrowserUrl('http://example.com')).toBe(true);
        expect(isExternalBrowserUrl('file:///tmp/index.html')).toBe(false);
        expect(isExternalBrowserUrl('javascript:alert(1)')).toBe(false);
        expect(isExternalBrowserUrl('not a url')).toBe(false);
    });

    it('allows only the dev server origin in development navigation', () => {
        expect(
            isTrustedRendererNavigationUrl('http://localhost:4200/home', true)
        ).toBe(true);
        expect(
            isTrustedRendererNavigationUrl('http://127.0.0.1:4200/home', true)
        ).toBe(true);
        expect(
            isTrustedRendererNavigationUrl('http://[::1]:4200/home', true)
        ).toBe(true);
        expect(
            isTrustedRendererNavigationUrl('http://localhost:4300/home', true)
        ).toBe(false);
        expect(
            isTrustedRendererNavigationUrl('https://example.com', true)
        ).toBe(false);
        expect(
            isTrustedRendererNavigationUrl('file:///tmp/index.html', true)
        ).toBe(false);
    });

    it('allows only the packaged renderer file in packaged navigation', () => {
        // Resolve to host-native absolute paths: POSIX-style file URLs such
        // as file:///tmp/... are not valid win32 file URLs (no drive letter).
        const packagedIndexPath = path.resolve('/tmp/iptvnator/index.html');
        const otherIndexPath = path.resolve('/tmp/other/index.html');

        expect(
            isTrustedRendererNavigationUrl(
                pathToFileURL(packagedIndexPath).href,
                false,
                packagedIndexPath
            )
        ).toBe(true);
        expect(
            isTrustedRendererNavigationUrl(
                pathToFileURL(otherIndexPath).href,
                false,
                packagedIndexPath
            )
        ).toBe(false);
        expect(
            isTrustedRendererNavigationUrl('https://example.com', false)
        ).toBe(false);
    });

    // 5-LANCEMENT-NETTOYAGE-SANS-ATTENDRE-F4: waited for, the cleanup kept the
    // window hidden at each start.
    it('loads the packaged renderer at once, then clears Electron service worker storage without waiting for it', async () => {
        const appInternals = getAppInternals();
        const mainWindow = createMockMainWindow();
        appInternals.mainWindow = mainWindow;
        (electronApp as unknown as { isPackaged: boolean }).isPackaged = true;
        let pageLoaded: () => void = () => undefined;
        mainWindow.loadFile.mockReturnValueOnce(
            new Promise((resolve) => (pageLoaded = resolve))
        );
        mockClearStorageData.mockReturnValueOnce(new Promise(() => undefined));

        const loading = appInternals.loadMainWindow();

        expect(mainWindow.loadFile).toHaveBeenCalledWith(
            expect.stringContaining('index.html')
        );
        expect(mockClearStorageData).not.toHaveBeenCalled();

        pageLoaded();
        await loading;

        expect(mockClearStorageData).toHaveBeenCalledWith({
            storages: ['serviceworkers', 'cachestorage'],
        });
    });

    it('says a failed Electron service worker cleanup, the packaged renderer loaded all the same', async () => {
        const appInternals = getAppInternals();
        const mainWindow = createMockMainWindow();
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation();

        appInternals.mainWindow = mainWindow;
        (electronApp as unknown as { isPackaged: boolean }).isPackaged = true;
        mockClearStorageData.mockRejectedValueOnce(new Error('cleanup failed'));

        await appInternals.loadMainWindow();
        await new Promise((resolve) => setImmediate(resolve));

        expect(mainWindow.loadFile).toHaveBeenCalledWith(
            expect.stringContaining('index.html')
        );
        expect(warnSpy).toHaveBeenCalledWith(
            'Failed to clear Electron service worker storage:',
            expect.any(Error)
        );

        warnSpy.mockRestore();
    });

    it('defers renderer loading until the main process explicitly enables it', async () => {
        const appInternals = getAppInternals();
        const mainWindow = createMockMainWindow();
        (BrowserWindow as unknown as jest.Mock).mockReturnValue(mainWindow);

        appInternals.onReady();

        expect(BrowserWindow).toHaveBeenCalledWith(
            expect.objectContaining({
                show: false,
                webPreferences: expect.objectContaining({
                    preload: expect.stringContaining('main.preload.js'),
                }),
            })
        );
        expect(mainWindow.loadURL).not.toHaveBeenCalled();
        expect(mainWindow.loadFile).not.toHaveBeenCalled();

        await appInternals.loadMainWindow();

        expect(mainWindow.loadURL).toHaveBeenCalledWith(
            'http://localhost:4200'
        );
    });

    describe('startup window mode', () => {
        // Windows shows its window at once: its own test, below.
        const { platform } = process;
        const on = (value: NodeJS.Platform) =>
            Object.defineProperty(process, 'platform', { value });
        beforeEach(() => on('linux'));
        afterAll(() => on(platform));

        function createWindowViaOnReady(): MockMainWindow {
            const mainWindow = createMockMainWindow();
            (BrowserWindow as unknown as jest.Mock).mockReturnValue(mainWindow);
            getAppInternals().onReady();
            return mainWindow;
        }

        function fireReadyToShow(mainWindow: MockMainWindow): void {
            const handlers = mainWindow.once.mock.calls
                .filter(([eventName]) => eventName === 'ready-to-show')
                .map(([, handler]) => handler);

            expect(handlers).toHaveLength(1);
            handlers[0]();
        }

        function storeStartupWindowMode(mode: string): void {
            (store.get as jest.Mock).mockImplementation((key: string) =>
                key === 'startupWindowMode' ? mode : undefined
            );
        }

        it('creates a plain window when nothing is stored', () => {
            const mainWindow = createWindowViaOnReady();

            expect(BrowserWindow).toHaveBeenCalledWith(
                expect.not.objectContaining({ fullscreen: true })
            );

            fireReadyToShow(mainWindow);

            expect(mainWindow.maximize).not.toHaveBeenCalled();
            expect(mainWindow.setFullScreen).not.toHaveBeenCalled();
            expect(mainWindow.show).toHaveBeenCalledTimes(1);
        });

        it("gives the window Aurora's icon", () => {
            createWindowViaOnReady();

            const calls = (BrowserWindow as unknown as jest.Mock).mock.calls;
            const options = calls[calls.length - 1][0];
            expect(options.icon).toBe(
                path.join(
                    process.cwd(),
                    'apps/web/src/assets/icons',
                    'favicon.ico'
                )
            );
        });

        // Hugo's choice C50 A (17 Nov 2026 at 17:40): under Windows the
        // window has its own title bar again, coloured by the kept theme
        // mode before it is drawn.
        it("draws Windows' own title bar in the kept theme mode", () => {
            nativeTheme.themeSource = 'system';
            (store.get as jest.Mock).mockImplementation((key: string) =>
                key === 'NATIVE_THEME_MODE' ? 'light' : undefined
            );

            createWindowViaOnReady();

            const calls = (BrowserWindow as unknown as jest.Mock).mock.calls;
            const options = calls[calls.length - 1][0];
            expect(options.titleBarStyle).toBeUndefined();
            expect(options.titleBarOverlay).toBeUndefined();
            expect(nativeTheme.themeSource).toBe('light');
        });

        it('centers the window when its saved display is disconnected', () => {
            (store.get as jest.Mock).mockImplementation((key: string) =>
                key === WINDOW_BOUNDS
                    ? { x: -1100, y: 20, width: 1000, height: 650 }
                    : undefined
            );

            const mainWindow = createWindowViaOnReady();

            expect(BrowserWindow).toHaveBeenCalledWith(
                expect.not.objectContaining({ x: expect.any(Number) })
            );
            expect(mainWindow.center).toHaveBeenCalledTimes(1);
        });

        it('restores bounds on a connected secondary display', () => {
            const bounds = { x: -1100, y: 20, width: 1000, height: 650 };
            jest.mocked(screen.getAllDisplays).mockReturnValueOnce([
                screen.getPrimaryDisplay(),
                {
                    ...screen.getPrimaryDisplay(),
                    workArea: { x: -1280, y: 0, width: 1280, height: 720 },
                },
            ]);
            (store.get as jest.Mock).mockImplementation((key: string) =>
                key === WINDOW_BOUNDS ? bounds : undefined
            );

            const mainWindow = createWindowViaOnReady();

            expect(BrowserWindow).toHaveBeenCalledWith(
                expect.objectContaining(bounds)
            );
            expect(mainWindow.center).not.toHaveBeenCalled();
        });

        it('shows the window at did-finish-load when ready-to-show has not come yet', () => {
            storeStartupWindowMode('maximized');
            const mainWindow = createWindowViaOnReady();

            expect(BrowserWindow).toHaveBeenCalledWith(
                expect.objectContaining({
                    show: false,
                    backgroundColor: '#1f1f23',
                })
            );
            const [loadHandler] = mainWindow.webContents.once.mock.calls
                .filter(([eventName]) => eventName === 'did-finish-load')
                .map(([, handler]) => handler);
            loadHandler();

            expect(mainWindow.maximize).toHaveBeenCalledTimes(1);
            expect(mainWindow.show).toHaveBeenCalledTimes(1);

            // The later ready-to-show is a no-op.
            fireReadyToShow(mainWindow);
            expect(mainWindow.show).toHaveBeenCalledTimes(1);
            expect(mainWindow.maximize).toHaveBeenCalledTimes(1);
        });

        // 5-LANCEMENT-CARTE-PREPARE-SES-PROGRAMMES-F4.
        it('shows the window as soon as it is created on Windows, maximized first, before its page is asked for', () => {
            on('win32');
            storeStartupWindowMode('maximized');

            const mainWindow = createWindowViaOnReady();

            expect(BrowserWindow).toHaveBeenCalledWith(
                expect.objectContaining({
                    show: false,
                    backgroundColor: '#1f1f23',
                })
            );
            expect(mainWindow.show).toHaveBeenCalledTimes(1);
            expect(mainWindow.maximize).toHaveBeenCalledTimes(1);
            expect(
                mainWindow.maximize.mock.invocationCallOrder[0]
            ).toBeLessThan(mainWindow.show.mock.invocationCallOrder[0]);
            expect(mainWindow.loadURL).not.toHaveBeenCalled();
            expect(mainWindow.loadFile).not.toHaveBeenCalled();
        });

        it('creates the window fullscreen when the stored mode says so', () => {
            storeStartupWindowMode('fullscreen');

            const mainWindow = createWindowViaOnReady();
            // Windows/Linux honour the constructor option while the window
            // is still hidden.
            mainWindow.isFullScreen.mockReturnValue(true);

            // Still created hidden: fullscreen is entered before the first
            // paint, and ready-to-show reveals it like any other launch.
            expect(BrowserWindow).toHaveBeenCalledWith(
                expect.objectContaining({ fullscreen: true, show: false })
            );
            fireReadyToShow(mainWindow);
            expect(mainWindow.maximize).not.toHaveBeenCalled();
            expect(mainWindow.show).toHaveBeenCalledTimes(1);
            // Already fullscreen: no second request, which would animate a
            // toggle on top of the one that took.
            expect(mainWindow.setFullScreen).not.toHaveBeenCalled();
        });

        it('repeats the fullscreen request after show() where the constructor option did not take', () => {
            storeStartupWindowMode('fullscreen');

            const mainWindow = createWindowViaOnReady();
            // macOS: an NSWindow only toggles fullscreen once it is on
            // screen, so a hidden window ignores the constructor option.
            mainWindow.isFullScreen.mockReturnValue(false);

            fireReadyToShow(mainWindow);

            expect(mainWindow.setFullScreen).toHaveBeenCalledTimes(1);
            expect(mainWindow.setFullScreen).toHaveBeenCalledWith(true);
            // Registered with the transition tracker, so an F11 pressed
            // during the animation is decided against this target and
            // leaves fullscreen instead of requesting it again.
            expect(
                getPendingFullScreenTarget(
                    mainWindow as unknown as Electron.BrowserWindow
                )
            ).toBe(true);
            expect(mainWindow.show.mock.invocationCallOrder[0]).toBeLessThan(
                mainWindow.setFullScreen.mock.invocationCallOrder[0]
            );
        });

        it('maximizes only once the window is ready to show, before revealing it', () => {
            storeStartupWindowMode('maximized');

            const mainWindow = createWindowViaOnReady();

            expect(BrowserWindow).toHaveBeenCalledWith(
                expect.not.objectContaining({ fullscreen: true })
            );
            // maximize() on a hidden window shows it — a blank flash if it
            // ran here.
            expect(mainWindow.maximize).not.toHaveBeenCalled();

            fireReadyToShow(mainWindow);

            expect(mainWindow.maximize).toHaveBeenCalledTimes(1);
            expect(mainWindow.show).toHaveBeenCalledTimes(1);
            expect(
                mainWindow.maximize.mock.invocationCallOrder[0]
            ).toBeLessThan(mainWindow.show.mock.invocationCallOrder[0]);
        });

        it('lets --fullscreen override the stored mode for this launch without persisting it', () => {
            storeStartupWindowMode('maximized');
            mockHasSwitch.mockImplementation((name) => name === 'fullscreen');

            const mainWindow = createWindowViaOnReady();

            expect(BrowserWindow).toHaveBeenCalledWith(
                expect.objectContaining({ fullscreen: true })
            );
            fireReadyToShow(mainWindow);
            expect(mainWindow.maximize).not.toHaveBeenCalled();
            expect(store.set).not.toHaveBeenCalledWith(
                'startupWindowMode',
                expect.anything()
            );
        });

        it('consumes --fullscreen with the first window so a window re-created later follows the stored setting', () => {
            storeStartupWindowMode('maximized');
            mockHasSwitch.mockImplementation((name) => name === 'fullscreen');

            const firstWindow = createWindowViaOnReady();
            expect(BrowserWindow).toHaveBeenLastCalledWith(
                expect.objectContaining({ fullscreen: true })
            );
            fireReadyToShow(firstWindow);

            // The user left fullscreen and closed the only window; the
            // process survived and the Dock brings the window back.
            const appInternals = getAppInternals();
            appInternals.mainWindow = null;
            const secondWindow = createMockMainWindow();
            (BrowserWindow as unknown as jest.Mock).mockReturnValue(
                secondWindow
            );

            App.ensureMainWindow();

            expect(BrowserWindow).toHaveBeenCalledTimes(2);
            expect(BrowserWindow).toHaveBeenLastCalledWith(
                expect.not.objectContaining({ fullscreen: true })
            );
            fireReadyToShow(secondWindow);
            expect(secondWindow.setFullScreen).not.toHaveBeenCalled();
            expect(secondWindow.maximize).toHaveBeenCalledTimes(1);
        });

        it('treats a hand-edited unknown stored mode as a plain window', () => {
            storeStartupWindowMode('kiosk');

            const mainWindow = createWindowViaOnReady();

            expect(BrowserWindow).toHaveBeenCalledWith(
                expect.not.objectContaining({ fullscreen: true })
            );
            fireReadyToShow(mainWindow);
            expect(mainWindow.maximize).not.toHaveBeenCalled();
        });
    });

    describe('window bounds persistence', () => {
        const bounds = { x: 1, y: 2, width: 3, height: 4 };

        function createWindowViaOnReady(): MockMainWindow {
            const mainWindow = createMockMainWindow();
            mainWindow.getNormalBounds.mockReturnValue(bounds);
            (BrowserWindow as unknown as jest.Mock).mockReturnValue(mainWindow);
            getAppInternals().onReady();
            return mainWindow;
        }

        // Every listener of the event fires.
        function fireHandlers(
            calls: Array<[string, (...args: unknown[]) => void]>,
            eventName: string,
            ...args: unknown[]
        ): void {
            const handlers = calls
                .filter(([name]) => name === eventName)
                .map(([, handler]) => handler);

            expect(handlers.length).toBeGreaterThanOrEqual(1);
            for (const handler of handlers) {
                handler(...args);
            }
        }

        function fireWindowEvent(win: MockMainWindow, eventName: string): void {
            fireHandlers(win.on.mock.calls, eventName);
        }

        it('names the right-click menu of a text field in French (Aurora is French only)', () => {
            const mainWindow = createWindowViaOnReady();
            const popup = jest.fn();
            jest.mocked(Menu.buildFromTemplate).mockReturnValueOnce({
                popup,
            } as unknown as Electron.Menu);

            fireHandlers(
                mainWindow.webContents.on.mock.calls,
                'context-menu',
                {},
                {
                    isEditable: true,
                    editFlags: {
                        canCut: true,
                        canCopy: true,
                        canPaste: true,
                        canSelectAll: true,
                    },
                }
            );

            const template = jest
                .mocked(Menu.buildFromTemplate)
                .mock.calls.at(-1)![0] as Electron.MenuItemConstructorOptions[];
            expect(template.map((item) => item.label)).toEqual([
                'Couper',
                'Copier',
                'Coller',
                undefined,
                'Tout sélectionner',
            ]);
            expect(popup).toHaveBeenCalledTimes(1);
        });

        it('persists the bounds, and nothing else, when the window closes', () => {
            const mainWindow = createWindowViaOnReady();

            fireWindowEvent(mainWindow, 'close');

            expect((store.set as jest.Mock).mock.calls).toEqual([
                ['windowBounds', bounds],
            ]);
        });

        it('persists the bounds on before-quit', () => {
            const mainWindow = createMockMainWindow();
            mainWindow.getNormalBounds.mockReturnValue(bounds);
            (BrowserWindow as unknown as jest.Mock).mockReturnValue(mainWindow);
            (electronApp.isReady as jest.Mock).mockReturnValue(true);
            App.main(electronApp, BrowserWindow);

            fireHandlers(
                (electronApp.on as jest.Mock).mock.calls,
                'before-quit'
            );

            expect(store.set).toHaveBeenCalledWith('windowBounds', bounds);
        });
    });

    describe('renderer reload recovery', () => {
        const rendererRoot = path.dirname(
            path.resolve(__dirname, '..', 'web', 'index.html')
        );
        const routedUrl = pathToFileURL(
            path.join(rendererRoot, 'workspace', 'sources')
        ).href;

        function fireWebContentsEvent(
            win: MockMainWindow,
            eventName: string,
            ...args: unknown[]
        ): void {
            const handlers = win.webContents.on.mock.calls
                .filter(([name]) => name === eventName)
                .map(([, handler]) => handler);

            expect(handlers).toHaveLength(1);
            handlers[0](...args);
        }

        function createPackagedWindow(): MockMainWindow {
            process.env.ELECTRON_IS_DEV = '0';
            const mainWindow = createMockMainWindow();
            (BrowserWindow as unknown as jest.Mock).mockReturnValue(mainWindow);
            getAppInternals().onReady();
            return mainWindow;
        }

        it('re-loads the packaged index with the route a failed file:// reload named', () => {
            const mainWindow = createPackagedWindow();

            fireWebContentsEvent(
                mainWindow,
                'did-fail-load',
                {},
                -6,
                'ERR_FILE_NOT_FOUND',
                routedUrl,
                true
            );
            // Deferred to the error page's dom-ready, or the new document
            // never paints.
            expect(mainWindow.loadFile).not.toHaveBeenCalled();
            fireWebContentsEvent(mainWindow, 'dom-ready');

            expect(mainWindow.loadFile).toHaveBeenCalledWith(
                path.join(rendererRoot, 'index.html'),
                { query: { restoreRoute: 'workspace/sources' } }
            );
        });

        it('sends a renderer-initiated reload of a routed URL to the index instead of cancelling it', () => {
            const mainWindow = createPackagedWindow();
            const event = { preventDefault: jest.fn() };

            fireWebContentsEvent(mainWindow, 'will-navigate', event, routedUrl);

            expect(event.preventDefault).toHaveBeenCalled();
            expect(mainWindow.loadFile).toHaveBeenCalledWith(
                path.join(rendererRoot, 'index.html'),
                { query: { restoreRoute: 'workspace/sources' } }
            );
            expect(shell.openExternal).not.toHaveBeenCalled();
        });

        it('still opens external URLs in the browser and blocks other navigations', () => {
            const mainWindow = createPackagedWindow();
            const external = { preventDefault: jest.fn() };
            const foreignFile = { preventDefault: jest.fn() };

            fireWebContentsEvent(
                mainWindow,
                'will-navigate',
                external,
                'https://example.com/'
            );
            fireWebContentsEvent(
                mainWindow,
                'will-navigate',
                foreignFile,
                pathToFileURL(path.join(rendererRoot, '..', 'other')).href
            );

            expect(external.preventDefault).toHaveBeenCalled();
            expect(shell.openExternal).toHaveBeenCalledWith(
                'https://example.com/'
            );
            expect(foreignFile.preventDefault).toHaveBeenCalled();
            expect(mainWindow.loadFile).not.toHaveBeenCalled();
        });
    });

    it('creates the main window immediately when Electron is already ready', () => {
        const mainWindow = createMockMainWindow();
        (BrowserWindow as unknown as jest.Mock).mockReturnValue(mainWindow);
        (electronApp.isReady as jest.Mock).mockReturnValue(true);

        App.main(electronApp, BrowserWindow);

        expect(BrowserWindow).toHaveBeenCalled();
        expect(electronApp.on).not.toHaveBeenCalledWith(
            'ready',
            expect.any(Function)
        );
        expect(mainWindow.loadURL).not.toHaveBeenCalled();
        expect(mainWindow.loadFile).not.toHaveBeenCalled();
    });

    it('runs a main-window listener immediately when a window already exists', () => {
        const mainWindow = createMockMainWindow();
        (BrowserWindow as unknown as jest.Mock).mockReturnValue(mainWindow);
        (electronApp.isReady as jest.Mock).mockReturnValue(true);
        App.main(electronApp, BrowserWindow);
        const listener = jest.fn();

        App.onMainWindowCreated(
            listener as unknown as (mainWindow: Electron.BrowserWindow) => void
        );

        expect(listener).toHaveBeenCalledWith(mainWindow);
    });

    // Anything caching the window (download-broadcast) must be handed the
    // rebuilt one.
    it('re-runs main-window listeners when the window is rebuilt', () => {
        const firstWindow = createMockMainWindow();
        (BrowserWindow as unknown as jest.Mock).mockReturnValue(firstWindow);
        (electronApp.isReady as jest.Mock).mockReturnValue(true);
        App.main(electronApp, BrowserWindow);
        const listener = jest.fn();
        App.onMainWindowCreated(
            listener as unknown as (mainWindow: Electron.BrowserWindow) => void
        );
        listener.mockClear();

        // The 'closed' handler clears the reference.
        getAppInternals().mainWindow = null;
        const secondWindow = createMockMainWindow();
        (BrowserWindow as unknown as jest.Mock).mockReturnValue(secondWindow);

        App.ensureMainWindow();

        expect(listener).toHaveBeenCalledTimes(1);
        expect(listener).toHaveBeenCalledWith(secondWindow);
    });

    it('clears only service worker registrations and cache storage', async () => {
        await clearElectronServiceWorkerStorage();

        expect(mockClearStorageData).toHaveBeenCalledWith({
            storages: ['serviceworkers', 'cachestorage'],
        });
    });
});
