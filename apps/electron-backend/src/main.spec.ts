/**
 * The order of the start (main.ts): the page first. The phone's server is
 * another process; waited for, it kept the window hidden until it answered,
 * up to 20 s, at every start of a PC that shares its library
 * (5-LANCEMENT-SERVEUR-TELEPHONE-SANS-ATTENDRE-F4, 23 Dec 2026).
 */
const mockStoreGet = jest.fn();
const mockLoadMainWindow = jest.fn();
const mockRestoreHostedServer = jest.fn();
const mockFinishStartup = jest.fn();

jest.mock('electron', () => ({
    app: { setName: jest.fn(), quit: jest.fn(), whenReady: async () => null },
    BrowserWindow: jest.fn(),
    ipcMain: {},
}));
jest.mock('./app/app', () => ({
    __esModule: true,
    default: {
        main: jest.fn(),
        mainWindow: null,
        loadMainWindow: mockLoadMainWindow,
        onMainWindowCreated: jest.fn(),
    },
}));
jest.mock('./app/services/store.service', () => ({
    HOSTED_SERVER_ENABLED: 'HOSTED_SERVER_ENABLED',
    store: { get: mockStoreGet },
}));
jest.mock('./app/services/hosted-server.service', () => ({
    registerHostedServerEvents: jest.fn(),
    restoreHostedServer: mockRestoreHostedServer,
    stopHostedServerOnQuit: jest.fn(),
}));
jest.mock('./app/startup/deferred-bootstrap', () => ({
    createDeferredBootstrap: () => ({
        module: null,
        armOn: jest.fn(),
        trigger: async () => ({
            module: { finishStartupAfterFirstLoad: mockFinishStartup },
        }),
    }),
}));
// The rest of the start, stubbed so no profile, menu or network is touched.
jest.mock('./app/services/electron-profile-bootstrap', () => ({}));
jest.mock('./app/events/squirrel.events', () => ({
    __esModule: true,
    default: { handleEvents: () => false },
}));
jest.mock('./app/events/playlist-open.events', () => ({
    __esModule: true,
    default: { bootstrapPlaylistOpenEvents: jest.fn() },
}));
jest.mock('./app/events/window.events', () => ({
    __esModule: true,
    default: { bootstrapWindowEvents: jest.fn() },
}));
jest.mock('./app/services/debug-trace', () => ({
    isPerformanceCaptureEnabled: () => false,
    isSqlStatementCountEnabled: () => false,
    isStartupTraceEnabled: () => false,
    performanceCounters: {},
    traceStartupPhase: jest.fn(),
}));
jest.mock('./app/services/performance-counters', () => ({
    registerPerformanceCountersHandler: jest.fn(),
}));
jest.mock('./app/services/main-sql-statement-count', () => ({
    countMainProcessSqlStatements: jest.fn(),
}));
jest.mock('./app/services/compile-cache', () => ({
    readCompileCacheOutcome: jest.fn(),
}));
jest.mock('./app/util/network-defaults', () => ({
    applyElectronNetworkDefaults: jest.fn(),
}));
jest.mock('./app/services/media-redemand-gate', () => ({
    registerMediaRedemandGate: jest.fn(),
}));
jest.mock('./app/services/request-header-overrides.service', () => ({
    registerStaticHeaderShims: jest.fn(),
}));
jest.mock('./app/services/moved-pictures', () => ({
    keptMovedSites: jest.fn(),
    redirectMovedPictures: jest.fn(),
}));
jest.mock('./app/services/window-close-guard.service', () => ({
    bootstrapWindowCloseGuard: jest.fn(),
}));
jest.mock('./app/services/close-to-tray.service', () => ({
    bootstrapCloseToTray: jest.fn(),
}));
jest.mock('./app/services/application-menu', () => ({
    installApplicationMenu: jest.fn(),
}));
jest.mock('./app/services/native-title-bar', () => ({
    hideNativeMenuBar: jest.fn(),
}));
jest.mock('./app/services/fallen-window', () => ({
    reviveFallenWindow: jest.fn(),
}));
jest.mock('./app/services/app-user-model-id', () => ({
    applyAppUserModelId: jest.fn(),
}));
jest.mock('./app/services/error-journal-install', () => ({
    installErrorJournal: jest.fn(),
}));
jest.mock('./app/services/single-instance', () => ({
    acquireSingleInstanceLock: () => true,
}));
jest.mock('./app/services/quit-hold', () => ({
    holdQuitUntilSettled: jest.fn(),
}));
jest.mock('./app/services/playlist-open-request', () => ({
    createPlaylistOpenRequest: jest.fn(),
    extractPlaylistOpenRequestsFromArgv: () => [],
    playlistOpenRequests: { enqueueAll: jest.fn() },
}));

/** Runs main.ts, as Electron does, until nothing is left to run. */
async function startAurora(sharesItsLibrary: boolean): Promise<void> {
    mockStoreGet.mockImplementation((key: string, fallback: unknown) =>
        key === 'HOSTED_SERVER_ENABLED' ? sharesItsLibrary : fallback
    );
    jest.isolateModules(() => {
        require('./main');
    });
    for (let turn = 0; turn < 5; turn += 1) {
        await new Promise((resolve) => setImmediate(resolve));
    }
}

describe('the start of Aurora', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockLoadMainWindow.mockResolvedValue(undefined);
        mockFinishStartup.mockResolvedValue(undefined);
    });

    it("loads the page, then finishes, while the phone's server is still starting", async () => {
        mockRestoreHostedServer.mockReturnValue(new Promise(() => undefined));

        await startAurora(true);

        expect(mockRestoreHostedServer).toHaveBeenCalledTimes(1);
        expect(mockLoadMainWindow).toHaveBeenCalledTimes(1);
        expect(mockLoadMainWindow.mock.invocationCallOrder[0]).toBeLessThan(
            mockRestoreHostedServer.mock.invocationCallOrder[0]
        );
        expect(mockFinishStartup).toHaveBeenCalledTimes(1);
    });

    it("starts the phone's server while the page is still loading", async () => {
        mockLoadMainWindow.mockReturnValue(new Promise(() => undefined));
        mockRestoreHostedServer.mockResolvedValue({ state: 'running' });

        await startAurora(true);

        expect(mockRestoreHostedServer).toHaveBeenCalledTimes(1);
    });

    it("finishes the start, and says it, when the phone's server fails", async () => {
        const said = jest.spyOn(console, 'error').mockImplementation();
        const failure = new Error('no process');
        mockRestoreHostedServer.mockRejectedValue(failure);

        await startAurora(true);

        expect(said).toHaveBeenCalledWith(
            "The phone's server could not start:",
            failure
        );
        expect(mockFinishStartup).toHaveBeenCalledTimes(1);
        said.mockRestore();
    });

    it("starts no phone's server on a PC that does not share its library", async () => {
        await startAurora(false);

        expect(mockRestoreHostedServer).not.toHaveBeenCalled();
        expect(mockLoadMainWindow).toHaveBeenCalledTimes(1);
    });
});
