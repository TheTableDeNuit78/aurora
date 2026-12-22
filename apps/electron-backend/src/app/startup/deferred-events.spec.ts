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
jest.mock('../database/connection', () => ({
    initDatabase: jest.fn(),
    getDatabase: jest.fn(async () => ({})),
}));
jest.mock('../events/database.events', () =>
    mockEvents('bootstrapDatabaseEvents')
);
jest.mock('../events/database/downloads.events', () => ({
    resetStaleDownloads: jest.fn(),
    setMainWindow: jest.fn(),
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
jest.mock('../events/cast.events', () => ({
    castService: { status: null },
    onCastStatus: jest.fn(),
    registerCastEvents: jest.fn(),
    shutdownCast: jest.fn(),
    stopCastBeforeQuit: jest.fn(() => null),
}));
jest.mock('../events/connectivity-guard.events', () => ({
    registerConnectivityGuardHandlers: jest.fn(),
}));
jest.mock('../services/debug-trace', () => ({ traceStartupPhase: jest.fn() }));
jest.mock('../services/database-worker-client', () => ({
    databaseWorkerClient: {
        prewarm: jest.fn(),
        shutdown: jest.fn(),
        request: jest.fn(async () => ({ success: true })),
    },
}));
jest.mock('../events/external-player-position-save', () => ({
    connectExternalPositionWriter: jest.fn(),
    flushExternalPlayerPositions: jest.fn(() => null),
}));
jest.mock('../services/held-writes', () => ({
    settleHeldWrites: jest.fn(() => null),
}));
jest.mock('../services/hosted-mirror-signal', () => ({
    pcPositionSaved: jest.fn(),
}));
jest.mock('./login-shell-path', () => ({ scheduleDeferredFixPath: jest.fn() }));
jest.mock('../services/hosted-server.service', () => ({
    connectHostedTv: jest.fn(),
    hostedTvStatusChanged: jest.fn(),
    stopHostedServerForRestart: jest.fn(),
}));
jest.mock('../events/source-sync.events', () => ({
    registerSourceSyncEvents: jest.fn(),
}));
jest.mock('../events/firebase-backup.events', () => ({
    registerFirebaseBackupEvents: jest.fn(),
    startFirebaseBackup: jest.fn(),
    stopFirebaseBackup: jest.fn(),
    // Without a backup, the local wait comes back as it is.
    withFirebaseBackupBeforeQuit: jest.fn(
        (local: Promise<void> | null) => local
    ),
}));
jest.mock('../events/firebase-backup-lists.events', () => ({
    registerFirebaseBackupListsEvents: jest.fn(),
}));
jest.mock('../services/french-audio-listening.instance', () => ({
    startFrenchAudioListening: jest.fn(),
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

    it('registers the TV (C228 d), stops its relays with the other services, and lets the quit wait for its last second', async () => {
        const deferred = require('./deferred-events');
        const cast = require('../events/cast.events');
        const {
            databaseWorkerClient,
        } = require('../services/database-worker-client');
        cast.registerCastEvents.mockClear();
        cast.shutdownCast.mockClear();
        databaseWorkerClient.shutdown.mockClear();

        deferred.bootstrapDeferredEvents({
            appVersion: '0.25.0',
            windowCloseGuard: {},
            closeToTray: null,
        });
        expect(cast.registerCastEvents).toHaveBeenCalledTimes(1);
        expect(cast.shutdownCast).not.toHaveBeenCalled();

        // Nothing on the TV: the quit goes on at once.
        expect(deferred.beforeQuitDeferredServices()).toBeNull();
        // A film on the TV: the quit waits for what the TV service gives.
        const lastSecond = Promise.resolve();
        cast.stopCastBeforeQuit.mockReturnValueOnce(lastSecond);
        expect(deferred.beforeQuitDeferredServices()).toBe(lastSecond);

        deferred.shutdownDeferredServices();
        expect(cast.shutdownCast).toHaveBeenCalledTimes(1);
        expect(cast.shutdownCast.mock.invocationCallOrder[0]).toBeLessThan(
            databaseWorkerClient.shutdown.mock.invocationCallOrder[0]
        );
    });

    it('hands the PC’s TV service to its server for the phone, and the TV’s state to the phone’s bar (C249 b)', () => {
        const deferred = require('./deferred-events');
        const cast = require('../events/cast.events');
        const hosted = require('../services/hosted-server.service');
        cast.onCastStatus.mockClear();
        hosted.connectHostedTv.mockClear();

        deferred.bootstrapDeferredEvents({
            appVersion: '0.25.0',
            windowCloseGuard: {},
            closeToTray: null,
        });
        // The same service as the PC's « Sur la télé » button: the same TVs,
        // the same address checks, the same saved positions.
        expect(hosted.connectHostedTv).toHaveBeenCalledTimes(1);
        expect(hosted.connectHostedTv).toHaveBeenCalledWith(cast.castService);
        expect(cast.onCastStatus).toHaveBeenCalledWith(
            hosted.hostedTvStatusChanged
        );
        // After the TV's events exist: a phone's request finds them ready.
        expect(
            cast.registerCastEvents.mock.invocationCallOrder[0]
        ).toBeLessThan(hosted.connectHostedTv.mock.invocationCallOrder[0]);
    });

    it('a film in MPV or VLC (3R-POSITION-ARRET): the PC writes its resume point through the worker once the schema is ready, then tells the server mirror', async () => {
        const deferred = require('./deferred-events');
        const saver = require('../events/external-player-position-save');
        const { getDatabase } = require('../database/connection');
        const {
            databaseWorkerClient,
        } = require('../services/database-worker-client');
        const { pcPositionSaved } = require('../services/hosted-mirror-signal');
        saver.connectExternalPositionWriter.mockClear();
        getDatabase.mockClear();
        databaseWorkerClient.request.mockClear();

        deferred.bootstrapDeferredEvents({
            appVersion: '0.25.0',
            windowCloseGuard: {},
            closeToTray: null,
        });
        expect(saver.connectExternalPositionWriter).toHaveBeenCalledTimes(1);
        const writer = saver.connectExternalPositionWriter.mock.calls[0][0];
        expect(writer.onSaved).toBe(pcPositionSaved);

        const data = {
            contentXtreamId: 7,
            contentType: 'vod',
            positionSeconds: 63,
        };
        await expect(writer.save('pl-1', data)).resolves.toBeUndefined();
        expect(databaseWorkerClient.request).toHaveBeenCalledWith(
            'DB_SAVE_PLAYBACK_POSITION',
            { playlistId: 'pl-1', data }
        );
        expect(getDatabase.mock.invocationCallOrder[0]).toBeLessThan(
            databaseWorkerClient.request.mock.invocationCallOrder[0]
        );

        // A failed write reaches the saver, which retries it once.
        databaseWorkerClient.request.mockRejectedValueOnce(new Error('locked'));
        await expect(writer.save('pl-1', data)).rejects.toThrow('locked');
    });

    it('the quit waits for the TV, MPV or VLC, and the page’s last write all together (3R-POSITION-ARRET)', async () => {
        const deferred = require('./deferred-events');
        const cast = require('../events/cast.events');
        const saver = require('../events/external-player-position-save');
        const held = require('../services/held-writes');

        // MPV alone: the quit waits for its last second, nothing else.
        const mpvLast = Promise.resolve();
        saver.flushExternalPlayerPositions.mockReturnValueOnce(mpvLast);
        expect(deferred.beforeQuitDeferredServices()).toBe(mpvLast);

        // The page's write alone.
        const pageLast = Promise.resolve();
        held.settleHeldWrites.mockReturnValueOnce(pageLast);
        expect(deferred.beforeQuitDeferredServices()).toBe(pageLast);

        // All three: the quit goes on only once each has settled.
        const ends: Array<() => void> = [];
        const pending = () =>
            new Promise<void>((resolve) => ends.push(() => resolve()));
        cast.stopCastBeforeQuit.mockReturnValueOnce(pending());
        saver.flushExternalPlayerPositions.mockReturnValueOnce(pending());
        held.settleHeldWrites.mockReturnValueOnce(pending());
        let done = false;
        void deferred.beforeQuitDeferredServices().then(() => (done = true));

        for (const end of ends) {
            await new Promise((next) => setImmediate(next));
            expect(done).toBe(false);
            end();
        }
        await new Promise((next) => setImmediate(next));
        expect(done).toBe(true);

        // Nothing anywhere: the quit goes on at once.
        expect(deferred.beforeQuitDeferredServices()).toBeNull();
    });

    it('repairs, resumes and stops no recording: the recordings left Aurora (C125)', async () => {
        const deferred = require('./deferred-events');
        await expect(
            deferred.finishStartupAfterFirstLoad()
        ).resolves.toBeUndefined();
        expect(() => deferred.shutdownDeferredServices()).not.toThrow();

        // The startup's code, its comments taken out, names no recording:
        // neither the stale-row repair, nor the guide-scheduled captures,
        // nor their window broadcaster.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { readFileSync } = require('node:fs');
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { resolve } = require('node:path');
        const code = readFileSync(
            resolve(__dirname, 'deferred-events.ts'),
            'utf8'
        )
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
        // « recording », not « record »: the file types its handles as a
        // TypeScript Record.
        expect(code).not.toMatch(/recording/i);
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

    it('the Firebase backup (3R-FIREBASE): its commands at once, its start last, its last send after the local waits, and a server restart leaves it running', async () => {
        const deferred = require('./deferred-events');
        const backup = require('../events/firebase-backup.events');
        const fill = require('../services/series-backdrop-fill.instance');
        const { initDatabase } = require('../database/connection');
        const sync = require('../events/source-sync.events');
        const saver = require('../events/external-player-position-save');
        for (const mock of [
            backup.registerFirebaseBackupEvents,
            backup.startFirebaseBackup,
            backup.stopFirebaseBackup,
            backup.withFirebaseBackupBeforeQuit,
            fill.startSeriesBackdropFill,
            initDatabase,
            sync.registerSourceSyncEvents,
        ])
            mock.mockClear();

        // The commands of Settings → Backup exist with the window; nothing starts.
        deferred.bootstrapDeferredEvents({
            appVersion: '0.25.0',
            windowCloseGuard: {},
            closeToTray: null,
        });
        expect(backup.registerFirebaseBackupEvents).toHaveBeenCalledTimes(1);
        expect(backup.startFirebaseBackup).not.toHaveBeenCalled();

        // Started last: after the base and the series backdrops.
        await deferred.finishStartupAfterFirstLoad();
        expect(backup.startFirebaseBackup).toHaveBeenCalledTimes(1);
        const started = backup.startFirebaseBackup.mock.invocationCallOrder[0];
        expect(started).toBeGreaterThan(
            initDatabase.mock.invocationCallOrder[0]
        );
        expect(started).toBeGreaterThan(
            fill.startSeriesBackdropFill.mock.invocationCallOrder[0]
        );

        // The quit: the last send waits for the local waits, then the result is the backup's.
        const local = Promise.resolve();
        const withBackup = Promise.resolve();
        saver.flushExternalPlayerPositions.mockReturnValueOnce(local);
        backup.withFirebaseBackupBeforeQuit.mockReturnValueOnce(withBackup);
        expect(deferred.beforeQuitDeferredServices()).toBe(withBackup);
        expect(backup.withFirebaseBackupBeforeQuit).toHaveBeenLastCalledWith(
            local
        );
        // Nothing local: the backup still gets its say (null).
        deferred.beforeQuitDeferredServices();
        expect(backup.withFirebaseBackupBeforeQuit).toHaveBeenLastCalledWith(
            null
        );

        // The phone's server restarts (source sync): the backup keeps running.
        const restart = sync.registerSourceSyncEvents.mock.calls[0][0];
        await restart();
        deferred.shutdownDeferredServices();
        expect(backup.stopFirebaseBackup).not.toHaveBeenCalled();
    });
});
