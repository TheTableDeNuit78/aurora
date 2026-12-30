import { RuntimeCapabilitiesService } from './runtime-capabilities.service';

describe('RuntimeCapabilitiesService', () => {
    const testWindow = window as unknown as {
        electron?: Record<string, unknown>;
    };
    const originalElectron = testWindow.electron;

    afterEach(() => {
        testWindow.electron = originalElectron;
    });

    it('offers the portal cooldown setting only with both desktop bridge methods', () => {
        const service = new RuntimeCapabilitiesService();
        testWindow.electron = { updateSettings: jest.fn() };
        expect(service.supportsPortalConnectivityGuard).toBe(false);
        testWindow.electron['resetHostConnectivityGuard'] = jest.fn();
        expect(service.supportsPortalConnectivityGuard).toBe(true);
        testWindow.electron = undefined;
        expect(service.supportsPortalConnectivityGuard).toBe(false);
    });

    // Idea 148, « Pendant un jeu, Aurora se fait oublier ».
    it('offers to wait during games on Windows only, with both bridge methods', () => {
        const service = new RuntimeCapabilitiesService();
        const bridge = {
            platform: 'win32',
            updateSettings: jest.fn(),
            whenGameOver: jest.fn(),
        };
        testWindow.electron = bridge;
        expect(service.supportsWaitDuringGames).toBe(true);
        for (const without of [
            { platform: 'linux' },
            { updateSettings: undefined },
            { whenGameOver: undefined },
        ]) {
            testWindow.electron = { ...bridge, ...without };
            expect(service.supportsWaitDuringGames).toBe(false);
        }
    });

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19).
    it('has no parental lock worker filter capability any more', () => {
        const service = new RuntimeCapabilitiesService();
        testWindow.electron = {
            setParentalLockState: jest.fn(),
            dbSetCategoryLocks: jest.fn(),
        };
        expect('supportsParentalLockSqliteFilter' in service).toBe(false);
    });

    it('offers built-in hosting only when both Electron server methods are available', () => {
        const service = new RuntimeCapabilitiesService();
        testWindow.electron = undefined;
        expect(service.supportsHostedServer).toBe(false);
        testWindow.electron = { hostedServerControl: jest.fn() };
        expect(service.supportsHostedServer).toBe(false);
        testWindow.electron['hostedServerAccessCode'] = jest.fn();
        expect(service.supportsHostedServer).toBe(true);
    });

    it('reports browser PWA capabilities when the Electron bridge is absent', () => {
        testWindow.electron = undefined;

        const service = new RuntimeCapabilitiesService();

        expect(service.isPwa).toBe(true);
        expect(service.isElectron).toBe(false);
        expect(service.platform).toBeUndefined();
        expect(service.supportsEpg).toBe(false);
        expect(service.supportsSqlite).toBe(false);
        expect(service.supportsXtreamSqliteDataSource).toBe(false);
        expect(service.supportsDownloads).toBe(false);
        expect(service.supportsPortalActivityStorage).toBe(false);
        expect(service.supportsPlaybackPositionStorage).toBe(false);
        expect(service.supportsPlaybackPositionUpdates).toBe(false);
        expect(service.supportsAppStateStorage).toBe(false);
        expect(service.supportsStalkerPlaylistSqliteSync).toBe(false);
        expect(service.supportsPlaylistRefresh).toBe(false);
        expect(service.supportsDesktopFileSave).toBe(false);
        expect(service.supportsXtreamSectionNavigation).toBe(true);
        expect(service.supportsEpgImport).toBe(false);
        expect(service.supportsEpgFilePicker).toBe(false);
        expect(service.supportsEpgProgress).toBe(false);
        expect(service.supportsEpgProgramLookup).toBe(false);
        expect(service.supportsEpgCurrentProgramBatch).toBe(false);
        expect(service.supportsEpgChannelMetadata).toBe(false);
        expect(service.supportsEpgSourceFreshness).toBe(false);
        expect(service.supportsEpgDataManagement).toBe(false);
        expect(service.supportsEpgGuide).toBe(false);
        expect(service.supportsEpgProgramSearch).toBe(false);
    });

    it('reports Electron capabilities from the available preload bridge methods', () => {
        testWindow.electron = {
            platform: 'darwin',
            dbDeleteAllPlaylists: jest.fn(),
            dbDeletePlaylist: jest.fn(),
            dbGetAppPlaylist: jest.fn(),
            dbGetAppPlaylists: jest.fn(),
            dbUpsertAppPlaylist: jest.fn(),
            dbUpsertAppPlaylists: jest.fn(),
            dbGetAppState: jest.fn(),
            dbSetAppState: jest.fn(),
            dbGetRecentlyViewed: jest.fn(),
            dbClearRecentlyViewed: jest.fn(),
            dbGetAllGlobalFavorites: jest.fn(),
            dbGetGlobalRecentlyAdded: jest.fn(),
            dbAddFavorite: jest.fn(),
            dbRemoveRecentItem: jest.fn(),
            dbRemoveFavorite: jest.fn(),
            dbGetFavorites: jest.fn(),
            dbGetFavoritesForBackup: jest.fn(),
            dbReorderGlobalFavorites: jest.fn(),
            dbGetRecentItems: jest.fn(),
            dbAddRecentItem: jest.fn(),
            dbClearPlaylistRecentItems: jest.fn(),
            dbRemoveRecentItemsBatch: jest.fn(),
            dbGetContentByXtreamId: jest.fn(),
            dbGetPlaylist: jest.fn(),
            dbCreatePlaylist: jest.fn(),
            dbUpdatePlaylist: jest.fn(),
            dbHasCategories: jest.fn(),
            dbGetCategories: jest.fn(),
            dbSaveCategories: jest.fn(),
            dbGetAllCategories: jest.fn(),
            dbUpdateCategoryVisibility: jest.fn(),
            dbHasContent: jest.fn(),
            dbGetContent: jest.fn(),
            dbSaveContent: jest.fn(),
            dbSearchContent: jest.fn(),
            dbIsFavorite: jest.fn(),
            dbSavePlaybackPosition: jest.fn(),
            dbGetPlaybackPosition: jest.fn(),
            dbGetSeriesPlaybackPositions: jest.fn(),
            dbGetRecentPlaybackPositions: jest.fn(),
            dbGetAllPlaybackPositions: jest.fn(),
            dbClearPlaybackPosition: jest.fn(),
            dbSavePlaybackPositionsBatch: jest.fn(),
            dbClearPlaybackPositionsBatch: jest.fn(),
            onPlaybackPositionUpdate: jest.fn(),
            dbDeleteXtreamContent: jest.fn(),
            dbRestoreXtreamUserData: jest.fn(),
            dbRestoreXtreamFavorites: jest.fn(),
            dbReplaceAllPlaybackPositions: jest.fn(),
            downloadsStart: jest.fn(),
            downloadsCancel: jest.fn(),
            downloadsPause: jest.fn(),
            downloadsResume: jest.fn(),
            downloadsRetry: jest.fn(),
            downloadsRedownloadMissing: jest.fn(),
            downloadsRemove: jest.fn(),
            downloadsGetList: jest.fn(),
            downloadsGet: jest.fn(),
            downloadsGetDefaultFolder: jest.fn(),
            downloadsSelectFolder: jest.fn(),
            downloadsRevealFile: jest.fn(),
            downloadsPlayFile: jest.fn(),
            downloadsClearCompleted: jest.fn(),
            onDownloadsUpdate: jest.fn(),
            refreshPlaylist: jest.fn(),
            cancelPlaylistRefresh: jest.fn(),
            onPlaylistRefreshEvent: jest.fn(),
            saveFileDialog: jest.fn(),
            writeFile: jest.fn(),
            xtreamRequest: jest.fn(),
            fetchEpg: jest.fn(),
            getChannelPrograms: jest.fn(),
            getCurrentProgramsBatch: jest.fn(),
            getEpgChannelMetadata: jest.fn(),
            checkEpgFreshness: jest.fn(),
            onEpgProgress: jest.fn(),
            forceFetchEpg: jest.fn(),
            openEpgFileDialog: jest.fn(),
            clearEpgData: jest.fn(),
            clearEpgDataForSource: jest.fn(),
            getEpgProgramsForChannels: jest.fn(),
            getEpgProgramCoverage: jest.fn(),
            searchEpgPrograms: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.isElectron).toBe(true);
        expect(service.isPwa).toBe(false);
        expect(service.platform).toBe('darwin');
        expect(service.supportsEpg).toBe(true);
        expect(service.supportsSqlite).toBe(true);
        expect(service.supportsXtreamSqliteDataSource).toBe(true);
        expect(service.supportsDownloads).toBe(true);
        expect(service.supportsPortalActivityStorage).toBe(true);
        expect(service.supportsPlaybackPositionStorage).toBe(true);
        expect(service.supportsPlaybackPositionUpdates).toBe(true);
        expect(service.supportsAppStateStorage).toBe(true);
        expect(service.supportsStalkerPlaylistSqliteSync).toBe(true);
        expect(service.supportsPlaylistRefresh).toBe(true);
        expect(service.supportsDesktopFileSave).toBe(true);
        expect(service.supportsXtreamSectionNavigation).toBe(true);
        expect(service.supportsEpgImport).toBe(true);
        expect(service.supportsEpgFilePicker).toBe(true);
        expect(service.supportsEpgProgress).toBe(true);
        expect(service.supportsEpgProgramLookup).toBe(true);
        expect(service.supportsEpgCurrentProgramBatch).toBe(true);
        expect(service.supportsEpgChannelMetadata).toBe(true);
        expect(service.supportsEpgSourceFreshness).toBe(true);
        expect(service.supportsEpgDataManagement).toBe(true);
        expect(service.supportsEpgGuide).toBe(true);
        expect(service.supportsEpgProgramSearch).toBe(true);
        for (const method of ['dbGetPlaylist', 'dbRestoreXtreamFavorites']) {
            const implementation = testWindow.electron[method];
            delete testWindow.electron[method];
            expect(service.supportsPortalActivityStorage).toBe(false);
            testWindow.electron[method] = implementation;
            expect(service.supportsPortalActivityStorage).toBe(true);
        }
    });

    it('keeps feature-specific capabilities false when an Electron bridge is partial', () => {
        testWindow.electron = {
            saveFileDialog: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.platform).toBeUndefined();
        expect(service.supportsEpg).toBe(false);
        expect(service.supportsSqlite).toBe(false);
        expect(service.supportsXtreamSqliteDataSource).toBe(false);
        expect(service.supportsDownloads).toBe(false);
        expect(service.supportsPortalActivityStorage).toBe(false);
        expect(service.supportsPlaybackPositionStorage).toBe(false);
        expect(service.supportsPlaybackPositionUpdates).toBe(false);
        expect(service.supportsAppStateStorage).toBe(false);
        expect(service.supportsStalkerPlaylistSqliteSync).toBe(false);
        expect(service.supportsPlaylistRefresh).toBe(false);
        expect(service.supportsDesktopFileSave).toBe(false);
        expect(service.supportsXtreamSectionNavigation).toBe(false);
        expect(service.supportsEpgImport).toBe(false);
        expect(service.supportsEpgProgress).toBe(false);
        expect(service.supportsEpgProgramLookup).toBe(false);
        expect(service.supportsEpgCurrentProgramBatch).toBe(false);
        expect(service.supportsEpgChannelMetadata).toBe(false);
        expect(service.supportsEpgSourceFreshness).toBe(false);
        expect(service.supportsEpgDataManagement).toBe(false);
        expect(service.supportsEpgGuide).toBe(false);
        expect(service.supportsEpgProgramSearch).toBe(false);
    });

    it('reads the bridge dynamically so tests and late preload setup stay accurate', () => {
        testWindow.electron = undefined;
        const service = new RuntimeCapabilitiesService();

        expect(service.isPwa).toBe(true);

        testWindow.electron = {};

        expect(service.isElectron).toBe(true);
    });

    it('keeps the Xtream SQLite data source disabled when only generic SQLite methods exist', () => {
        testWindow.electron = createPlaylistStorageBridge();

        const service = new RuntimeCapabilitiesService();

        expect(service.supportsSqlite).toBe(true);
        expect(service.supportsAppStateStorage).toBe(true);
        expect(service.supportsXtreamSqliteDataSource).toBe(false);
    });

    it('checks app state storage without requiring full playlist SQLite support', () => {
        testWindow.electron = {
            dbGetAppState: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.isElectron).toBe(true);
        expect(service.supportsAppStateStorage).toBe(false);

        testWindow.electron = {
            dbGetAppState: jest.fn(),
            dbSetAppState: jest.fn(),
        };

        expect(service.supportsAppStateStorage).toBe(true);
        expect(service.supportsSqlite).toBe(false);
    });

    it('checks Stalker playlist SQLite sync without requiring the full Xtream data source', () => {
        testWindow.electron = {
            dbGetPlaylist: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.isElectron).toBe(true);
        expect(service.supportsStalkerPlaylistSqliteSync).toBe(false);

        testWindow.electron = {
            dbGetPlaylist: jest.fn(),
            dbCreatePlaylist: jest.fn(),
        };

        expect(service.supportsStalkerPlaylistSqliteSync).toBe(true);
        expect(service.supportsXtreamSqliteDataSource).toBe(false);
    });

    it('offers the startup window mode only with both the settings mirror and the F11 toggle', () => {
        testWindow.electron = undefined;
        const service = new RuntimeCapabilitiesService();

        expect(service.supportsStartupWindowMode).toBe(false);

        // The mirror alone would let a user pick fullscreen with no way out
        // on Windows/Linux, where the title bar is hidden.
        testWindow.electron = { updateSettings: jest.fn() };
        expect(service.supportsStartupWindowMode).toBe(false);

        testWindow.electron = { toggleFullScreenWindow: jest.fn() };
        expect(service.supportsStartupWindowMode).toBe(false);

        testWindow.electron = {
            updateSettings: jest.fn(),
            toggleFullScreenWindow: jest.fn(),
        };
        expect(service.supportsStartupWindowMode).toBe(true);
    });

    // Hugo's choice C50 A (17 Nov 2026 at 17:40): Windows' own title bar.
    it('keeps the menu under « ⋯ » where Windows draws the title bar', () => {
        const service = new RuntimeCapabilitiesService();
        const bridge = {
            showApplicationMenu: jest.fn(() => Promise.resolve()),
        };

        testWindow.electron = { platform: 'win32', ...bridge };
        expect(service.usesNativeTitleBar).toBe(true);
        expect(service.offersAppMenuUnderMore).toBe(true);
        service.openApplicationMenu();
        expect(bridge.showApplicationMenu).toHaveBeenCalledTimes(1);

        // A browser that says another system: no native bar, no menu.
        testWindow.electron = { platform: 'other', ...bridge };
        expect(service.usesNativeTitleBar).toBe(false);
        expect(service.offersAppMenuUnderMore).toBe(false);

        testWindow.electron = { platform: 'win32' };
        expect(service.offersAppMenuUnderMore).toBe(false);
        testWindow.electron = undefined;
        expect(service.usesNativeTitleBar).toBe(false);
        expect(() => service.openApplicationMenu()).not.toThrow();
    });

    it('offers window Back gestures only with their push subscription', () => {
        const service = new RuntimeCapabilitiesService();

        testWindow.electron = undefined;
        expect(service.supportsWindowBackGestures).toBe(false);

        // An Electron bridge without the subscription (an older preload)
        // forwards no gestures.
        testWindow.electron = { platform: 'win32', focusAppWindow: jest.fn() };
        expect(service.isElectron).toBe(true);
        expect(service.supportsWindowBackGestures).toBe(false);

        testWindow.electron = { onWindowBackRequested: jest.fn() };
        expect(service.supportsWindowBackGestures).toBe(true);
    });

    // 3R-LECTEURS-P18F-2-3: the MPV/VLC path settings left with those
    // players, then (U2) the capability that told whether the bridge could
    // open them: nothing tells the settings or the error panel about them.
    // P18f E2: the preload no longer offers them; this bridge is an older one.
    it('has no MPV/VLC capability any more, even on a bridge that still offers them', () => {
        testWindow.electron = {
            openInMpv: jest.fn(),
            openInVlc: jest.fn(),
            setMpvPlayerPath: jest.fn(),
            setVlcPlayerPath: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.isElectron).toBe(true);
        expect('supportsManagedExternalPlayers' in service).toBe(false);
        expect('supportsExternalPlayerPathSettings' in service).toBe(false);
    });

    it('requires the complete EPG preload surface', () => {
        testWindow.electron = {
            fetchEpg: jest.fn(),
            getChannelPrograms: jest.fn(),
            checkEpgFreshness: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.isElectron).toBe(true);
        expect(service.supportsEpg).toBe(false);

        testWindow.electron = {
            fetchEpg: jest.fn(),
            getChannelPrograms: jest.fn(),
            checkEpgFreshness: jest.fn(),
            forceFetchEpg: jest.fn(),
            clearEpgData: jest.fn(),
            clearEpgDataForSource: jest.fn(),
            getEpgProgramsForChannels: jest.fn(),
            getEpgProgramCoverage: jest.fn(),
            searchEpgPrograms: jest.fn(),
        };

        expect(service.supportsEpg).toBe(true);
    });

    it('exposes EPG capabilities by the specific preload surface they need', () => {
        testWindow.electron = {
            fetchEpg: jest.fn(),
            onEpgProgress: jest.fn(),
            getChannelPrograms: jest.fn(),
            checkEpgFreshness: jest.fn(),
            forceFetchEpg: jest.fn(),
            clearEpgData: jest.fn(),
            clearEpgDataForSource: jest.fn(),
            getEpgProgramsForChannels: jest.fn(),
            getEpgProgramCoverage: jest.fn(),
            searchEpgPrograms: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.supportsEpg).toBe(true);
        expect(service.supportsEpgImport).toBe(true);
        expect(service.supportsEpgProgress).toBe(true);
        expect(service.supportsEpgProgramLookup).toBe(true);
        expect(service.supportsEpgCurrentProgramBatch).toBe(false);
        expect(service.supportsEpgChannelMetadata).toBe(false);
        expect(service.supportsEpgSourceFreshness).toBe(true);
        expect(service.supportsEpgDataManagement).toBe(true);
        expect(service.supportsEpgGuide).toBe(true);
        expect(service.supportsEpgProgramSearch).toBe(true);

        testWindow.electron = {
            checkEpgFreshness: jest.fn(),
        };

        expect(service.supportsEpg).toBe(false);
        expect(service.supportsEpgSourceFreshness).toBe(true);
        expect(service.supportsEpgImport).toBe(false);
        expect(service.supportsEpgProgramLookup).toBe(false);
        expect(service.supportsEpgDataManagement).toBe(false);
        expect(service.supportsEpgGuide).toBe(false);
        expect(service.supportsEpgProgramSearch).toBe(false);
    });

    it('does not report guide support with only one of the two guide reads', () => {
        testWindow.electron = {
            getEpgProgramsForChannels: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.supportsEpgGuide).toBe(false);
    });

    it('offers provider EPG wherever the portal transport exists, independently of XMLTV', () => {
        const service = new RuntimeCapabilitiesService();

        // PWA: PwaService forwards XTREAM_REQUEST and STALKER_REQUEST to the
        // backend proxy, so portal guides work without any XMLTV support.
        testWindow.electron = undefined;
        expect(service.supportsProviderEpg).toBe(true);
        expect(service.supportsEpg).toBe(false);

        // Electron: ElectronService sends both requests through these
        // preload methods; XMLTV is a separate surface.
        testWindow.electron = {
            xtreamRequest: jest.fn(),
            stalkerRequest: jest.fn(),
        };
        expect(service.supportsProviderEpg).toBe(true);
        expect(service.supportsEpg).toBe(false);

        // A partial bridge cannot reach both portal kinds.
        testWindow.electron = { xtreamRequest: jest.fn() };
        expect(service.supportsProviderEpg).toBe(false);
        testWindow.electron = {
            fetchEpg: jest.fn(),
            getChannelPrograms: jest.fn(),
        };
        expect(service.supportsProviderEpg).toBe(false);
    });

    it('offers provider catch-up playback in the desktop app, and in the phone app that has a player of its own', () => {
        const service = new RuntimeCapabilitiesService();
        const app = globalThis as { AuroraPhone?: unknown };

        testWindow.electron = undefined;
        expect(service.supportsProviderCatchUp).toBe(false);
        try {
            app.AuroraPhone = { tell: jest.fn() };
            expect(service.supportsProviderCatchUp).toBe(false);
            app.AuroraPhone = { tell: jest.fn(), player: true };
            expect(service.supportsProviderCatchUp).toBe(true);
        } finally {
            delete app.AuroraPhone;
        }

        testWindow.electron = {};
        expect(service.supportsProviderCatchUp).toBe(true);
    });

    it('requires the complete downloads preload surface', () => {
        testWindow.electron = {
            downloadsGetList: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.isElectron).toBe(true);
        expect(service.supportsDownloads).toBe(false);

        testWindow.electron = {
            downloadsStart: jest.fn(),
            downloadsCancel: jest.fn(),
            downloadsPause: jest.fn(),
            downloadsResume: jest.fn(),
            downloadsRetry: jest.fn(),
            downloadsRemove: jest.fn(),
            downloadsGetList: jest.fn(),
            downloadsGet: jest.fn(),
            downloadsGetDefaultFolder: jest.fn(),
            downloadsSelectFolder: jest.fn(),
            downloadsRevealFile: jest.fn(),
            downloadsPlayFile: jest.fn(),
            downloadsClearCompleted: jest.fn(),
            onDownloadsUpdate: jest.fn(),
        };

        expect(service.supportsDownloads).toBe(false);

        testWindow.electron = {
            ...testWindow.electron,
            downloadsRedownloadMissing: jest.fn(),
        };

        expect(service.supportsDownloads).toBe(true);

        // The phone app's own queue (6.3), with no bridge of the PC.
        const app = globalThis as { AuroraPhone?: unknown };
        testWindow.electron = undefined;
        try {
            app.AuroraPhone = { tell: jest.fn() };
            expect(service.supportsDownloads).toBe(false);
            app.AuroraPhone = { tell: jest.fn(), downloads: {} };
            expect(service.supportsDownloads).toBe(true);
            expect(service.isElectron).toBe(false);
        } finally {
            delete app.AuroraPhone;
        }
    });

    // C125 (Hugo, 24 Nov 2026 at 18:32: « si on peut totalement la
    // supprimer »): recordings left the app, and with them the two gates
    // only the recordings service read. A preload that still carries the
    // whole recordings bridge opens nothing, and downloads keep their own
    // all-or-nothing allowlist, which never counted recordings.
    it('has no recordings gate left, whatever the preload carries', () => {
        testWindow.electron = {
            recordingsGetList: jest.fn(),
            recordingsGet: jest.fn(),
            recordingsStop: jest.fn(),
            recordingsRemove: jest.fn(),
            recordingsUpdatePrograms: jest.fn(),
            recordingsRevealFile: jest.fn(),
            recordingsPlayFile: jest.fn(),
            onRecordingsUpdate: jest.fn(),
            recordingsSchedule: jest.fn(),
            recordingsGetScheduled: jest.fn(),
            recordingsCancelScheduled: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.isElectron).toBe(true);
        expect('supportsRecordings' in service).toBe(false);
        expect('supportsScheduledRecordings' in service).toBe(false);
        expect(service.supportsDownloads).toBe(false);
    });

    it('requires both desktop file-save preload methods', () => {
        testWindow.electron = {
            saveFileDialog: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.isElectron).toBe(true);
        expect(service.supportsDesktopFileSave).toBe(false);

        testWindow.electron = {
            saveFileDialog: jest.fn(),
            writeFile: jest.fn(),
        };

        expect(service.supportsDesktopFileSave).toBe(true);
    });

    it('requires the complete playlist refresh preload surface', () => {
        testWindow.electron = {
            refreshPlaylist: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.isElectron).toBe(true);
        expect(service.supportsPlaylistRefresh).toBe(false);

        testWindow.electron = {
            refreshPlaylist: jest.fn(),
            cancelPlaylistRefresh: jest.fn(),
            onPlaylistRefreshEvent: jest.fn(),
        };

        expect(service.supportsPlaylistRefresh).toBe(true);
    });

    it('requires the complete playlist storage SQLite preload surface', () => {
        testWindow.electron = {
            dbGetAppPlaylists: jest.fn(),
            dbUpsertAppPlaylist: jest.fn(),
            dbGetAppState: jest.fn(),
            dbSetAppState: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.isElectron).toBe(true);
        expect(service.supportsSqlite).toBe(false);

        testWindow.electron = createPlaylistStorageBridge();

        expect(service.supportsSqlite).toBe(true);
    });

    it('checks playback-position storage and update bridge capabilities independently', () => {
        testWindow.electron = {
            dbSavePlaybackPosition: jest.fn(),
            dbGetPlaybackPosition: jest.fn(),
            dbGetSeriesPlaybackPositions: jest.fn(),
            dbGetRecentPlaybackPositions: jest.fn(),
            dbGetAllPlaybackPositions: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.supportsPlaybackPositionStorage).toBe(false);
        expect(service.supportsPlaybackPositionUpdates).toBe(false);

        testWindow.electron = {
            ...testWindow.electron,
            dbClearPlaybackPosition: jest.fn(),
        };

        // The season-batch methods are part of the storage contract too.
        expect(service.supportsPlaybackPositionStorage).toBe(false);

        testWindow.electron = {
            ...testWindow.electron,
            dbSavePlaybackPositionsBatch: jest.fn(),
            dbClearPlaybackPositionsBatch: jest.fn(),
        };

        expect(service.supportsPlaybackPositionStorage).toBe(true);
        expect(service.supportsPlaybackPositionUpdates).toBe(false);

        testWindow.electron = {
            ...testWindow.electron,
            onPlaybackPositionUpdate: jest.fn(),
        };

        expect(service.supportsPlaybackPositionStorage).toBe(true);
        expect(service.supportsPlaybackPositionUpdates).toBe(true);
        expect(service.supportsXtreamSqliteDataSource).toBe(false);
    });

    it('supports Xtream section navigation in Electron when Xtream API transport is available', () => {
        testWindow.electron = {
            xtreamRequest: jest.fn(),
        };

        const service = new RuntimeCapabilitiesService();

        expect(service.isElectron).toBe(true);
        expect(service.supportsXtreamSqliteDataSource).toBe(false);
        expect(service.supportsXtreamSectionNavigation).toBe(true);
    });

    it('requires the durable favorite backup reader in the Xtream SQLite contract', () => {
        const bridge = createXtreamSqliteBridge();
        testWindow.electron = bridge;
        const service = new RuntimeCapabilitiesService();
        expect(service.supportsXtreamSqliteDataSource).toBe(true);
        delete bridge['dbGetFavoritesForBackup'];
        expect(service.supportsXtreamSqliteDataSource).toBe(false);
        bridge['dbGetFavoritesForBackup'] = jest.fn();
        expect(service.supportsXtreamSqliteDataSource).toBe(true);
    });

    it('keeps Xtream SQLite and ordinary position storage when atomic restore is unavailable', () => {
        const bridge = createXtreamSqliteBridge();
        testWindow.electron = bridge;
        const service = new RuntimeCapabilitiesService();
        expect(service.supportsXtreamSqliteDataSource).toBe(true);
        delete bridge['dbReplaceAllPlaybackPositions'];
        expect(service.supportsXtreamSqliteDataSource).toBe(true);
        expect(service.supportsPlaybackPositionStorage).toBe(true);
        bridge['dbReplaceAllPlaybackPositions'] = jest.fn();
        expect(service.supportsXtreamSqliteDataSource).toBe(true);
    });

    it('supports Xtream section navigation in Electron when only the SQLite data source is available', () => {
        testWindow.electron = createXtreamSqliteBridge();

        const service = new RuntimeCapabilitiesService();

        expect(service.isElectron).toBe(true);
        expect(service.supportsXtreamSqliteDataSource).toBe(true);
        expect(service.supportsXtreamSectionNavigation).toBe(true);
    });
});

function createPlaylistStorageBridge(): Record<string, jest.Mock> {
    return {
        dbDeleteAllPlaylists: jest.fn(),
        dbDeletePlaylist: jest.fn(),
        dbGetAppPlaylist: jest.fn(),
        dbGetAppPlaylists: jest.fn(),
        dbGetAppState: jest.fn(),
        dbSetAppState: jest.fn(),
        dbUpsertAppPlaylist: jest.fn(),
        dbUpsertAppPlaylists: jest.fn(),
    };
}

function createXtreamSqliteBridge(): Record<string, jest.Mock> {
    return {
        dbAddFavorite: jest.fn(),
        dbAddRecentItem: jest.fn(),
        dbClearPlaybackPosition: jest.fn(),
        dbSavePlaybackPositionsBatch: jest.fn(),
        dbClearPlaybackPositionsBatch: jest.fn(),
        dbClearPlaylistRecentItems: jest.fn(),
        dbCreatePlaylist: jest.fn(),
        dbDeletePlaylist: jest.fn(),
        dbDeleteXtreamContent: jest.fn(),
        dbGetAllCategories: jest.fn(),
        dbGetAllPlaybackPositions: jest.fn(),
        dbGetAppState: jest.fn(),
        dbGetCategories: jest.fn(),
        dbGetContent: jest.fn(),
        dbGetContentByXtreamId: jest.fn(),
        dbGetFavorites: jest.fn(),
        dbGetFavoritesForBackup: jest.fn(),
        dbGetPlaylist: jest.fn(),
        dbGetPlaybackPosition: jest.fn(),
        dbGetRecentItems: jest.fn(),
        dbGetRecentPlaybackPositions: jest.fn(),
        dbGetSeriesPlaybackPositions: jest.fn(),
        dbHasCategories: jest.fn(),
        dbHasContent: jest.fn(),
        dbIsFavorite: jest.fn(),
        dbRemoveFavorite: jest.fn(),
        dbRemoveRecentItem: jest.fn(),
        dbRestoreXtreamUserData: jest.fn(),
        dbRestoreXtreamFavorites: jest.fn(),
        dbReplaceAllPlaybackPositions: jest.fn(),
        dbSaveCategories: jest.fn(),
        dbSaveContent: jest.fn(),
        dbSavePlaybackPosition: jest.fn(),
        dbSearchContent: jest.fn(),
        dbSetAppState: jest.fn(),
        dbUpdateCategoryVisibility: jest.fn(),
        dbUpdatePlaylist: jest.fn(),
    };
}
