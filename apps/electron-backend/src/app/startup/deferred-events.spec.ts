/**
 * Aurora has no automatic updates (Hugo, 16 Nov 2026 at 23:35: « Et sup les
 * maj auto aussi »): IPTVnator's updater would fetch and install IPTVnator's
 * own releases over Aurora. The deferred startup must therefore neither load
 * electron-updater nor create the update service nor register its IPC,
 * while still registering every other handler group.
 */

const mockLoaded: string[] = [];
const mockEvents = (name: string) => ({
    __esModule: true,
    default: { [name]: jest.fn() },
});

// Loaded only if something requires them: each records that it was.
jest.mock('electron-updater', () => {
    mockLoaded.push('electron-updater');
    return { autoUpdater: {} };
});
jest.mock('../services/app-update.service', () => {
    mockLoaded.push('app-update.service');
    return { AppUpdateService: jest.fn() };
});
jest.mock('../events/app-update.events', () => {
    mockLoaded.push('app-update.events');
    return mockEvents('bootstrapAppUpdateEvents');
});
jest.mock('../services/app-update-channel', () => {
    mockLoaded.push('app-update-channel');
    return {
        onAppUpdateChannelChange: jest.fn(),
        readStoredAppUpdateChannel: jest.fn(),
    };
});

// The other handler groups, stubbed so no database or network loads.
jest.mock('../events/m3u-source-probe', () => ({
    registerM3uSourceProbe: jest.fn(),
}));
jest.mock('../events/source-probe-control', () => ({
    registerSourceProbeCancellation: jest.fn(),
}));
jest.mock('../app', () => ({
    __esModule: true,
    default: { onMainWindowCreated: jest.fn() },
}));
jest.mock('../database/connection', () => ({ initDatabase: jest.fn() }));
jest.mock('../events/database.events', () =>
    mockEvents('bootstrapDatabaseEvents')
);
jest.mock('../events/database/downloads.events', () => ({
    resetStaleDownloads: jest.fn(),
    setMainWindow: jest.fn(),
}));
jest.mock('../events/database/recording-broadcast', () => ({
    setRecordingsMainWindow: jest.fn(),
}));
jest.mock('../events/database/recording-recovery', () => ({
    reconcileStaleRecordings: jest.fn(),
}));
jest.mock('../events/electron.events', () =>
    mockEvents('bootstrapElectronEvents')
);
jest.mock('../events/embedded-mpv.events', () => ({
    ...mockEvents('bootstrapEmbeddedMpvEvents'),
    shutdownEmbeddedMpv: jest.fn(),
}));
jest.mock('../events/epg.events', () => mockEvents('bootstrapEpgEvents'));
jest.mock('../events/media-keys.events', () => ({
    registerMediaKeysEvents: jest.fn(),
}));
jest.mock('../events/mpv-ipc-endpoint', () => ({
    disposePrivatePlayerIpcEndpoints: jest.fn(),
}));
jest.mock('../events/mpv-session.service', () => ({
    shutdownMpvSession: jest.fn(),
}));
jest.mock('../events/player.events', () => mockEvents('bootstrapPlayerEvents'));
jest.mock('../events/vlc-session.service', () => ({
    shutdownVlcSession: jest.fn(),
}));
jest.mock('../events/playlist.events', () =>
    mockEvents('bootstrapPlaylistEvents')
);
jest.mock('../events/remote-control.events', () =>
    mockEvents('bootstrapRemoteControlEvents')
);
jest.mock('../events/settings.events', () =>
    mockEvents('bootstrapSettingsEvents')
);
jest.mock('../events/shared.events', () => mockEvents('bootstrapSharedEvents'));
jest.mock('../events/stalker.events', () =>
    mockEvents('bootstrapStalkerEvents')
);
jest.mock('../events/xtream.events', () => mockEvents('bootstrapXtreamEvents'));
jest.mock('../events/stream-probe', () => ({
    registerStreamProbeHandlers: jest.fn(),
}));
jest.mock('../events/audio-relay.events', () => ({
    registerAudioRelayEvents: jest.fn(),
    shutdownAudioRelay: jest.fn(),
}));
jest.mock('../events/connectivity-guard.events', () => ({
    registerConnectivityGuardHandlers: jest.fn(),
}));
jest.mock('../services/debug-trace', () => ({ traceStartupPhase: jest.fn() }));
jest.mock('../services/database-worker-client', () => ({
    databaseWorkerClient: { prewarm: jest.fn(), shutdown: jest.fn() },
}));
jest.mock('./login-shell-path', () => ({ scheduleDeferredFixPath: jest.fn() }));
jest.mock('../services/hosted-server.service', () => ({
    stopHostedServerForRestart: jest.fn(),
}));
jest.mock('../events/source-sync.events', () => ({
    registerSourceSyncEvents: jest.fn(),
}));
const mockStartOrder: string[] = [];
jest.mock(
    '../services/scheduled-recordings/scheduled-recordings.instance',
    () => ({
        scheduledRecordings: { shutdown: jest.fn() },
        startScheduledRecordings: jest.fn(async () => {
            mockStartOrder.push('scheduled');
        }),
    })
);
jest.mock('../services/french-audio-listening.instance', () => ({
    startFrenchAudioListening: jest.fn(() => {
        mockStartOrder.push('french-audio');
    }),
    stopFrenchAudioListening: jest.fn(),
}));
jest.mock('../services/series-backdrop-fill.instance', () => ({
    startSeriesBackdropFill: jest.fn(),
    stopSeriesBackdropFill: jest.fn(),
}));

describe('deferred startup without automatic updates', () => {
    it('never loads the updater, and still registers every other group', () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const deferred = require('./deferred-events');
        const handles = deferred.bootstrapDeferredEvents({
            appVersion: '0.25.0',
            windowCloseGuard: {},
            closeToTray: null,
        });

        expect(mockLoaded).toEqual([]);
        expect(handles).toEqual({});
        for (const [path, name] of [
            ['../events/electron.events', 'bootstrapElectronEvents'],
            ['../events/settings.events', 'bootstrapSettingsEvents'],
            ['../events/database.events', 'bootstrapDatabaseEvents'],
            ['../events/epg.events', 'bootstrapEpgEvents'],
            ['../events/remote-control.events', 'bootstrapRemoteControlEvents'],
        ]) {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            expect(require(path).default[name]).toHaveBeenCalledTimes(1);
        }
        // Idea 38: ⏯ ⏭ ⏮ for the embedded mpv.
        expect(
            require('../events/media-keys.events').registerMediaKeysEvents
        ).toHaveBeenCalledTimes(1);
    });

    it('starts the database worker while the window loads, once, before the database is initialised', async () => {
        const deferred = require('./deferred-events');
        const {
            databaseWorkerClient,
        } = require('../services/database-worker-client');
        const { initDatabase } = require('../database/connection');
        databaseWorkerClient.prewarm.mockClear();
        initDatabase.mockClear();

        deferred.bootstrapDeferredEvents({
            appVersion: '0.25.0',
            windowCloseGuard: {},
            closeToTray: null,
        });
        expect(databaseWorkerClient.prewarm).toHaveBeenCalledTimes(1);
        expect(initDatabase).not.toHaveBeenCalled();
        // After the settings are restored: the worker is seeded with the
        // stored "Show French content only", not its default.
        const settings = require('../events/settings.events').default;
        expect(
            databaseWorkerClient.prewarm.mock.invocationCallOrder[0]
        ).toBeGreaterThan(
            settings.bootstrapSettingsEvents.mock.invocationCallOrder.at(-1)
        );

        await deferred.finishStartupAfterFirstLoad();
        expect(databaseWorkerClient.prewarm).toHaveBeenCalledTimes(1);
        expect(initDatabase).toHaveBeenCalledTimes(1);
        // The recordings test reads this order from an empty start.
        mockStartOrder.length = 0;
    });

    it('registers the audio relay, and stops its ffmpeg with the other services', () => {
        const deferred = require('./deferred-events');
        const relay = require('../events/audio-relay.events');
        relay.registerAudioRelayEvents.mockClear();

        deferred.bootstrapDeferredEvents({
            appVersion: '0.25.0',
            windowCloseGuard: {},
            closeToTray: null,
        });
        expect(relay.registerAudioRelayEvents).toHaveBeenCalledTimes(1);
        expect(relay.shutdownAudioRelay).not.toHaveBeenCalled();

        deferred.shutdownDeferredServices();
        expect(relay.shutdownAudioRelay).toHaveBeenCalledTimes(1);
    });

    it('starts the guide-scheduled recordings after the stale-row repair, and stops their ffmpeg at quit', async () => {
        const deferred = require('./deferred-events');
        const recovery = require('../events/database/recording-recovery');
        const scheduled = require('../services/scheduled-recordings/scheduled-recordings.instance');
        recovery.reconcileStaleRecordings.mockImplementation(async () => {
            mockStartOrder.push('repair');
        });

        await deferred.finishStartupAfterFirstLoad();
        expect(mockStartOrder).toEqual(['repair', 'scheduled', 'french-audio']);

        scheduled.scheduledRecordings.shutdown.mockClear();
        deferred.shutdownDeferredServices();
        expect(scheduled.scheduledRecordings.shutdown).toHaveBeenCalledTimes(1);
    });

    it('starts the French-sound listening once the database is ready, and stops it before the worker at quit (C142 a)', async () => {
        const deferred = require('./deferred-events');
        const listening = require('../services/french-audio-listening.instance');
        const { initDatabase } = require('../database/connection');
        const {
            databaseWorkerClient,
        } = require('../services/database-worker-client');
        listening.startFrenchAudioListening.mockClear();
        initDatabase.mockClear();

        await deferred.finishStartupAfterFirstLoad();
        expect(listening.startFrenchAudioListening).toHaveBeenCalledTimes(1);
        expect(
            listening.startFrenchAudioListening.mock.invocationCallOrder[0]
        ).toBeGreaterThan(initDatabase.mock.invocationCallOrder[0]);

        listening.stopFrenchAudioListening.mockClear();
        databaseWorkerClient.shutdown.mockClear();
        deferred.shutdownDeferredServices();
        expect(listening.stopFrenchAudioListening).toHaveBeenCalledTimes(1);
        expect(
            listening.stopFrenchAudioListening.mock.invocationCallOrder[0]
        ).toBeLessThan(
            databaseWorkerClient.shutdown.mock.invocationCallOrder[0]
        );
    });

    it('starts the fill of the series list backdrops once the database is ready, and stops it before the worker at quit (C158 a)', async () => {
        const deferred = require('./deferred-events');
        const fill = require('../services/series-backdrop-fill.instance');
        const { initDatabase } = require('../database/connection');
        const {
            databaseWorkerClient,
        } = require('../services/database-worker-client');
        fill.startSeriesBackdropFill.mockClear();
        initDatabase.mockClear();

        await deferred.finishStartupAfterFirstLoad();
        expect(fill.startSeriesBackdropFill).toHaveBeenCalledTimes(1);
        expect(
            fill.startSeriesBackdropFill.mock.invocationCallOrder[0]
        ).toBeGreaterThan(initDatabase.mock.invocationCallOrder[0]);

        fill.stopSeriesBackdropFill.mockClear();
        databaseWorkerClient.shutdown.mockClear();
        deferred.shutdownDeferredServices();
        expect(fill.stopSeriesBackdropFill).toHaveBeenCalledTimes(1);
        expect(
            fill.stopSeriesBackdropFill.mock.invocationCallOrder[0]
        ).toBeLessThan(
            databaseWorkerClient.shutdown.mock.invocationCallOrder[0]
        );
    });
});
