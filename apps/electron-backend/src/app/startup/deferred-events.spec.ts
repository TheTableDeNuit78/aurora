/**
 * Aurora has no automatic updates (Hugo, 16 Nov 2026 at 23:35: « Et sup les
 * maj auto aussi »): IPTVnator's updater would fetch and install IPTVnator's
 * own releases over Aurora. The deferred startup must therefore neither load
 * electron-updater nor create the update service nor register its IPC,
 * while still registering every other handler group. Since
 * 3R-CODE-MORT-MAJ-DEBRANCHEES-F1 the updater's modules and the dependency
 * are gone: nothing is left to mock, so the first test checks they stay gone.
 */

const mockEvents = (name: string) => ({
    __esModule: true,
    default: { [name]: jest.fn() },
});

/** The updater's modules that left Aurora (3R-CODE-MORT-MAJ-DEBRANCHEES-F1). */
const UPDATER_MODULES = [
    '../services/app-update.service.ts',
    '../services/app-update-channel.ts',
    '../services/app-update-feed.ts',
    '../services/app-update-release-catalog.ts',
    '../services/app-update-release-notes.ts',
    '../events/app-update.events.ts',
];

// Electron's session, for the connections opened ahead (idea 172).
jest.mock('electron', () => ({
    session: { defaultSession: { on: jest.fn(), preconnect: jest.fn() } },
}));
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
}));
jest.mock('../events/database.events', () =>
    mockEvents('bootstrapDatabaseEvents')
);
jest.mock('../events/database/download-game', () => ({
    askGameBeforeStarting: jest.fn(),
}));
jest.mock('../events/database/download-icon', () => ({
    showDownloadsOnIcon: jest.fn(),
}));
jest.mock('../events/database/download-relocate-journal', () => ({
    settleLeftMoves: jest.fn(async () => undefined),
}));
jest.mock('../events/database/download-runtime', () => ({
    holdDownloads: jest.fn(),
}));
jest.mock('../events/database/downloads.events', () => ({
    resetStaleDownloads: jest.fn(),
    setMainWindow: jest.fn(),
}));
jest.mock('../events/electron.events', () =>
    mockEvents('bootstrapElectronEvents')
);
jest.mock('../events/epg.events', () => mockEvents('bootstrapEpgEvents'));
jest.mock('../events/player.events', () => mockEvents('bootstrapPlayerEvents'));
jest.mock('../events/playlist.events', () =>
    mockEvents('bootstrapPlaylistEvents')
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
jest.mock('../events/error-report.events', () => ({
    registerErrorReportHandlers: jest.fn(),
}));
jest.mock('../events/other-player.events', () => ({
    registerOtherPlayerHandlers: jest.fn(),
}));
jest.mock('../events/pc-library.events', () => ({
    registerPcLibraryEvents: jest.fn(),
    setPcLibraryWindow: jest.fn(),
}));
jest.mock('../services/pc-library/pc-library.instance', () => ({
    pcLibrary: { of: 'the app' },
}));
jest.mock('../services/debug-trace', () => ({ traceStartupPhase: jest.fn() }));
jest.mock('../services/database-worker-client', () => ({
    databaseWorkerClient: {
        prewarm: jest.fn(),
        shutdown: jest.fn(),
    },
}));
jest.mock('../services/game/game-mode', () => ({
    followGames: jest.fn(),
    isGameRunning: jest.fn(),
    registerGameMode: jest.fn(),
    stopGameMode: jest.fn(),
}));
jest.mock('../services/held-writes', () => ({
    settleHeldWrites: jest.fn(() => null),
}));
jest.mock('../services/hosted-server.service', () => ({
    connectHostedTv: jest.fn(),
    hostedTvStatusChanged: jest.fn(),
    registerHostedServerEvents: jest.fn(),
    restoreHostedServer: jest.fn(async () => ({ state: 'running' })),
    stopHostedServerOnQuit: jest.fn(),
}));
// A PC that does not share its library, unless a case says it does.
jest.mock('../services/store.service', () => ({
    HOSTED_SERVER_ENABLED: 'HOSTED_SERVER_ENABLED',
    store: { get: jest.fn((_key: string, fallback: unknown) => fallback) },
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
jest.mock('../services/waited-arrival-notices', () => ({
    registerWaitedArrivalNotices: jest.fn(),
}));
jest.mock('../services/french-audio-listening.instance', () => ({
    startFrenchAudioListening: jest.fn(),
    stopFrenchAudioListening: jest.fn(),
}));
jest.mock('../services/sound-tracks-reading.instance', () => ({
    registerSoundTracksReading: jest.fn(),
    stopSoundTracksReading: jest.fn(),
}));
jest.mock('../services/moved-pictures.instance', () => ({
    startMovedPictures: jest.fn(),
    stopMovedPictures: jest.fn(),
}));
jest.mock('../services/series-backdrop-fill.instance', () => ({
    startSeriesBackdropFill: jest.fn(),
    stopSeriesBackdropFill: jest.fn(),
}));
jest.mock('../services/database-set-aside-notice', () => ({
    announceDatabaseSetAside: jest.fn(),
    explainDatabaseNotKept: jest.fn(async () => false),
    installTooRecentDatabaseQuestion: jest.fn(),
    isTooRecentDatabaseQuit: jest.fn(() => false),
}));
jest.mock('../services/database-damage-check', () => ({
    announceDatabaseRebuilt: jest.fn(),
    installDatabaseCheckBeforeOpen: jest.fn(),
    scheduleWeeklyDatabaseCheck: jest.fn(),
}));

describe('deferred startup without automatic updates', () => {
    // The mocked modules live for the whole file: each case counts its own
    // calls, whatever case ran before (shuffled order,
    // 3O-MELANGE-15-SUITES-DEPENDENT-ORDRE-F2).
    beforeEach(() => jest.clearAllMocks());
    it('never loads the updater, and still registers every other group', () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const deferred = require('./deferred-events');
        const handed = deferred.bootstrapDeferredEvents();

        const { existsSync, readFileSync } = require('node:fs');
        const { resolve } = require('node:path');
        expect(
            UPDATER_MODULES.filter((file) =>
                existsSync(resolve(__dirname, file))
            )
        ).toEqual([]);
        const code = readFileSync(
            resolve(__dirname, 'deferred-events.ts'),
            'utf8'
        )
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
        expect(code).not.toMatch(/electron-updater|app-?update/i);
        // Nothing in, nothing out: its context's only reader and its only
        // handle were the updater, and Aurora shows no app version
        // (3R-CODE-MORT-VERSION-APP-F1).
        expect(deferred.bootstrapDeferredEvents).toHaveLength(0);
        expect(handed).toBeUndefined();
        for (const [path, name] of [
            ['../events/electron.events', 'bootstrapElectronEvents'],
            ['../events/settings.events', 'bootstrapSettingsEvents'],
            ['../events/database.events', 'bootstrapDatabaseEvents'],
            ['../events/epg.events', 'bootstrapEpgEvents'],
        ]) {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            expect(require(path).default[name]).toHaveBeenCalledTimes(1);
        }
        const {
            registerErrorReportHandlers,
            // eslint-disable-next-line @typescript-eslint/no-require-imports
        } = require('../events/error-report.events');
        expect(registerErrorReportHandlers).toHaveBeenCalledTimes(1);
        const {
            registerOtherPlayerHandlers,
            // eslint-disable-next-line @typescript-eslint/no-require-imports
        } = require('../events/other-player.events');
        expect(registerOtherPlayerHandlers).toHaveBeenCalledTimes(1);
        const {
            registerPcLibraryEvents,
            // eslint-disable-next-line @typescript-eslint/no-require-imports
        } = require('../events/pc-library.events');
        expect(registerPcLibraryEvents.mock.calls).toEqual([
            [{ of: 'the app' }],
        ]);
    });

    it('registers Windows’ notice of the waited titles on the live main window (4-15-B)', () => {
        const deferred = require('./deferred-events');
        const {
            registerWaitedArrivalNotices,
        } = require('../services/waited-arrival-notices');
        const App = require('../app').default;
        registerWaitedArrivalNotices.mockClear();

        deferred.bootstrapDeferredEvents();

        expect(registerWaitedArrivalNotices).toHaveBeenCalledTimes(1);
        const [getWindow] = registerWaitedArrivalNotices.mock.calls[0];
        // Read at each notice, not at startup: macOS can rebuild the window.
        App.mainWindow = { id: 'rebuilt' };
        expect(getWindow()).toEqual({ id: 'rebuilt' });
        delete App.mainWindow;
    });

    it('binds the downloads’ news, their taskbar icon (idea 197) and « Mes fichiers » to each main window made', () => {
        const deferred = require('./deferred-events');
        const downloads = require('../events/database/downloads.events');
        const icon = require('../events/database/download-icon');
        const files = require('../events/pc-library.events');
        const App = require('../app').default;

        deferred.bootstrapDeferredEvents();

        expect(
            App.onMainWindowCreated.mock.calls.map(
                ([listener]: [unknown]) => listener
            )
        ).toEqual([
            downloads.setMainWindow,
            icon.showDownloadsOnIcon,
            files.setPcLibraryWindow,
        ]);
    });

    it('starts the database worker while the window loads, once, before the database is initialised', async () => {
        const deferred = require('./deferred-events');
        const {
            databaseWorkerClient,
        } = require('../services/database-worker-client');
        const { initDatabase } = require('../database/connection');
        databaseWorkerClient.prewarm.mockClear();
        initDatabase.mockClear();

        deferred.bootstrapDeferredEvents();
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

    it('makes the downloads wait for the end of a game (idea 148) before the first can start, and lets none go as Aurora closes', () => {
        const deferred = require('./deferred-events');
        const databaseEvents = require('../events/database.events').default;
        const downloads = require('../events/database/download-game');
        const {
            holdDownloads,
        } = require('../events/database/download-runtime');
        const game = require('../services/game/game-mode');
        const relay = require('../events/audio-relay.events');

        deferred.bootstrapDeferredEvents();
        expect(game.registerGameMode).toHaveBeenCalledTimes(1);
        expect(downloads.askGameBeforeStarting.mock.calls).toEqual([
            [game.isGameRunning],
        ]);
        expect(game.followGames.mock.calls).toEqual([[holdDownloads]]);
        expect(
            downloads.askGameBeforeStarting.mock.invocationCallOrder[0]
        ).toBeLessThan(
            databaseEvents.bootstrapDatabaseEvents.mock.invocationCallOrder[0]
        );
        expect(game.stopGameMode).not.toHaveBeenCalled();

        // First: what it held would start as the rest stops.
        deferred.shutdownDeferredServices();
        expect(game.stopGameMode.mock.invocationCallOrder[0]).toBeLessThan(
            relay.shutdownAudioRelay.mock.invocationCallOrder[0]
        );
    });

    it('registers the audio relay, and stops its ffmpeg with the other services', () => {
        const deferred = require('./deferred-events');
        const relay = require('../events/audio-relay.events');
        relay.registerAudioRelayEvents.mockClear();

        deferred.bootstrapDeferredEvents();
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

        deferred.bootstrapDeferredEvents();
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

        deferred.bootstrapDeferredEvents();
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

    it('starts the phone’s server on a PC that shares its library, once every handler exists, and waits for it nowhere', async () => {
        const deferred = require('./deferred-events');
        const hosted = require('../services/hosted-server.service');
        const { store } = require('../services/store.service');
        const epgEvents = require('../events/epg.events').default;
        const App = require('../app').default;
        store.get.mockReturnValueOnce(true);
        // Its process answers later, or never.
        hosted.restoreHostedServer.mockReturnValueOnce(
            new Promise(() => undefined)
        );

        // Still nothing handed back: its caller has nothing to wait for.
        expect(deferred.bootstrapDeferredEvents()).toBeUndefined();
        expect(store.get).toHaveBeenCalledWith('HOSTED_SERVER_ENABLED', false);
        expect(hosted.restoreHostedServer).toHaveBeenCalledTimes(1);
        const started = hosted.restoreHostedServer.mock.invocationCallOrder[0];
        for (const registered of [
            hosted.registerHostedServerEvents,
            hosted.connectHostedTv,
            epgEvents.bootstrapEpgEvents,
        ])
            expect(registered.mock.invocationCallOrder[0]).toBeLessThan(
                started
            );
        await expect(
            deferred.finishStartupAfterFirstLoad()
        ).resolves.toBeUndefined();

        // Read at each request, not at startup: macOS can rebuild the window.
        const [getWindow] = hosted.registerHostedServerEvents.mock.calls[0];
        App.mainWindow = { id: 'rebuilt' };
        expect(getWindow()).toEqual({ id: 'rebuilt' });
        delete App.mainWindow;
    });

    it('says a phone’s server that could not start, and goes on', async () => {
        const deferred = require('./deferred-events');
        const hosted = require('../services/hosted-server.service');
        const { store } = require('../services/store.service');
        const said = jest.spyOn(console, 'error').mockImplementation();
        const failure = new Error('no process');
        store.get.mockReturnValueOnce(true);
        hosted.restoreHostedServer.mockRejectedValueOnce(failure);

        deferred.bootstrapDeferredEvents();
        await expect(
            deferred.finishStartupAfterFirstLoad()
        ).resolves.toBeUndefined();
        await new Promise((resolve) => setImmediate(resolve));
        expect(said).toHaveBeenCalledWith(
            "The phone's server could not start:",
            failure
        );
        said.mockRestore();
    });

    it('starts no phone’s server on a PC that does not share its library, its commands there all the same; the quit stops it first', () => {
        const deferred = require('./deferred-events');
        const hosted = require('../services/hosted-server.service');
        const {
            databaseWorkerClient,
        } = require('../services/database-worker-client');

        deferred.bootstrapDeferredEvents();
        expect(hosted.registerHostedServerEvents).toHaveBeenCalledTimes(1);
        expect(hosted.restoreHostedServer).not.toHaveBeenCalled();
        expect(hosted.stopHostedServerOnQuit).not.toHaveBeenCalled();

        deferred.shutdownDeferredServices();
        expect(hosted.stopHostedServerOnQuit).toHaveBeenCalledTimes(1);
        expect(
            hosted.stopHostedServerOnQuit.mock.invocationCallOrder[0]
        ).toBeLessThan(
            databaseWorkerClient.shutdown.mock.invocationCallOrder[0]
        );
    });

    it('opens on the PC the connection the app’s own page wants ahead of a film, no other (idea 172)', () => {
        const deferred = require('./deferred-events');
        const { defaultSession } = require('electron').session;
        deferred.bootstrapDeferredEvents();

        expect(defaultSession.on).toHaveBeenCalledTimes(1);
        const [event, wanted] = defaultSession.on.mock.calls[0];
        expect(event).toBe('preconnect');
        const page = { parent: null };
        wanted({}, 'http://x.example/', true, page);
        // What a trailer's frame hints at, a page gone since, a request
        // without credentials (no connection of ours would serve it).
        wanted({}, 'http://trailer.example/', true, { parent: page });
        wanted({}, 'http://gone.example/', true, null);
        wanted({}, 'http://channel.example/', false, page);
        expect(defaultSession.preconnect.mock.calls).toEqual([
            [{ url: 'http://x.example/' }],
        ]);
    });

    it('starts, stops and waits for no MPV or VLC: those players left Aurora (3R-LECTEURS-P18F-2-3)', () => {
        // The startup's code, its comments taken out, names neither player,
        // nor their sessions, their private sockets or their resume writer.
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
        expect(code).not.toMatch(/mpv|vlc|external-?player/i);
    });

    it('the quit waits for the TV and the page’s last write together (3R-POSITION-ARRET)', async () => {
        const deferred = require('./deferred-events');
        const cast = require('../events/cast.events');
        const held = require('../services/held-writes');

        // The page's write alone: the quit waits for it, nothing else.
        const pageLast = Promise.resolve();
        held.settleHeldWrites.mockReturnValueOnce(pageLast);
        expect(deferred.beforeQuitDeferredServices()).toBe(pageLast);

        // Both: the quit goes on only once each has settled.
        const ends: Array<() => void> = [];
        const pending = () =>
            new Promise<void>((resolve) => ends.push(() => resolve()));
        cast.stopCastBeforeQuit.mockReturnValueOnce(pending());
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
        const sounds = require('../services/sound-tracks-reading.instance');
        expect(sounds.stopSoundTracksReading).not.toHaveBeenCalled();
        deferred.shutdownDeferredServices();
        // A film's file still open is closed before the worker too.
        expect(
            sounds.stopSoundTracksReading.mock.invocationCallOrder[0]
        ).toBeLessThan(
            databaseWorkerClient.shutdown.mock.invocationCallOrder[0]
        );
        expect(listening.stopFrenchAudioListening).toHaveBeenCalledTimes(1);
        expect(
            listening.stopFrenchAudioListening.mock.invocationCallOrder[0]
        ).toBeLessThan(
            databaseWorkerClient.shutdown.mock.invocationCallOrder[0]
        );
    });

    it('starts the fill of the series list backdrops (C158 a) and the search of the moved pictures (idea 55) once the database is ready, and stops them before the worker at quit', async () => {
        const deferred = require('./deferred-events');
        const fill = require('../services/series-backdrop-fill.instance');
        const pictures = require('../services/moved-pictures.instance');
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
        expect(pictures.startMovedPictures).toHaveBeenCalledTimes(1);
        expect(
            pictures.startMovedPictures.mock.invocationCallOrder[0]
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
        expect(pictures.stopMovedPictures).toHaveBeenCalledTimes(1);
        expect(
            pictures.stopMovedPictures.mock.invocationCallOrder[0]
        ).toBeLessThan(
            databaseWorkerClient.shutdown.mock.invocationCallOrder[0]
        );
    });

    it('says a base set aside at this open, once the base is open (4-24)', async () => {
        const deferred = require('./deferred-events');
        const notice = require('../services/database-set-aside-notice');
        const { initDatabase } = require('../database/connection');
        notice.announceDatabaseSetAside.mockClear();
        initDatabase.mockClear();

        await deferred.finishStartupAfterFirstLoad();
        expect(notice.announceDatabaseSetAside).toHaveBeenCalledTimes(1);
        expect(
            notice.announceDatabaseSetAside.mock.invocationCallOrder[0]
        ).toBeGreaterThan(initDatabase.mock.invocationCallOrder[0]);
    });

    it('a base that could not be kept: its box, and nothing else starts on it (4-24)', async () => {
        const deferred = require('./deferred-events');
        const notice = require('../services/database-set-aside-notice');
        const { initDatabase } = require('../database/connection');
        const listening = require('../services/french-audio-listening.instance');
        const backup = require('../events/firebase-backup.events');
        const notKept = new Error('not kept');
        initDatabase.mockRejectedValueOnce(notKept);
        notice.explainDatabaseNotKept.mockResolvedValueOnce(true);
        notice.announceDatabaseSetAside.mockClear();
        listening.startFrenchAudioListening.mockClear();
        backup.startFirebaseBackup.mockClear();

        await expect(
            deferred.finishStartupAfterFirstLoad()
        ).resolves.toBeUndefined();
        expect(notice.explainDatabaseNotKept).toHaveBeenLastCalledWith(notKept);
        expect(notice.announceDatabaseSetAside).not.toHaveBeenCalled();
        expect(listening.startFrenchAudioListening).not.toHaveBeenCalled();
        expect(backup.startFirebaseBackup).not.toHaveBeenCalled();
    });

    it('any other error of the open rises as before (4-24)', async () => {
        const deferred = require('./deferred-events');
        const notice = require('../services/database-set-aside-notice');
        const { initDatabase } = require('../database/connection');
        const busy = Object.assign(new Error('database is locked'), {
            code: 'SQLITE_BUSY',
        });
        initDatabase.mockRejectedValueOnce(busy);
        notice.announceDatabaseSetAside.mockClear();

        await expect(deferred.finishStartupAfterFirstLoad()).rejects.toBe(busy);
        expect(notice.explainDatabaseNotKept).toHaveBeenLastCalledWith(busy);
        expect(notice.isTooRecentDatabaseQuit).toHaveBeenLastCalledWith(busy);
        expect(notice.announceDatabaseSetAside).not.toHaveBeenCalled();
    });

    it('asks about a base of a newer Aurora before any database handler can open it (4-24 b)', () => {
        const deferred = require('./deferred-events');
        const notice = require('../services/database-set-aside-notice');
        const databaseEvents = require('../events/database.events').default;
        const epgEvents = require('../events/epg.events').default;
        notice.installTooRecentDatabaseQuestion.mockClear();
        databaseEvents.bootstrapDatabaseEvents.mockClear();
        epgEvents.bootstrapEpgEvents.mockClear();

        deferred.bootstrapDeferredEvents();
        expect(notice.installTooRecentDatabaseQuestion).toHaveBeenCalledTimes(
            1
        );
        const installed =
            notice.installTooRecentDatabaseQuestion.mock.invocationCallOrder[0];
        expect(installed).toBeLessThan(
            databaseEvents.bootstrapDatabaseEvents.mock.invocationCallOrder[0]
        );
        expect(installed).toBeLessThan(
            epgEvents.bootstrapEpgEvents.mock.invocationCallOrder[0]
        );
    });

    it('checks a base marked damaged before any database handler can open it (4-24 c)', () => {
        const deferred = require('./deferred-events');
        const notice = require('../services/database-set-aside-notice');
        const check = require('../services/database-damage-check');
        const databaseEvents = require('../events/database.events').default;
        const epgEvents = require('../events/epg.events').default;
        notice.installTooRecentDatabaseQuestion.mockClear();
        check.installDatabaseCheckBeforeOpen.mockClear();
        databaseEvents.bootstrapDatabaseEvents.mockClear();
        epgEvents.bootstrapEpgEvents.mockClear();

        deferred.bootstrapDeferredEvents();
        expect(check.installDatabaseCheckBeforeOpen).toHaveBeenCalledTimes(1);
        const installed =
            check.installDatabaseCheckBeforeOpen.mock.invocationCallOrder[0];
        expect(installed).toBeLessThan(
            databaseEvents.bootstrapDatabaseEvents.mock.invocationCallOrder[0]
        );
        expect(installed).toBeLessThan(
            epgEvents.bootstrapEpgEvents.mock.invocationCallOrder[0]
        );
    });

    it('says a base rebuilt at this open once it is open, and plans the weekly check after the downloads (4-24 c)', async () => {
        const deferred = require('./deferred-events');
        const check = require('../services/database-damage-check');
        const { initDatabase } = require('../database/connection');
        const downloads = require('../events/database/downloads.events');
        check.announceDatabaseRebuilt.mockClear();
        check.scheduleWeeklyDatabaseCheck.mockClear();
        initDatabase.mockClear();
        downloads.resetStaleDownloads.mockClear();

        await deferred.finishStartupAfterFirstLoad();
        expect(check.announceDatabaseRebuilt).toHaveBeenCalledTimes(1);
        expect(
            check.announceDatabaseRebuilt.mock.invocationCallOrder[0]
        ).toBeGreaterThan(initDatabase.mock.invocationCallOrder[0]);
        expect(check.scheduleWeeklyDatabaseCheck).toHaveBeenCalledTimes(1);
        expect(
            check.scheduleWeeklyDatabaseCheck.mock.invocationCallOrder[0]
        ).toBeGreaterThan(
            downloads.resetStaleDownloads.mock.invocationCallOrder[0]
        );
    });

    it('ends a move the last session left half-done once the downloads are reset, never waited for (idea 145)', async () => {
        const deferred = require('./deferred-events');
        const downloads = require('../events/database/downloads.events');
        const {
            settleLeftMoves,
        } = require('../events/database/download-relocate-journal');
        const logged = jest.spyOn(console, 'error').mockImplementation();
        downloads.resetStaleDownloads.mockClear();
        settleLeftMoves.mockClear();

        // A sleeping disk: it answers later, or never.
        settleLeftMoves.mockReturnValueOnce(new Promise(() => undefined));
        await deferred.finishStartupAfterFirstLoad();
        expect(settleLeftMoves).toHaveBeenCalledTimes(1);
        expect(settleLeftMoves.mock.invocationCallOrder[0]).toBeGreaterThan(
            downloads.resetStaleDownloads.mock.invocationCallOrder[0]
        );

        // A disk unplugged since: said, and the start goes on.
        settleLeftMoves.mockRejectedValueOnce(new Error('unplugged'));
        await deferred.finishStartupAfterFirstLoad();
        await new Promise((resolve) => setImmediate(resolve));
        expect(logged).toHaveBeenCalledWith(
            '[Downloads] A cut move could not be ended:',
            expect.objectContaining({ message: 'unplugged' })
        );
        logged.mockRestore();
    });

    it('a base that could not be opened: no rebuilt box, no weekly check (4-24 c)', async () => {
        const deferred = require('./deferred-events');
        const notice = require('../services/database-set-aside-notice');
        const check = require('../services/database-damage-check');
        const { initDatabase } = require('../database/connection');
        initDatabase.mockRejectedValueOnce(new Error('not kept'));
        notice.explainDatabaseNotKept.mockResolvedValueOnce(true);
        check.announceDatabaseRebuilt.mockClear();
        check.scheduleWeeklyDatabaseCheck.mockClear();

        await deferred.finishStartupAfterFirstLoad();
        expect(check.announceDatabaseRebuilt).not.toHaveBeenCalled();
        expect(check.scheduleWeeklyDatabaseCheck).not.toHaveBeenCalled();
    });

    it('a base of a newer Aurora and Quit chosen: nothing starts on it, nothing rises (4-24 b)', async () => {
        const deferred = require('./deferred-events');
        const notice = require('../services/database-set-aside-notice');
        const { initDatabase } = require('../database/connection');
        const listening = require('../services/french-audio-listening.instance');
        const backup = require('../events/firebase-backup.events');
        const tooRecent = new Error('newer generation');
        initDatabase.mockRejectedValueOnce(tooRecent);
        notice.isTooRecentDatabaseQuit.mockReturnValueOnce(true);
        notice.announceDatabaseSetAside.mockClear();
        listening.startFrenchAudioListening.mockClear();
        backup.startFirebaseBackup.mockClear();

        await expect(
            deferred.finishStartupAfterFirstLoad()
        ).resolves.toBeUndefined();
        expect(notice.isTooRecentDatabaseQuit).toHaveBeenLastCalledWith(
            tooRecent
        );
        expect(notice.announceDatabaseSetAside).not.toHaveBeenCalled();
        expect(listening.startFrenchAudioListening).not.toHaveBeenCalled();
        expect(backup.startFirebaseBackup).not.toHaveBeenCalled();
    });

    it('the Firebase backup (3R-FIREBASE): its commands at once, its start last, its last send after the local waits, and the teardown stops it before the database worker goes', async () => {
        const deferred = require('./deferred-events');
        const backup = require('../events/firebase-backup.events');
        const fill = require('../services/series-backdrop-fill.instance');
        const { initDatabase } = require('../database/connection');
        const held = require('../services/held-writes');
        for (const mock of [
            backup.registerFirebaseBackupEvents,
            backup.startFirebaseBackup,
            backup.stopFirebaseBackup,
            backup.withFirebaseBackupBeforeQuit,
            fill.startSeriesBackdropFill,
            initDatabase,
        ])
            mock.mockClear();

        // The commands of Settings → Backup exist with the window; nothing starts.
        deferred.bootstrapDeferredEvents();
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
        held.settleHeldWrites.mockReturnValueOnce(local);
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

        // Nothing above stopped it: the last send still has to leave.
        expect(backup.stopFirebaseBackup).not.toHaveBeenCalled();

        // The quit's teardown: stopped first, then the worker.
        const {
            databaseWorkerClient,
        } = require('../services/database-worker-client');
        databaseWorkerClient.shutdown.mockClear();
        deferred.shutdownDeferredServices();
        expect(backup.stopFirebaseBackup).toHaveBeenCalledTimes(1);
        expect(databaseWorkerClient.shutdown).toHaveBeenCalledTimes(1);
        expect(
            backup.stopFirebaseBackup.mock.invocationCallOrder[0]
        ).toBeLessThan(
            databaseWorkerClient.shutdown.mock.invocationCallOrder[0]
        );
    });
});
