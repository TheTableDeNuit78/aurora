import { Injectable } from '@angular/core';
import { ElectronBridgeApi, phoneApp } from '@iptvnator/shared/interfaces';
import { pageDatabase } from './page-database';

type RuntimeElectronBridge = Partial<ElectronBridgeApi>;

// Ordinary playback methods include season batches, so partial bridges use
// the in-memory path instead of throwing mid-action. Atomic backup restore is
// checked separately by a restore-only preflight; it never changes data-source
// selection or disables ordinary SQLite reads and playback writes.
const playbackPositionStorageMethods = [
    'dbSavePlaybackPosition',
    'dbGetPlaybackPosition',
    'dbGetSeriesPlaybackPositions',
    'dbGetRecentPlaybackPositions',
    'dbGetAllPlaybackPositions',
    'dbClearPlaybackPosition',
    'dbSavePlaybackPositionsBatch',
    'dbClearPlaybackPositionsBatch',
];

@Injectable({ providedIn: 'root' })
export class RuntimeCapabilitiesService {
    get supportsHostedServer(): boolean {
        return (
            this.hasElectronMethod('hostedServerControl') &&
            this.hasElectronMethod('hostedServerAccessCode')
        );
    }

    get isElectron(): boolean {
        return !!this.electronBridge;
    }

    get isPwa(): boolean {
        return !this.isElectron;
    }

    get platform(): string | undefined {
        const platform = this.electronBridge?.['platform'];
        return typeof platform === 'string' ? platform : undefined;
    }

    get isWindows(): boolean {
        return this.platform === 'win32';
    }

    /**
     * Windows draws the window's title bar and its buttons itself again, as
     * in the old Aurora (Hugo's choice C50 A, 17 Nov 2026 at 17:40).
     */
    get usesNativeTitleBar(): boolean {
        return this.isWindows;
    }

    /**
     * The application menu IPTVnator's « ≡ » opened (gone, choice C50 A):
     * only the start-up recovery screen still offers it.
     */
    get offersAppMenuUnderMore(): boolean {
        return (
            this.usesNativeTitleBar &&
            this.hasElectronMethod('showApplicationMenu')
        );
    }

    /** Opens the application menu (`offersAppMenuUnderMore`). */
    openApplicationMenu(): void {
        void this.electronBridge?.showApplicationMenu?.()?.catch(() => {
            // An older main process: nothing opens.
        });
    }

    /**
     * The main process forwards the window's Back command (mouse Back buttons
     * and Browser Back, through `app-command`) to the workspace Back.
     */
    get supportsWindowBackGestures(): boolean {
        return this.hasElectronMethod('onWindowBackRequested');
    }

    /** Desktop-only preference: PWA clients cannot configure the shared server guard. */
    get supportsPortalConnectivityGuard(): boolean {
        return (
            this.hasElectronMethod('updateSettings') &&
            this.hasElectronMethod('resetHostConnectivityGuard')
        );
    }

    /** Idea 148: only Windows says which program is in front of him. */
    get supportsWaitDuringGames(): boolean {
        return (
            this.isWindows &&
            this.hasElectronMethod('updateSettings') &&
            this.hasElectronMethod('whenGameOver')
        );
    }

    /**
     * Desktop window mode at launch (normal / maximized / fullscreen) plus
     * the F11 toggle. The mode reaches the main process through
     * `updateSettings`, and the toggle is what makes a fullscreen launch
     * escapable, no title bar showing then — so the setting is offered only
     * when both halves exist.
     */
    get supportsStartupWindowMode(): boolean {
        return (
            this.hasElectronMethod('updateSettings') &&
            this.hasElectronMethod('toggleFullScreenWindow')
        );
    }

    get supportsSourceHealth(): boolean {
        return (
            this.hasElectronMethod('probeM3uSource') &&
            this.hasElectronMethod('cancelSourceProbe')
        );
    }

    get supportsEpg(): boolean {
        return (
            this.supportsEpgImport &&
            this.supportsEpgProgramLookup &&
            this.supportsEpgSourceFreshness &&
            this.supportsEpgDataManagement &&
            this.supportsEpgGuide &&
            this.supportsEpgProgramSearch
        );
    }

    get supportsEpgImport(): boolean {
        return this.hasElectronMethod('fetchEpg');
    }

    /** Native file picker for local XMLTV sources (Settings → EPG, playlist dialog). */
    get supportsEpgFilePicker(): boolean {
        return this.hasElectronMethod('openEpgFileDialog');
    }

    get supportsEpgProgress(): boolean {
        return this.hasElectronMethod('onEpgProgress');
    }

    get supportsEpgProgramLookup(): boolean {
        return this.hasElectronMethod('getChannelPrograms');
    }

    get supportsEpgCurrentProgramBatch(): boolean {
        return this.hasElectronMethod('getCurrentProgramsBatch');
    }

    get supportsEpgChannelMetadata(): boolean {
        return this.hasElectronMethod('getEpgChannelMetadata');
    }

    get supportsEpgSourceFreshness(): boolean {
        return this.hasElectronMethod('checkEpgFreshness');
    }

    get supportsEpgDataManagement(): boolean {
        return (
            this.hasElectronMethod('forceFetchEpg') &&
            this.hasElectronMethod('clearEpgData') &&
            this.hasElectronMethod('clearEpgDataForSource')
        );
    }

    /** Both guide reads exist: programmes for a channel batch and coverage. */
    get supportsEpgGuide(): boolean {
        return (
            this.hasElectronMethod('getEpgProgramsForChannels') &&
            this.hasElectronMethod('getEpgProgramCoverage')
        );
    }

    get supportsEpgProgramSearch(): boolean {
        return this.hasElectronMethod('searchEpgPrograms');
    }

    get supportsEpgMapping(): boolean {
        return (
            this.hasElectronMethod('getEpgMapping') &&
            this.hasElectronMethod('setEpgMapping') &&
            this.hasElectronMethod('deleteEpgMapping') &&
            this.hasElectronMethod('searchEpgChannels')
        );
    }

    /**
     * Xtream and Stalker provider EPG (`get_short_epg`,
     * `get_simple_data_table`, `get_epg_info`). It needs only the portal
     * transport: the PWA's PwaService forwards to the web backend proxy,
     * Electron sends through both portal preload methods. Independent of
     * XMLTV (`supportsEpg` and its narrower flags).
     */
    get supportsProviderEpg(): boolean {
        return (
            this.isPwa ||
            (this.hasElectronMethod('xtreamRequest') &&
                this.hasElectronMethod('stalkerRequest'))
        );
    }

    /**
     * Xtream catch-up (timeshift) from the EPG panel: watch, copy, download.
     * Hidden in the browser PWA until a manual check against a real provider
     * shows its players play the REST MPEG-TS archive URL. The phone app has
     * Android's player for the sound its page drops (6.5).
     */
    get supportsProviderCatchUp(): boolean {
        return this.isElectron || phoneApp()?.player === true;
    }

    get supportsSqlite(): boolean {
        return [
            'dbDeleteAllPlaylists',
            'dbDeletePlaylist',
            'dbGetAppPlaylist',
            'dbGetAppPlaylists',
            'dbGetAppState',
            'dbSetAppState',
            'dbUpsertAppPlaylist',
            'dbUpsertAppPlaylists',
        ].every((methodName) => this.hasDatabaseMethod(methodName));
    }

    get supportsXtreamSqliteDataSource(): boolean {
        return [
            'dbGetPlaylist',
            'dbCreatePlaylist',
            'dbUpdatePlaylist',
            'dbDeletePlaylist',
            'dbHasCategories',
            'dbGetCategories',
            'dbSaveCategories',
            'dbGetAllCategories',
            'dbUpdateCategoryVisibility',
            'dbHasContent',
            'dbGetContent',
            'dbSaveContent',
            'dbGetAppState',
            'dbSetAppState',
            'dbSearchContent',
            'dbGetFavorites',
            'dbGetFavoritesForBackup',
            'dbAddFavorite',
            'dbRemoveFavorite',
            'dbIsFavorite',
            'dbGetRecentItems',
            'dbAddRecentItem',
            'dbRemoveRecentItem',
            'dbClearPlaylistRecentItems',
            'dbGetContentByXtreamId',
            ...playbackPositionStorageMethods,
            'dbDeleteXtreamContent',
            'dbRestoreXtreamUserData',
            'dbRestoreXtreamFavorites',
        ].every((methodName) => this.hasDatabaseMethod(methodName));
    }

    get supportsPlaybackPositionStorage(): boolean {
        return playbackPositionStorageMethods.every((methodName) =>
            this.hasDatabaseMethod(methodName)
        );
    }

    get supportsPlaybackPositionUpdates(): boolean {
        return this.hasElectronMethod('onPlaybackPositionUpdate');
    }

    /** The phone app's queue says itself what it lacks (`downloader`). */
    get supportsDownloads(): boolean {
        if (phoneApp()?.downloads) return true;
        return [
            'downloadsStart',
            'downloadsCancel',
            'downloadsPause',
            'downloadsResume',
            'downloadsRetry',
            'downloadsRedownloadMissing',
            'downloadsRemove',
            'downloadsGetList',
            'downloadsGet',
            'downloadsGetDefaultFolder',
            'downloadsSelectFolder',
            'downloadsRevealFile',
            'downloadsPlayFile',
            'downloadsClearCompleted',
            'onDownloadsUpdate',
        ].every((methodName) => this.hasElectronMethod(methodName));
    }

    get supportsPortalActivityStorage(): boolean {
        return [
            'dbGetPlaylist',
            'dbRestoreXtreamFavorites',
            'dbGetRecentlyViewed',
            'dbClearRecentlyViewed',
            'dbGetAllGlobalFavorites',
            'dbGetGlobalRecentlyAdded',
            'dbAddFavorite',
            'dbRemoveFavorite',
            'dbGetFavorites',
            'dbReorderGlobalFavorites',
            'dbGetRecentItems',
            'dbAddRecentItem',
            'dbClearPlaylistRecentItems',
            'dbRemoveRecentItem',
            'dbRemoveRecentItemsBatch',
            'dbGetContentByXtreamId',
        ].every((methodName) => this.hasDatabaseMethod(methodName));
    }

    get supportsAppStateStorage(): boolean {
        return ['dbGetAppState', 'dbSetAppState'].every((methodName) =>
            this.hasDatabaseMethod(methodName)
        );
    }

    get supportsStalkerPlaylistSqliteSync(): boolean {
        return ['dbGetPlaylist', 'dbCreatePlaylist'].every((methodName) =>
            this.hasDatabaseMethod(methodName)
        );
    }

    get supportsPlaylistRefresh(): boolean {
        return [
            'refreshPlaylist',
            'cancelPlaylistRefresh',
            'onPlaylistRefreshEvent',
        ].every((methodName) => this.hasElectronMethod(methodName));
    }

    get supportsDesktopFileSave(): boolean {
        return (
            this.hasElectronMethod('saveFileDialog') &&
            this.hasElectronMethod('writeFile')
        );
    }

    get supportsXtreamSectionNavigation(): boolean {
        return (
            this.isPwa ||
            this.supportsXtreamSqliteDataSource ||
            this.hasElectronMethod('xtreamRequest')
        );
    }

    private hasDatabaseMethod(methodName: string): boolean {
        const database =
            typeof window === 'undefined'
                ? undefined
                : (pageDatabase() as Record<string, unknown> | undefined);
        return typeof database?.[methodName] === 'function';
    }

    private hasElectronMethod(methodName: string): boolean {
        const bridge = this.electronBridge as
            Record<string, unknown> | undefined;
        return typeof bridge?.[methodName] === 'function';
    }

    private get electronBridge(): RuntimeElectronBridge | undefined {
        if (typeof window === 'undefined') {
            return undefined;
        }

        return window.electron;
    }
}
