import {
    HOSTED_MIRROR_APPLIED,
    HOSTED_MIRROR_INCOMING,
    HOSTED_MIRROR_WATCHED_CHANGED,
    HOSTED_SERVER_ACCESS_CODE,
    HOSTED_SERVER_CONTROL,
    HOSTED_SERVER_PC_FILM,
    HOSTED_SERVER_PC_STOPS,
    HOSTED_SERVER_TAKE_PHONE_FILM,
    HOSTED_SERVER_TMDB_KEY,
    type HostedMirrorIncoming,
    type HostedMirrorWatchedChanged,
} from '@iptvnator/shared/interfaces/hosted-server';
import { createAppMenuListener } from './app-menu-listener';
import { firebaseBackupPasswordPorts } from './firebase-backup-password.preload';
import { firebaseBackupCancelPorts } from './firebase-backup-cancel.preload';
import { firebaseBackupFilePorts } from './firebase-backup-file.preload';
import { firebaseBackupAppliedPorts } from './firebase-backup-applied.preload';
import type {
    ProgrammeSearchRequest,
    AccountTakeoverChoice,
    FirebaseBackupSignIn,
    FirebaseBackupStatus,
    OtherPlayerPlace,
    OtherPlayerReads,
    OtherPlayerRequest,
    ElectronBridgeFavoriteReorderUpdate,
    XtreamFavoriteRemovalRef,
    XtreamBackupFavoriteItem,
    XtreamCatalogStateCondition,
} from '@iptvnator/shared/interfaces';
import type {
    PlaybackCut,
    SourceProbeContext,
} from '@iptvnator/shared/interfaces';
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import {
    APP_MENU_OPEN,
    ACKNOWLEDGE_PLAYLIST_OPEN_REQUEST,
    ANNOUNCE_PLAYLIST_OPEN_LISTENER,
    OPEN_FILE,
    DATABASE_CHECK_RUNNING,
    GAME_WHEN_OVER,
    WINDOW_BACK_REQUESTED,
    WINDOW_FOCUS_APP,
    WINDOW_MINI_FLOAT_ON_TOP,
    WINDOW_MINI_FLOAT_POINTER,
    WINDOW_PHOTOGRAPH_PICTURE,
    WINDOW_SET_NATIVE_THEME,
    FIREBASE_BACKUP_CONNECT,
    FIREBASE_BACKUP_DISCONNECT,
    FIREBASE_BACKUP_SEND_NOW,
    FIREBASE_BACKUP_STATUS,
    FIREBASE_BACKUP_STATUS_CHANGED,
    FIREBASE_BACKUP_APP_SETTINGS,
    FIREBASE_BACKUP_SETTINGS_RESTORED,
    FIREBASE_BACKUP_READ_SETTINGS,
    FIREBASE_BACKUP_KEEP_LISTS,
    FIREBASE_BACKUP_READ_LISTS,
    HEARD_FRENCH_CHANGED_EVENT,
    TMDB_CARD_TITLES_KICK_EVENT,
} from '@iptvnator/shared/interfaces/ipc-commands';
import {
    createPreloadPerformanceCapture,
    toPreloadPerformanceTargetMethod,
} from './preload-performance-capture';
import {
    createXtreamPreloadPerformanceCapture,
    isXtreamPreloadPerformanceCaptureEnabled,
    toXtreamPreloadPerformanceTargetMethod,
} from './xtream-preload-performance-capture';
import type {
    ContentMetadataPatch,
    DownloadMetadataSnapshot,
    ElectronBridgeApi,
    ElectronBridgeBackGestureSource,
    ElectronBridgeDbOperationEvent,
    ElectronBridgeDownloadStartPayload,
    ElectronDownloadMovePlacement,
    ElectronDownloadRelocationProgress,
    ElectronBridgeCurrentProgramsOptions,
    ElectronBridgeEpgGuideWindow,
    ElectronBridgeEpgLookupOptions,
    ElectronBridgeEpgProgress,
    ElectronBridgePlaybackPositionInput,
    ElectronBridgePlaylistInput,
    ElectronBridgePicturePlace,
    ElectronBridgePlaylistOpenRequest,
    ElectronBridgePlaylistUpsertInput,
    ElectronBridgeTrustOptions,
    ElectronBridgePlaylistFetchOptions,
    ElectronBridgeXtreamContentStream,
    PlaybackPositionData,
    Playlist,
    PlaylistRefreshEvent,
    PlaylistRefreshPayload,
    PortalDebugEvent,
    Settings,
    SoundTracksOfTitle,
    TmdbCacheEntry,
    TmdbCacheMediaType,
    TmdbCardTitleCandidate,
    TmdbCardTitleVerdict,
    StreamProbeHeaders,
    StreamProbeOptions,
    AudioRelayOpenPayload,
    CastControl,
    CastPlaybackStatus,
    CastStartPayload,
    VodSourcePin,
    DownloadNotice,
    WaitedArrivalNotice,
    XtreamCatalogUpdateRequest,
    XtreamCategory,
    XtreamDetailAnswerWrite,
} from '@iptvnator/shared/interfaces';
import {
    DEBUG_TRACE_EVENT_CHANNEL,
    isPerformanceCaptureEnabled,
    isRendererApiTraceEnabled,
    roundTraceDuration,
    summarizeForTrace,
} from '../services/debug-trace';
import { tmdbCardTitlesStartDelayMs } from '../services/tmdb-card-titles-start';
import { xtreamDailyUpdateStartDelayMs } from '../services/xtream-daily-update-start';

const PORTAL_DEBUG_EVENT = 'PORTAL_DEBUG_EVENT';
const DB_OPERATION_EVENT = 'DB_OPERATION_EVENT';
const PLAYLIST_REFRESH_EVENT = 'PLAYLIST:REFRESH_EVENT';
const WINDOW_TOGGLE_FULLSCREEN = 'WINDOW:TOGGLE_FULLSCREEN';
const WINDOW_SET_CLOSE_GUARD = 'WINDOW:SET_CLOSE_GUARD';
const WINDOW_CONFIRM_CLOSE = 'WINDOW:CONFIRM_CLOSE';
const WINDOW_CANCEL_CLOSE = 'WINDOW:CANCEL_CLOSE';
const WINDOW_CLOSE_REQUESTED = 'WINDOW:CLOSE_REQUESTED';
const WINDOW_HIDDEN_TO_TRAY = 'WINDOW:HIDDEN_TO_TRAY';
const WAITED_ARRIVAL_NOTICE_SHOW = 'WAITED_ARRIVAL:NOTICE_SHOW';
const WAITED_ARRIVAL_NOTICE_CLOSE = 'WAITED_ARRIVAL:NOTICE_CLOSE';
const WAITED_ARRIVAL_NOTICE_CLICKED = 'WAITED_ARRIVAL:NOTICE_CLICKED';
const DOWNLOAD_NOTICE_SHOW = 'DOWNLOADS:NOTICE_SHOW';
const DOWNLOAD_NOTICE_CLICKED = 'DOWNLOADS:NOTICE_CLICKED';
const PLAYBACK_SET_KEEP_AWAKE = 'PLAYBACK:SET_KEEP_AWAKE';
const PLAYBACK_NOTE_CUT = 'PLAYBACK:NOTE_CUT';
const PLAYBACK_REDEMAND_ASKED = 'PLAYBACK:REDEMAND_ASKED';
const PLAYBACK_REDEMAND_ANSWERED = 'PLAYBACK:REDEMAND_ANSWERED';
const PLAYBACK_FILMS_RESTED = 'PLAYBACK:FILMS_RESTED';

// Always answered: before any player is there, nothing holds a request back.
type FilmMayGoOn = (url: string, cut: boolean) => Promise<boolean>;
let filmMayGoOn: FilmMayGoOn = async () => true;
ipcRenderer.on(
    PLAYBACK_REDEMAND_ASKED,
    (_event, question: number, url: string, cut: boolean) => {
        const answer = (mayGoOn: boolean) =>
            ipcRenderer.send(PLAYBACK_REDEMAND_ANSWERED, question, mayGoOn);
        filmMayGoOn(url, cut).then(answer, () => answer(false));
    }
);

const dbSaveContentProgressListeners = new Set<
    (
        event: Electron.IpcRendererEvent,
        data: ElectronBridgeDbOperationEvent
    ) => void
>();

const shouldTraceRendererApi = isRendererApiTraceEnabled();
const shouldCapturePerformance = isPerformanceCaptureEnabled();
const shouldCaptureXtreamPerformance =
    isXtreamPreloadPerformanceCaptureEnabled();
const preloadPerformanceCapture = createPreloadPerformanceCapture(
    shouldCapturePerformance,
    (channel, marker) => ipcRenderer.send(channel, marker)
);
const xtreamPreloadPerformanceCapture = shouldCaptureXtreamPerformance
    ? createXtreamPreloadPerformanceCapture(true, (channel, marker) =>
          ipcRenderer.send(channel, marker)
      )
    : null;

function emitRendererTrace(payload: {
    method: string;
    phase: 'start' | 'success' | 'error';
    args?: unknown;
    durationMs?: number;
    error?: unknown;
    result?: unknown;
}): void {
    if (!shouldTraceRendererApi) {
        return;
    }

    ipcRenderer.send(DEBUG_TRACE_EVENT_CHANNEL, payload);
}

function wrapElectronApi<T extends object>(api: T): T {
    if (!shouldTraceRendererApi && !shouldCapturePerformance) {
        return api;
    }

    return Object.fromEntries(
        Object.entries(api).map(([name, value]) => {
            const isPreloadPerformanceTarget =
                toPreloadPerformanceTargetMethod(name) !== null;
            const isXtreamPreloadPerformanceTarget =
                shouldCaptureXtreamPerformance &&
                toXtreamPreloadPerformanceTargetMethod(name) !== null;
            if (
                typeof value !== 'function' ||
                name.startsWith('on') ||
                name.startsWith('remove') ||
                (!shouldTraceRendererApi &&
                    !isPreloadPerformanceTarget &&
                    !isXtreamPreloadPerformanceTarget)
            ) {
                return [name, value];
            }

            const original = value as (...args: unknown[]) => unknown;

            return [
                name,
                (...args: unknown[]) => {
                    const startedAt = shouldTraceRendererApi
                        ? (globalThis.performance?.now?.() ?? Date.now())
                        : 0;
                    if (shouldTraceRendererApi) {
                        emitRendererTrace({
                            args: summarizeForTrace(args),
                            method: name,
                            phase: 'start',
                        });
                    }
                    const performanceCall = preloadPerformanceCapture.start(
                        name,
                        args
                    );
                    const xtreamPerformanceCall =
                        xtreamPreloadPerformanceCapture?.start(name, args) ??
                        null;

                    try {
                        const result = original(...args);

                        if (
                            result &&
                            typeof (result as PromiseLike<unknown>).then ===
                                'function'
                        ) {
                            return (result as Promise<unknown>)
                                .then((resolvedValue) => {
                                    if (shouldTraceRendererApi) {
                                        emitRendererTrace({
                                            durationMs: roundTraceDuration(
                                                (globalThis.performance?.now?.() ??
                                                    Date.now()) - startedAt
                                            ),
                                            method: name,
                                            phase: 'success',
                                            result: summarizeForTrace(
                                                resolvedValue
                                            ),
                                        });
                                    }
                                    preloadPerformanceCapture.success(
                                        performanceCall,
                                        resolvedValue
                                    );
                                    xtreamPreloadPerformanceCapture?.success(
                                        xtreamPerformanceCall
                                    );
                                    return resolvedValue;
                                })
                                .catch((error: unknown) => {
                                    if (shouldTraceRendererApi) {
                                        emitRendererTrace({
                                            durationMs: roundTraceDuration(
                                                (globalThis.performance?.now?.() ??
                                                    Date.now()) - startedAt
                                            ),
                                            error: summarizeForTrace(error),
                                            method: name,
                                            phase: 'error',
                                        });
                                    }
                                    preloadPerformanceCapture.error(
                                        performanceCall
                                    );
                                    xtreamPreloadPerformanceCapture?.error(
                                        xtreamPerformanceCall
                                    );
                                    throw error;
                                });
                        }

                        if (shouldTraceRendererApi) {
                            emitRendererTrace({
                                durationMs: roundTraceDuration(
                                    (globalThis.performance?.now?.() ??
                                        Date.now()) - startedAt
                                ),
                                method: name,
                                phase: 'success',
                                result: summarizeForTrace(result),
                            });
                        }
                        preloadPerformanceCapture.success(
                            performanceCall,
                            result
                        );
                        xtreamPreloadPerformanceCapture?.success(
                            xtreamPerformanceCall
                        );

                        return result;
                    } catch (error) {
                        if (shouldTraceRendererApi) {
                            emitRendererTrace({
                                durationMs: roundTraceDuration(
                                    (globalThis.performance?.now?.() ??
                                        Date.now()) - startedAt
                                ),
                                error: summarizeForTrace(error),
                                method: name,
                                phase: 'error',
                            });
                        }
                        preloadPerformanceCapture.error(performanceCall);
                        xtreamPreloadPerformanceCapture?.error(
                            xtreamPerformanceCall
                        );
                        throw error;
                    }
                },
            ];
        })
    ) as T;
}

const electronApi: ElectronBridgeApi = {
    onAppMenuAction: createAppMenuListener(ipcRenderer),
    hostedServerControl: (command) =>
        ipcRenderer.invoke(HOSTED_SERVER_CONTROL, command),
    hostedServerAccessCode: () => ipcRenderer.invoke(HOSTED_SERVER_ACCESS_CODE),
    // 3R-TEL-ACTEUR-TMDB-F5: the PC's TMDB key, kept in memory for its phone.
    hostedServerTmdbKey: (key) =>
        ipcRenderer.invoke(HOSTED_SERVER_TMDB_KEY, key),
    // C407 D: the PC's own stops, kept in memory for its phone; and what it
    // reads now, when it reads (4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1).
    hostedServerPcStops: (...said) =>
        ipcRenderer.invoke(HOSTED_SERVER_PC_STOPS, ...said),
    // Idea 174: the film the PC plays, for its phone's « Sur ton PC ».
    hostedServerPcFilm: (film) =>
        ipcRenderer.invoke(HOSTED_SERVER_PC_FILM, film),
    // The other way: « Continuer ici », the film its phone plays.
    hostedServerTakePhoneFilm: (device) =>
        ipcRenderer.invoke(HOSTED_SERVER_TAKE_PHONE_FILM, device),
    // T3 (C245 b): the phone's accounts, written by the PC page.
    onHostedMirrorIncoming: (callback) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: HostedMirrorIncoming
        ) => callback(data);
        ipcRenderer.on(HOSTED_MIRROR_INCOMING, handler);
        return () =>
            ipcRenderer.removeListener(HOSTED_MIRROR_INCOMING, handler);
    },
    hostedMirrorApplied: (requestId, ids) =>
        ipcRenderer.invoke(HOSTED_MIRROR_APPLIED, requestId, ids),
    // T3 step 3: favourites, views or resume points came from the phone.
    onHostedMirrorWatchedChanged: (callback) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: HostedMirrorWatchedChanged
        ) => callback(data);
        ipcRenderer.on(HOSTED_MIRROR_WATCHED_CHANGED, handler);
        return () =>
            ipcRenderer.removeListener(HOSTED_MIRROR_WATCHED_CHANGED, handler);
    },
    // 3R-FIREBASE: Settings → Backup; the password never comes back.
    firebaseBackupStatus: () => ipcRenderer.invoke(FIREBASE_BACKUP_STATUS),
    firebaseBackupConnect: (input: FirebaseBackupSignIn) =>
        ipcRenderer.invoke(FIREBASE_BACKUP_CONNECT, input),
    firebaseBackupDisconnect: () =>
        ipcRenderer.invoke(FIREBASE_BACKUP_DISCONNECT),
    firebaseBackupSendNow: () => ipcRenderer.invoke(FIREBASE_BACKUP_SEND_NOW),
    // 3R-FIREBASE-ANNULER-ENVOI-F5: « Annuler » the send under way.
    ...firebaseBackupCancelPorts,
    // 3R-FIREBASE-CHANGER-MDP: « Changer le mot de passe ».
    ...firebaseBackupPasswordPorts,
    // 3R-SAUVEGARDE-FICHIER-FIREBASE: the connection in the backup file.
    ...firebaseBackupFilePorts,
    ...firebaseBackupAppliedPorts,
    onFirebaseBackupStatus: (
        callback: (status: FirebaseBackupStatus) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            status: FirebaseBackupStatus
        ) => callback(status);
        ipcRenderer.on(FIREBASE_BACKUP_STATUS_CHANGED, handler);
        return () =>
            ipcRenderer.removeListener(FIREBASE_BACKUP_STATUS_CHANGED, handler);
    },
    // 3R-FIREBASE-TOUT-PETIT: the settings mirrored for the backup, and
    // those read back from it on a new PC; at the window's start (C426 B),
    // the shared ones the window must take.
    firebaseBackupMirrorSettings: (
        settings: Partial<Settings>,
        atStart?: boolean
    ) => ipcRenderer.invoke(FIREBASE_BACKUP_APP_SETTINGS, settings, atStart),
    onFirebaseBackupSettingsRestored: (
        callback: (settings: Partial<Settings>) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            settings: Partial<Settings>
        ) => callback(settings);
        ipcRenderer.on(FIREBASE_BACKUP_SETTINGS_RESTORED, handler);
        return () =>
            ipcRenderer.removeListener(
                FIREBASE_BACKUP_SETTINGS_RESTORED,
                handler
            );
    },
    firebaseBackupReadSettings: () =>
        ipcRenderer.invoke(FIREBASE_BACKUP_READ_SETTINGS),
    // The titles taken off the Home page, kept for the backup; and those kept
    // in the base, for a new PC.
    firebaseBackupKeepLists: (lists) =>
        ipcRenderer.invoke(FIREBASE_BACKUP_KEEP_LISTS, lists),
    firebaseBackupReadLists: () =>
        ipcRenderer.invoke(FIREBASE_BACKUP_READ_LISTS),
    // The background listening showed or hid a film or series (C142 a).
    onHeardFrenchChanged: (callback) => {
        const handler = () => callback();
        ipcRenderer.on(HEARD_FRENCH_CHANGED_EVENT, handler);
        return () =>
            ipcRenderer.removeListener(HEARD_FRENCH_CHANGED_EVENT, handler);
    },
    // A film or series import just ended: the cards' French names (C144 a).
    onTmdbCardTitlesKick: (callback) => {
        const handler = () => callback();
        ipcRenderer.on(TMDB_CARD_TITLES_KICK_EVENT, handler);
        return () =>
            ipcRenderer.removeListener(TMDB_CARD_TITLES_KICK_EVENT, handler);
    },
    onPortalDebugEvent: (callback: (data: PortalDebugEvent) => void) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: PortalDebugEvent
        ) => callback(data);
        ipcRenderer.on(PORTAL_DEBUG_EVENT, handler);
        return () => ipcRenderer.off(PORTAL_DEBUG_EVENT, handler);
    },
    // EPG progress listener
    onEpgProgress: (callback: (data: ElectronBridgeEpgProgress) => void) => {
        ipcRenderer.on('EPG_PROGRESS_UPDATE', (_event, data) => callback(data));
    },
    // Playback position update listener - returns unsubscribe function
    onPlaybackPositionUpdate: (
        callback: (data: PlaybackPositionData) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: PlaybackPositionData
        ) => callback(data);
        ipcRenderer.on('playback-position-update', handler);
        return () => ipcRenderer.off('playback-position-update', handler);
    },
    onDbOperationEvent: (
        callback: (data: ElectronBridgeDbOperationEvent) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: ElectronBridgeDbOperationEvent
        ) => callback(data);
        ipcRenderer.on(DB_OPERATION_EVENT, handler);
        return () => ipcRenderer.off(DB_OPERATION_EVENT, handler);
    },
    onPlaylistRefreshEvent: (
        callback: (data: PlaylistRefreshEvent) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: PlaylistRefreshEvent
        ) => callback(data);
        ipcRenderer.on(PLAYLIST_REFRESH_EVENT, handler);
        return () => ipcRenderer.off(PLAYLIST_REFRESH_EVENT, handler);
    },
    // DB save content progress listener
    onDbSaveContentProgress: (callback: (count: number) => void) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            data: ElectronBridgeDbOperationEvent
        ) => {
            if (
                data.operation !== 'save-content' ||
                data.status !== 'progress'
            ) {
                return;
            }

            callback(data.increment ?? data.current ?? 0);
        };

        dbSaveContentProgressListeners.add(handler);
        ipcRenderer.on(DB_OPERATION_EVENT, handler);
    },
    // Remove DB save content progress listener
    removeDbSaveContentProgress: () => {
        dbSaveContentProgressListeners.forEach((handler) => {
            ipcRenderer.off(DB_OPERATION_EVENT, handler);
        });
        dbSaveContentProgressListeners.clear();
    },
    platform: process.platform,
    // No app update commands: Aurora has no automatic updates (Hugo #434,
    // 16 Nov 2026 at 23:35). Without them the renderer shows no update UI.
    showApplicationMenu: () => ipcRenderer.invoke(APP_MENU_OPEN),
    setNativeThemeMode: (mode: 'light' | 'dark' | 'system') =>
        ipcRenderer.invoke(WINDOW_SET_NATIVE_THEME, mode),
    // 4b-1 b — the mini out of the app: « Ouvrir Aurora », and its pin.
    focusAppWindow: () => ipcRenderer.invoke(WINDOW_FOCUS_APP),
    setMiniFloatOnTop: (onTop: boolean) =>
        ipcRenderer.invoke(WINDOW_MINI_FLOAT_ON_TOP, onTop === true),
    onMiniFloatPointer: (callback: (over: boolean) => void) => {
        const handler = (_event: Electron.IpcRendererEvent, over: unknown) =>
            callback(over === true);
        ipcRenderer.on(WINDOW_MINI_FLOAT_POINTER, handler);
        return () => ipcRenderer.off(WINDOW_MINI_FLOAT_POINTER, handler);
    },
    // Idea 3 — the picture that shows, for the black bars of its film.
    photographPicture: (place: ElectronBridgePicturePlace) =>
        ipcRenderer.invoke(WINDOW_PHOTOGRAPH_PICTURE, place),
    toggleFullScreenWindow: () => ipcRenderer.invoke(WINDOW_TOGGLE_FULLSCREEN),
    databaseCheckRunning: () => ipcRenderer.invoke(DATABASE_CHECK_RUNNING),
    whenGameOver: () => ipcRenderer.invoke(GAME_WHEN_OVER),
    onWindowBackRequested: (
        callback: (source: ElectronBridgeBackGestureSource) => void
    ) => {
        // Only the known source crosses the bridge.
        const handler = (
            _event: Electron.IpcRendererEvent,
            source: unknown
        ) => {
            if (source === 'app-command') {
                callback(source);
            }
        };
        ipcRenderer.on(WINDOW_BACK_REQUESTED, handler);
        return () => ipcRenderer.off(WINDOW_BACK_REQUESTED, handler);
    },
    setWindowCloseGuard: (active: boolean) =>
        ipcRenderer.invoke(WINDOW_SET_CLOSE_GUARD, active),
    confirmWindowClose: () => ipcRenderer.invoke(WINDOW_CONFIRM_CLOSE),
    cancelWindowClose: (requestId?: number) =>
        ipcRenderer.invoke(WINDOW_CANCEL_CLOSE, requestId),
    onWindowCloseRequested: (callback: (requestId: number) => void) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            requestId: number
        ) => callback(requestId);
        ipcRenderer.on(WINDOW_CLOSE_REQUESTED, handler);
        return () => ipcRenderer.off(WINDOW_CLOSE_REQUESTED, handler);
    },
    onWindowHiddenToTray: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on(WINDOW_HIDDEN_TO_TRAY, handler);
        return () => ipcRenderer.off(WINDOW_HIDDEN_TO_TRAY, handler);
    },
    showWaitedArrivalNotice: (notice: WaitedArrivalNotice) =>
        ipcRenderer.invoke(WAITED_ARRIVAL_NOTICE_SHOW, {
            title: String(notice?.title ?? ''),
            body: String(notice?.body ?? ''),
        }),
    closeWaitedArrivalNotice: () =>
        ipcRenderer.invoke(WAITED_ARRIVAL_NOTICE_CLOSE),
    onWaitedArrivalNoticeClicked: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on(WAITED_ARRIVAL_NOTICE_CLICKED, handler);
        return () => ipcRenderer.off(WAITED_ARRIVAL_NOTICE_CLICKED, handler);
    },
    showDownloadNotice: (notice: DownloadNotice) =>
        ipcRenderer.invoke(DOWNLOAD_NOTICE_SHOW, {
            title: String(notice?.title ?? ''),
            body: String(notice?.body ?? ''),
            actions: (notice?.actions ?? []).map(({ label, front }) => ({
                label: String(label),
                front: front === true,
            })),
        }),
    onDownloadNoticeClicked: (callback: (action: number | null) => void) => {
        const handler = (_event: unknown, action: number | null) =>
            callback(action);
        ipcRenderer.on(DOWNLOAD_NOTICE_CLICKED, handler);
        return () => ipcRenderer.off(DOWNLOAD_NOTICE_CLICKED, handler);
    },
    setPlaybackKeepAwake: (active: boolean) =>
        ipcRenderer.invoke(PLAYBACK_SET_KEEP_AWAKE, active === true),
    notePlaybackCut: (cut: PlaybackCut) =>
        ipcRenderer.invoke(PLAYBACK_NOTE_CUT, cut),
    onFilmRedemand: (mayGoOn: FilmMayGoOn) => {
        filmMayGoOn = mayGoOn;
    },
    filmsRested: (urls: readonly string[]) =>
        ipcRenderer.send(PLAYBACK_FILMS_RESTED, urls),
    fetchPlaylistByUrl: (
        url: string,
        title?: string,
        options?: ElectronBridgePlaylistFetchOptions
    ) => ipcRenderer.invoke('fetch-playlist-by-url', url, title, options),
    probePlaylistUrl: (
        url: string,
        options?: ElectronBridgePlaylistFetchOptions
    ) => ipcRenderer.invoke('probe-playlist-url', url, options),
    updatePlaylistFromFilePath: (filePath: string, title: string) =>
        ipcRenderer.invoke('update-playlist-from-file-path', filePath, title),
    openPlaylistFromFile: () => ipcRenderer.invoke('open-playlist-from-file'),
    onPlaylistOpenRequest: (
        callback: (request: ElectronBridgePlaylistOpenRequest) => void
    ) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            request: ElectronBridgePlaylistOpenRequest
        ) => callback(request);
        ipcRenderer.on(OPEN_FILE, handler);
        return () => ipcRenderer.off(OPEN_FILE, handler);
    },
    announcePlaylistOpenListener: () =>
        ipcRenderer.invoke(ANNOUNCE_PLAYLIST_OPEN_LISTENER),
    acknowledgePlaylistOpenRequest: (requestId: string) =>
        ipcRenderer.invoke(ACKNOWLEDGE_PLAYLIST_OPEN_REQUEST, requestId),
    getPathForFile: (file: File) => webUtils.getPathForFile(file),
    saveFileDialog: (
        defaultPath: string,
        filters?: { name: string; extensions: string[] }[]
    ) => ipcRenderer.invoke('save-file-dialog', defaultPath, filters),
    writeFile: (filePath: string, content: string) =>
        ipcRenderer.invoke('write-file', filePath, content),
    setUserAgent: (
        userAgent?: string | null,
        referer?: string | null,
        scopeUrl?: string | null,
        credentials?: {
            authorization?: string | null;
            cookie?: string | null;
        } | null,
        origin?: string | null
    ) =>
        ipcRenderer.invoke(
            'set-user-agent',
            userAgent,
            referer,
            scopeUrl,
            credentials,
            origin
        ),
    autoUpdatePlaylists: (
        playlists: Playlist[],
        options?: ElectronBridgeTrustOptions
    ) => ipcRenderer.invoke('AUTO_UPDATE', playlists, options),
    setEpgEnabled: (enabled: boolean) =>
        ipcRenderer.invoke('EPG_SET_ENABLED', enabled),
    fetchEpg: (urls: string[], options?: ElectronBridgeTrustOptions) =>
        ipcRenderer.invoke('FETCH_EPG', { url: urls, options }),
    getChannelPrograms: (
        channelId: string,
        options?: ElectronBridgeEpgLookupOptions
    ) => ipcRenderer.invoke('GET_CHANNEL_PROGRAMS', { channelId, options }),
    getCurrentProgramsBatch: (
        channelIds: string[],
        options?: ElectronBridgeCurrentProgramsOptions
    ) =>
        ipcRenderer.invoke('GET_CURRENT_PROGRAMS_BATCH', {
            channelIds,
            options,
        }),
    getEpgChannelMetadata: (
        channelIds: string[],
        options?: ElectronBridgeEpgLookupOptions
    ) =>
        ipcRenderer.invoke('EPG_GET_CHANNEL_METADATA', { channelIds, options }),
    getEpgChannels: () => ipcRenderer.invoke('EPG_GET_CHANNELS'),
    getEpgProgramsForChannels: (window: ElectronBridgeEpgGuideWindow) =>
        ipcRenderer.invoke('EPG_GET_PROGRAMS_FOR_CHANNELS', window),
    getEpgProgramCoverage: (window: ElectronBridgeEpgGuideWindow) =>
        ipcRenderer.invoke('EPG_GET_PROGRAM_COVERAGE', window),
    forceFetchEpg: (url: string, options?: ElectronBridgeTrustOptions) =>
        ipcRenderer.invoke('EPG_FORCE_FETCH', { url, options }),
    openEpgFileDialog: () => ipcRenderer.invoke('EPG_OPEN_FILE_DIALOG'),
    clearEpgData: () => ipcRenderer.invoke('EPG_CLEAR_ALL'),
    reconcileEpgSources: (urls: string[], epgEnabled?: boolean) =>
        ipcRenderer.invoke('EPG_RECONCILE_SOURCES', {
            urls,
            ...(epgEnabled === undefined ? {} : { epgEnabled }),
        }),
    clearEpgDataForSource: (sourceUrl: string) =>
        ipcRenderer.invoke('EPG_CLEAR_SOURCE', { sourceUrl }),
    checkEpgFreshness: (urls: string[], maxAgeHours?: number) =>
        ipcRenderer.invoke('EPG_CHECK_FRESHNESS', { urls, maxAgeHours }),
    searchEpgPrograms: (searchTerm: string, limit?: number) =>
        ipcRenderer.invoke('EPG_DB_SEARCH_PROGRAMS', searchTerm, limit),
    getEpgMapping: (channelKey: string) =>
        ipcRenderer.invoke('EPG_MAPPING_GET', { channelKey }),
    getEpgMappingsBatch: (channelKeys: string[]) =>
        ipcRenderer.invoke('EPG_MAPPING_GET_BATCH', { channelKeys }),
    setEpgMapping: (
        channelKey: string,
        epgChannelId: string,
        playlistId?: string
    ) =>
        ipcRenderer.invoke('EPG_MAPPING_SET', {
            channelKey,
            epgChannelId,
            playlistId,
        }),
    deleteEpgMapping: (channelKey: string) =>
        ipcRenderer.invoke('EPG_MAPPING_DELETE', { channelKey }),
    searchEpgChannels: (searchTerm: string, limit?: number) =>
        ipcRenderer.invoke('EPG_CHANNEL_SEARCH', { searchTerm, limit }),
    updateSettings: (settings: Partial<Settings>) =>
        ipcRenderer.invoke('SETTINGS_UPDATE', settings),
    cancelSourceProbe: (id: string) =>
        ipcRenderer.invoke('SOURCE_HEALTH_CANCEL', id),
    probeM3uSource: (payload: unknown) =>
        ipcRenderer.invoke('M3U_SOURCE_PROBE', payload),
    stalkerRequest: (payload: {
        probe?: SourceProbeContext;
        url: string;
        macAddress: string;
        params: Record<string, string>;
        token?: string;
        serialNumber?: string;
        requestId?: string;
        skipConnectionGuard?: boolean;
    }) => ipcRenderer.invoke('STALKER_REQUEST', payload),
    resetHostConnectivityGuard: (url: string) =>
        ipcRenderer.invoke('CONNECTIVITY_GUARD_RESET', { url }),
    resetAllHostConnectivityGuards: () =>
        ipcRenderer.invoke('CONNECTIVITY_GUARD_RESET', { all: true }),
    copyErrorReport: () => ipcRenderer.invoke('ERROR_REPORT:COPY'),
    listOtherPlayers: () => ipcRenderer.invoke('OTHER_PLAYER:LIST'),
    openInOtherPlayer: (request: OtherPlayerRequest) =>
        ipcRenderer.invoke('OTHER_PLAYER:OPEN', request),
    onOtherPlayerPlace: (callback: (place: OtherPlayerPlace) => void) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            place: OtherPlayerPlace
        ) => callback(place);
        ipcRenderer.on('OTHER_PLAYER:PLACE', handler);
        return () => ipcRenderer.off('OTHER_PLAYER:PLACE', handler);
    },
    onOtherPlayerReads: (callback: (reads: OtherPlayerReads) => void) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            reads: OtherPlayerReads
        ) => callback(reads);
        ipcRenderer.on('OTHER_PLAYER:READS', handler);
        return () => ipcRenderer.off('OTHER_PLAYER:READS', handler);
    },
    xtreamRequest: (payload: {
        userAgent?: string;
        probe?: SourceProbeContext;
        connectionTest?: boolean;
        url: string;
        params: Record<string, string>;
        requestId?: string;
        sessionId?: string;
        suppressErrorLog?: boolean;
    }) => ipcRenderer.invoke('XTREAM_REQUEST', payload),
    xtreamCancelSession: (sessionId: string) =>
        ipcRenderer.invoke('XTREAM_CANCEL_SESSION', sessionId),
    xtreamProbeUrl: (url: string, method?: 'GET' | 'HEAD') =>
        ipcRenderer.invoke('XTREAM_PROBE_URL', { url, method }),
    probeStreamUrl: (
        url: string,
        method?: 'GET' | 'HEAD',
        headers?: StreamProbeHeaders,
        options?: StreamProbeOptions
    ) =>
        ipcRenderer.invoke('STREAM_PROBE_URL', {
            url,
            method,
            ...headers,
            ...(options?.detectEmptyBody ? { detectEmptyBody: true } : {}),
        }),
    openAudioRelay: (payload: AudioRelayOpenPayload) =>
        ipcRenderer.invoke('AUDIO_RELAY_OPEN', {
            url: payload.url,
            userAgent: payload.userAgent,
            referer: payload.referer,
            origin: payload.origin,
            ...(payload.convertVideo === true ? { convertVideo: true } : {}),
            ...(payload.startSeconds
                ? { startSeconds: payload.startSeconds }
                : {}),
            ...(payload.rewrapVideo === true ? { rewrapVideo: true } : {}),
            ...(payload.live === true ? { live: true } : {}),
        }),
    closeAudioRelay: (token: string) =>
        ipcRenderer.invoke('AUDIO_RELAY_CLOSE', token),
    readAudioRelaySubtitles: (token: string, after: number) =>
        ipcRenderer.invoke('AUDIO_RELAY_SUBTITLES', token, after),
    // The TV (C228 d): only a click sends to it (castStart, castControl).
    castDiscover: () => ipcRenderer.invoke('CAST_DISCOVER'),
    castStart: (payload: CastStartPayload) =>
        ipcRenderer.invoke('CAST_START', {
            deviceId: payload.deviceId,
            queue: payload.queue,
        }),
    castControl: (command: CastControl) =>
        ipcRenderer.invoke('CAST_CONTROL', command),
    castState: () => ipcRenderer.invoke('CAST_STATE'),
    onCastStatus: (callback: (status: CastPlaybackStatus) => void) => {
        const handler = (
            _event: Electron.IpcRendererEvent,
            status: CastPlaybackStatus
        ) => callback(status);
        ipcRenderer.on('CAST_STATUS_UPDATE', handler);
        return () => ipcRenderer.off('CAST_STATUS_UPDATE', handler);
    },
    refreshPlaylist: (payload: PlaylistRefreshPayload) =>
        ipcRenderer.invoke('PLAYLIST:REFRESH', payload),
    cancelPlaylistRefresh: (operationId: string) =>
        ipcRenderer.invoke('PLAYLIST:CANCEL_REFRESH', operationId),
    // Database operations
    dbCreatePlaylist: (playlist: ElectronBridgePlaylistUpsertInput) =>
        ipcRenderer.invoke('DB_CREATE_PLAYLIST', playlist),
    dbGetPlaylist: (playlistId: string) =>
        ipcRenderer.invoke('DB_GET_PLAYLIST', playlistId),
    dbSetPlaylistServerTimezone: (
        playlistId: string,
        connection: { serverUrl: string; username: string; password: string },
        serverTimezone: string
    ) =>
        ipcRenderer.invoke(
            'DB_SET_PLAYLIST_SERVER_TIMEZONE',
            playlistId,
            connection,
            serverTimezone
        ),
    dbUpsertAppPlaylist: (playlist: Playlist, _operationId?: string) =>
        ipcRenderer.invoke('DB_UPSERT_APP_PLAYLIST', playlist),
    dbMigrateAppPlaylists: (playlists: Playlist[]) =>
        ipcRenderer.invoke('DB_MIGRATE_APP_PLAYLISTS', playlists),
    dbRecoverLegacyPlaylists: () =>
        ipcRenderer.invoke('DB_RECOVER_LEGACY_PLAYLISTS'),
    dbUpsertAppPlaylists: (playlists: Playlist[]) =>
        ipcRenderer.invoke('DB_UPSERT_APP_PLAYLISTS', playlists),
    dbGetAppPlaylists: () => ipcRenderer.invoke('DB_GET_APP_PLAYLISTS'),
    dbGetAppPlaylistMetas: () =>
        ipcRenderer.invoke('DB_GET_APP_PLAYLIST_METAS'),
    dbGetAppPlaylist: (
        playlistId: string,
        _operationId?: string,
        asStored?: boolean
    ) =>
        asStored
            ? ipcRenderer.invoke('DB_GET_APP_PLAYLIST', playlistId, true)
            : ipcRenderer.invoke('DB_GET_APP_PLAYLIST', playlistId),
    dbGetAppPlaylistFavoriteChannels: (playlistId: string) =>
        ipcRenderer.invoke('DB_GET_APP_PLAYLIST_FAVORITE_CHANNELS', playlistId),
    dbUpdatePlaylist: (
        playlistId: string,
        updates: Partial<Playlist> | ElectronBridgePlaylistInput
    ) => ipcRenderer.invoke('DB_UPDATE_PLAYLIST', playlistId, updates),
    dbDeletePlaylist: (playlistId: string, operationId?: string) =>
        ipcRenderer.invoke('DB_DELETE_PLAYLIST', playlistId, operationId),
    dbDeleteXtreamContent: (
        playlistId: string,
        operationId?: string,
        contentTypes?: import('@iptvnator/shared/interfaces').XtreamContentType[]
    ) =>
        ipcRenderer.invoke(
            'DB_DELETE_XTREAM_CONTENT',
            playlistId,
            operationId,
            ...(contentTypes === undefined ? [] : [contentTypes])
        ),
    dbRestoreXtreamFavorites: (
        playlistId: string,
        favorites: XtreamBackupFavoriteItem[],
        restoreId?: string
    ) =>
        ipcRenderer.invoke(
            'DB_RESTORE_XTREAM_FAVORITES',
            playlistId,
            favorites,
            restoreId
        ),
    dbRestoreXtreamUserData: (
        playlistId: string,
        favorites: unknown[],
        recentlyViewed: unknown[],
        operationId?: string
    ) =>
        ipcRenderer.invoke(
            'DB_RESTORE_XTREAM_USER_DATA',
            playlistId,
            favorites,
            recentlyViewed,
            operationId
        ),
    dbHasCategories: (playlistId: string, type: string) =>
        ipcRenderer.invoke('DB_HAS_CATEGORIES', playlistId, type),
    dbGetCategories: (playlistId: string, type: string) =>
        ipcRenderer.invoke('DB_GET_CATEGORIES', playlistId, type),
    dbSaveCategories: (
        playlistId: string,
        categories: XtreamCategory[],
        type: string,
        hiddenCategoryXtreamIds?: number[]
    ) =>
        ipcRenderer.invoke(
            'DB_SAVE_CATEGORIES',
            playlistId,
            categories,
            type,
            hiddenCategoryXtreamIds
        ),
    dbGetAllCategories: (playlistId: string, type: string) =>
        ipcRenderer.invoke('DB_GET_ALL_CATEGORIES', playlistId, type),
    dbUpdateCategoryVisibility: (
        categoryIds: number[],
        hidden: boolean,
        explicit?: boolean
    ) =>
        ipcRenderer.invoke(
            'DB_UPDATE_CATEGORY_VISIBILITY',
            categoryIds,
            hidden,
            ...(explicit === undefined ? [] : [explicit])
        ),
    dbHasContent: (playlistId: string, type: string) =>
        ipcRenderer.invoke('DB_HAS_CONTENT', playlistId, type),
    dbCountContentByType: (playlistId: string) =>
        ipcRenderer.invoke('DB_COUNT_CONTENT_BY_TYPE', playlistId),
    dbGetCatalogRevision: () => ipcRenderer.invoke('DB_GET_CATALOG_REVISION'),
    dbTitlesToldApartByCountry: (playlistId: string) =>
        ipcRenderer.invoke('DB_TITLES_TOLD_APART_BY_COUNTRY', playlistId),
    dbSearchProgrammes: (request: ProgrammeSearchRequest) =>
        ipcRenderer.invoke('DB_SEARCH_PROGRAMMES', request),
    dbGetContent: (playlistId: string, type: string, form?: 'columns') =>
        ipcRenderer.invoke(
            'DB_GET_CONTENT',
            playlistId,
            type,
            ...(form === undefined ? [] : [form])
        ),
    dbSaveContent: (
        playlistId: string,
        streams: ElectronBridgeXtreamContentStream[],
        type: string,
        operationId?: string
    ) =>
        ipcRenderer.invoke(
            'DB_SAVE_CONTENT',
            playlistId,
            streams,
            type,
            operationId
        ),
    // R5: the main downloads the lists; only their counts come back.
    xtreamUpdateCatalog: (request: XtreamCatalogUpdateRequest) =>
        ipcRenderer.invoke('XTREAM_UPDATE_CATALOG', request),
    // A value, not a method: read here, no IPC before the first card.
    xtreamDailyUpdateStartMs: xtreamDailyUpdateStartDelayMs(),
    dbClearXtreamImportCache: (
        playlistId: string,
        type: 'live' | 'movie' | 'series'
    ) => ipcRenderer.invoke('DB_CLEAR_XTREAM_IMPORT_CACHE', playlistId, type),
    dbSearchContent: (
        playlistId: string,
        searchTerm: string,
        types: string[],
        excludeHidden?: boolean,
        nearly?: boolean
    ) =>
        ipcRenderer.invoke(
            'DB_SEARCH_CONTENT',
            playlistId,
            searchTerm,
            types,
            excludeHidden,
            nearly
        ),
    dbGetGlobalRecentlyAdded: (
        kind: 'all' | 'vod' | 'series',
        limit?: number,
        playlistType?:
            'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url'
    ) =>
        ipcRenderer.invoke(
            'DB_GET_GLOBAL_RECENTLY_ADDED',
            kind,
            limit,
            playlistType
        ),
    dbGetRecentlyViewed: () => ipcRenderer.invoke('DB_GET_RECENTLY_VIEWED'),
    dbClearRecentlyViewed: () => ipcRenderer.invoke('DB_CLEAR_RECENTLY_VIEWED'),
    // Favorites
    dbAddFavorite: (
        contentId: number,
        playlistId: string,
        backdropUrl?: string
    ) =>
        ipcRenderer.invoke(
            'DB_ADD_FAVORITE',
            contentId,
            playlistId,
            backdropUrl
        ),
    dbRemoveFavorite: (
        contentId: XtreamFavoriteRemovalRef,
        playlistId: string
    ) => ipcRenderer.invoke('DB_REMOVE_FAVORITE', contentId, playlistId),
    dbIsFavorite: (contentId: number, playlistId: string) =>
        ipcRenderer.invoke('DB_IS_FAVORITE', contentId, playlistId),
    dbGetFavoritesForBackup: (playlistId: string) =>
        ipcRenderer.invoke('DB_GET_FAVORITES_FOR_BACKUP', playlistId),
    dbGetFavorites: (playlistId: string) =>
        ipcRenderer.invoke('DB_GET_FAVORITES', playlistId),
    dbGetAllGlobalFavorites: () =>
        ipcRenderer.invoke('DB_GET_ALL_GLOBAL_FAVORITES'),
    dbReorderGlobalFavorites: (
        updates: ElectronBridgeFavoriteReorderUpdate[]
    ) => ipcRenderer.invoke('DB_REORDER_GLOBAL_FAVORITES', updates),
    // Recently viewed (playlist-specific)
    dbGetRecentItems: (playlistId: string, options?: { all?: boolean }) =>
        ipcRenderer.invoke(
            'DB_GET_RECENT_ITEMS',
            playlistId,
            ...(options ? [options] : [])
        ),
    dbAddRecentItem: (
        contentId: number,
        playlistId: string,
        backdropUrl?: string
    ) =>
        ipcRenderer.invoke(
            'DB_ADD_RECENT_ITEM',
            contentId,
            playlistId,
            backdropUrl
        ),
    dbClearPlaylistRecentItems: (playlistId: string, keep?: number[]) =>
        ipcRenderer.invoke(
            'DB_CLEAR_PLAYLIST_RECENT_ITEMS',
            playlistId,
            ...(keep ? [keep] : [])
        ),
    dbRemoveRecentItem: (contentId: number, playlistId: string) =>
        ipcRenderer.invoke('DB_REMOVE_RECENT_ITEM', contentId, playlistId),
    dbRemoveRecentItemsBatch: (
        items: { contentId: number; playlistId: string }[]
    ) => ipcRenderer.invoke('DB_REMOVE_RECENT_ITEMS_BATCH', items),
    dbGetContentByXtreamId: (
        xtreamId: number,
        playlistId: string,
        contentType?: 'live' | 'movie' | 'series',
        identity?: ContentMetadataPatch,
        categoryId?: number
    ) =>
        ipcRenderer.invoke(
            'DB_GET_CONTENT_BY_XTREAM_ID',
            xtreamId,
            playlistId,
            contentType,
            ...(categoryId !== undefined
                ? [identity, categoryId]
                : identity
                  ? [identity]
                  : [])
        ),
    dbGetContentByXtreamIds: (
        xtreamIds: number[],
        playlistId: string,
        contentType: 'live' | 'movie' | 'series'
    ) =>
        ipcRenderer.invoke(
            'DB_GET_CONTENT_BY_XTREAM_IDS',
            xtreamIds,
            playlistId,
            contentType
        ),
    dbSetContentMetadataIfMissing: (
        contentId: number,
        patch?: ContentMetadataPatch
    ) =>
        ipcRenderer.invoke(
            'DB_SET_CONTENT_METADATA_IF_MISSING',
            contentId,
            patch
        ),
    dbDeleteAllPlaylists: (operationId?: string) =>
        ipcRenderer.invoke('DB_DELETE_ALL_PLAYLISTS', operationId),
    dbCancelOperation: (operationId: string) =>
        ipcRenderer.invoke('DB_CANCEL_OPERATION', operationId),
    dbGetAppState: (key: string) => ipcRenderer.invoke('DB_GET_APP_STATE', key),
    dbCheckXtreamCatalogConnection: (condition: XtreamCatalogStateCondition) =>
        ipcRenderer.invoke('DB_CHECK_XTREAM_CATALOG_CONNECTION', condition),
    dbSetAppState: (
        key: string,
        value: string,
        condition?: XtreamCatalogStateCondition
    ) =>
        ipcRenderer.invoke(
            'DB_SET_APP_STATE',
            key,
            value,
            ...(condition === undefined ? [] : [condition])
        ),
    // TMDB metadata cache
    dbGetTmdbMetadata: (
        mediaType: TmdbCacheMediaType,
        lookupKey: string,
        language: string
    ) =>
        ipcRenderer.invoke(
            'DB_GET_TMDB_METADATA',
            mediaType,
            lookupKey,
            language
        ),
    dbSetTmdbMetadata: (entry: TmdbCacheEntry) =>
        ipcRenderer.invoke('DB_SET_TMDB_METADATA', entry),
    dbGetTmdbCacheStats: () => ipcRenderer.invoke('DB_GET_TMDB_CACHE_STATS'),
    dbClearTmdbMetadata: () => ipcRenderer.invoke('DB_CLEAR_TMDB_METADATA'),
    // C145 d1: the Xtream sheets kept across restarts
    dbGetXtreamDetailAnswers: (playlistId: string) =>
        ipcRenderer.invoke('DB_GET_XTREAM_DETAIL_ANSWERS', playlistId),
    dbKeepXtreamDetailAnswer: (entry: XtreamDetailAnswerWrite) =>
        ipcRenderer.invoke('DB_KEEP_XTREAM_DETAIL_ANSWER', entry),
    // The titles heard in French, whose label says « FR »
    dbGetHeardFrenchTitles: () =>
        ipcRenderer.invoke('DB_GET_HEARD_FRENCH_TITLES'),
    // The sound tracks of the film or episode that plays
    dbNoteSoundTracks: (heard: SoundTracksOfTitle) =>
        ipcRenderer.invoke('DB_NOTE_SOUND_TRACKS', heard),
    // The sound tracks of the titles kept, read from their files while
    // nothing plays
    readSoundTracks: () => ipcRenderer.invoke('SOUND_TRACKS_READ'),
    stopReadingSoundTracks: () => ipcRenderer.invoke('SOUND_TRACKS_STOP'),
    // C144 a: the cards' names in French (the renderer's background pass)
    dbGetTmdbCardTitles: (language: string) =>
        ipcRenderer.invoke('DB_GET_TMDB_CARD_TITLES', language),
    dbGetTmdbCardTitleCandidates: (language: string, limit: number) =>
        ipcRenderer.invoke(
            'DB_GET_TMDB_CARD_TITLE_CANDIDATES',
            language,
            limit
        ),
    dbSetTmdbCardTitles: (language: string, verdicts: TmdbCardTitleVerdict[]) =>
        ipcRenderer.invoke('DB_SET_TMDB_CARD_TITLES', language, verdicts),
    // C161 c: the posters of the cards left on their letters
    dbGetTmdbCardPosters: (
        language: string,
        titles: TmdbCardTitleCandidate[]
    ) => ipcRenderer.invoke('DB_GET_TMDB_CARD_POSTERS', language, titles),
    // C204 d: the shown copies TMDB left without a name (a choice saved)
    dbGetTmdbCardTitlesUnnamed: (
        language: string,
        type: TmdbCardTitleCandidate['type']
    ) => ipcRenderer.invoke('DB_GET_TMDB_CARD_TITLES_UNNAMED', language, type),
    // C419 A: the unnamed copies of one TMDB match (a sheet's French name)
    dbGetTmdbCardTitlesOfMatch: (
        language: string,
        type: TmdbCardTitleCandidate['type'],
        tmdbId: number
    ) =>
        ipcRenderer.invoke(
            'DB_GET_TMDB_CARD_TITLES_OF_MATCH',
            language,
            type,
            tmdbId
        ),
    // C204 d: the provider's TMDB posters of a choice « Automatique »
    dbGetTmdbCardProviderPosters: (
        type: TmdbCardTitleCandidate['type'],
        titles: string[]
    ) => ipcRenderer.invoke('DB_GET_TMDB_CARD_PROVIDER_POSTERS', type, titles),
    // C204 c: a tied film's provider sheet (its `info` only), for the pass
    dbGetTmdbCardProviderSheet: (title: string) =>
        ipcRenderer.invoke('DB_GET_TMDB_CARD_PROVIDER_SHEET', title),
    // A value, not a method: read here, no IPC before the first card (R3).
    tmdbCardTitlesStartMs: tmdbCardTitlesStartDelayMs(),
    dbMatchTitles: (titles: string[]) =>
        ipcRenderer.invoke('DB_MATCH_TITLES', titles),
    // VOD multi-source
    dbFindTitleSources: (request: {
        title: string;
        kind?: 'movie' | 'series';
        year?: number | null;
        excludePlaylistId?: string | null;
        keepContentId?: number | null;
        currentContentId?: number | null;
    }) => ipcRenderer.invoke('DB_FIND_TITLE_SOURCES', request),
    // Idea 159: what one account has goes on on another one
    dbPreviewAccountTakeover: (from: string, to: string) =>
        ipcRenderer.invoke('DB_PREVIEW_ACCOUNT_TAKEOVER', from, to),
    dbApplyAccountTakeover: (
        from: string,
        to: string,
        choices: readonly AccountTakeoverChoice[]
    ) => ipcRenderer.invoke('DB_APPLY_ACCOUNT_TAKEOVER', from, to, choices),
    dbGetVodSourcePin: (matchKeys: string[]) =>
        ipcRenderer.invoke('DB_GET_VOD_SOURCE_PIN', matchKeys),
    dbListVodSourcePins: (playlistId: string) =>
        ipcRenderer.invoke('DB_LIST_VOD_SOURCE_PINS', playlistId),
    dbSetVodSourcePin: (
        pin: VodSourcePin,
        retireKeys?: string[],
        aliasKeys?: string[]
    ) =>
        ipcRenderer.invoke(
            'DB_SET_VOD_SOURCE_PIN',
            pin,
            retireKeys ?? [],
            aliasKeys ?? []
        ),
    dbReplaceVodSourcePins: (playlistId: string, pins: VodSourcePin[]) =>
        ipcRenderer.invoke('DB_REPLACE_VOD_SOURCE_PINS', playlistId, pins),
    dbClearVodSourcePin: (matchKeys: string[]) =>
        ipcRenderer.invoke('DB_CLEAR_VOD_SOURCE_PIN', matchKeys),
    // Playback Positions
    dbSavePlaybackPosition: (
        playlistId: string,
        data: ElectronBridgePlaybackPositionInput
    ) => ipcRenderer.invoke('DB_SAVE_PLAYBACK_POSITION', playlistId, data),
    dbGetPlaybackPosition: (
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ) =>
        ipcRenderer.invoke(
            'DB_GET_PLAYBACK_POSITION',
            playlistId,
            contentXtreamId,
            contentType
        ),
    dbGetSeriesPlaybackPositions: (
        playlistId: string,
        seriesXtreamId: number
    ) =>
        ipcRenderer.invoke(
            'DB_GET_SERIES_PLAYBACK_POSITIONS',
            playlistId,
            seriesXtreamId
        ),
    dbGetAllPlaybackPositions: (playlistId: string) =>
        ipcRenderer.invoke('DB_GET_ALL_PLAYBACK_POSITIONS', playlistId),
    dbReplaceAllPlaybackPositions: (
        playlistId: string,
        items: ElectronBridgePlaybackPositionInput[]
    ) =>
        ipcRenderer.invoke(
            'DB_REPLACE_ALL_PLAYBACK_POSITIONS',
            playlistId,
            items
        ),
    dbClearPlaybackPosition: (
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ) =>
        ipcRenderer.invoke(
            'DB_CLEAR_PLAYBACK_POSITION',
            playlistId,
            contentXtreamId,
            contentType
        ),
    dbSavePlaybackPositionsBatch: (
        playlistId: string,
        items: ElectronBridgePlaybackPositionInput[]
    ) =>
        ipcRenderer.invoke(
            'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
            playlistId,
            items
        ),
    dbClearPlaybackPositionsBatch: (
        playlistId: string,
        items: { contentXtreamId: number; contentType: 'vod' | 'episode' }[]
    ) =>
        ipcRenderer.invoke(
            'DB_CLEAR_PLAYBACK_POSITIONS_BATCH',
            playlistId,
            items
        ),
    // Downloads
    downloadsStart: (data: ElectronBridgeDownloadStartPayload) =>
        ipcRenderer.invoke('DOWNLOADS_START', data),
    downloadsCancel: (downloadId: number) =>
        ipcRenderer.invoke('DOWNLOADS_CANCEL', downloadId),
    downloadsPause: (downloadId: number) =>
        ipcRenderer.invoke('DOWNLOADS_PAUSE', downloadId),
    downloadsResume: (downloadId: number, downloadFolder: string) =>
        ipcRenderer.invoke('DOWNLOADS_RESUME', downloadId, downloadFolder),
    downloadsRetry: (downloadId: number, downloadFolder: string) =>
        ipcRenderer.invoke('DOWNLOADS_RETRY', downloadId, downloadFolder),
    // 4-22, monter ou descendre un téléchargement (C553 A)
    downloadsMove: (
        downloadId: number,
        placement: ElectronDownloadMovePlacement,
        downloadFolder: string
    ) =>
        ipcRenderer.invoke(
            'DOWNLOADS_MOVE',
            downloadId,
            placement,
            downloadFolder
        ),
    downloadsRedownloadMissing: (downloadId: number) =>
        ipcRenderer.invoke('DOWNLOADS_REDOWNLOAD_MISSING', downloadId),
    downloadsRemove: (downloadId: number) =>
        ipcRenderer.invoke('DOWNLOADS_REMOVE', downloadId),
    downloadsGetList: (playlistId?: string) =>
        ipcRenderer.invoke('DOWNLOADS_GET_LIST', playlistId),
    downloadsSpeedTest: (playlistId?: string, orCatalogue?: boolean) =>
        ipcRenderer.invoke('DOWNLOADS_SPEED_TEST', playlistId, orCatalogue),
    downloadsCancelSpeedTest: () =>
        ipcRenderer.invoke('DOWNLOADS_SPEED_TEST_CANCEL'),
    downloadsDeleteFiles: (downloadIds: number[]) =>
        ipcRenderer.invoke('DOWNLOADS_DELETE_FILES', downloadIds),
    downloadsRelocateFiles: (downloadIds: number[]) =>
        ipcRenderer.invoke('DOWNLOADS_RELOCATE_FILES', downloadIds),
    downloadsStopRelocation: () =>
        ipcRenderer.invoke('DOWNLOADS_STOP_RELOCATION'),
    downloadsFindFile: (downloadId: number) =>
        ipcRenderer.invoke('DOWNLOADS_FIND_FILE', downloadId),
    onDownloadsRelocateProgress: (
        callback: (progress: ElectronDownloadRelocationProgress) => void
    ) => {
        const handler = (
            _event: unknown,
            progress: ElectronDownloadRelocationProgress
        ) => callback(progress);
        ipcRenderer.on('DOWNLOADS_RELOCATE_PROGRESS', handler);
        return () => ipcRenderer.off('DOWNLOADS_RELOCATE_PROGRESS', handler);
    },
    downloadsRemoveFile: (downloadId: number, mode: 'trash' | 'permanent') =>
        ipcRenderer.invoke('DOWNLOADS_REMOVE_FILE', downloadId, mode),
    downloadsRedownloadFile: (downloadId: number) =>
        ipcRenderer.invoke('DOWNLOADS_REDOWNLOAD_FILE', downloadId),
    downloadsGet: (downloadId: number) =>
        ipcRenderer.invoke('DOWNLOADS_GET', downloadId),
    downloadsUpdateMetadata: (
        downloadId: number,
        metadataSnapshot: DownloadMetadataSnapshot
    ) =>
        ipcRenderer.invoke(
            'DOWNLOADS_UPDATE_METADATA',
            downloadId,
            metadataSnapshot
        ),
    downloadsGetDefaultFolder: () =>
        ipcRenderer.invoke('DOWNLOADS_GET_DEFAULT_FOLDER'),
    downloadsFolderExists: (folder: string) =>
        ipcRenderer.invoke('DOWNLOADS_FOLDER_EXISTS', folder),
    downloadsDiskSpace: () => ipcRenderer.invoke('DOWNLOADS_DISK_SPACE'),
    downloadsSelectFolder: (defaultPath?: string) =>
        ipcRenderer.invoke('DOWNLOADS_SELECT_FOLDER', defaultPath),
    downloadsRevealFile: (filePath: string) =>
        ipcRenderer.invoke('DOWNLOADS_REVEAL_FILE', filePath),
    downloadsPlayFile: (filePath: string) =>
        ipcRenderer.invoke('DOWNLOADS_PLAY_FILE', filePath),
    downloadsOpenFileHere: (filePath: string) =>
        ipcRenderer.invoke('DOWNLOADS_OPEN_FILE_HERE', filePath),
    downloadsVideoSize: (filePath: string) =>
        ipcRenderer.invoke('DOWNLOADS_VIDEO_SIZE', filePath),
    downloadsClearCompleted: (playlistId?: string) =>
        ipcRenderer.invoke('DOWNLOADS_CLEAR_COMPLETED', playlistId),
    onDownloadsUpdate: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on('DOWNLOADS_UPDATE_EVENT', handler);
        return () => ipcRenderer.off('DOWNLOADS_UPDATE_EVENT', handler);
    },
    // « Mes fichiers »: the films and series of his disks (pc-library.ts).
    pcLibraryGet: () => ipcRenderer.invoke('PC_LIBRARY_GET'),
    pcLibraryRescan: () => ipcRenderer.invoke('PC_LIBRARY_RESCAN'),
    pcLibraryAddFolder: () => ipcRenderer.invoke('PC_LIBRARY_ADD_FOLDER'),
    pcLibraryRemoveFolder: (path: string) =>
        ipcRenderer.invoke('PC_LIBRARY_REMOVE_FOLDER', path),
    pcLibraryOpen: (id: string) => ipcRenderer.invoke('PC_LIBRARY_OPEN', id),
    pcLibraryOpenOutside: (id: string) =>
        ipcRenderer.invoke('PC_LIBRARY_OPEN_OUTSIDE', id),
    pcLibraryReveal: (id: string) =>
        ipcRenderer.invoke('PC_LIBRARY_REVEAL', id),
    pcLibrarySavePlace: (
        id: string,
        place: { durationSeconds: number; positionSeconds: number }
    ) => ipcRenderer.invoke('PC_LIBRARY_SAVE_PLACE', id, place),
    onPcLibraryChanged: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on('PC_LIBRARY_CHANGED', handler);
        return () => ipcRenderer.off('PC_LIBRARY_CHANGED', handler);
    },
    // No recordings bridge: they left Aurora (C125). Without `recordingsGetList`
    // and `recordingsSchedule`, the renderer's capabilities hide their tab and
    // the guide's « Programmer » (runtime-capabilities.service.ts).
};

contextBridge.exposeInMainWorld('electron', wrapElectronApi(electronApi));
