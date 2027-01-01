import type {
    HostedServerCommand,
    HostedServerStatus,
} from './hosted-server.interface';
// Settings only: Aurora has no updater, so its menu checks for none (Hugo
// #434, 16 Nov 2026 at 23:35: « Et sup les maj auto aussi »).
export type ElectronBridgeAppMenuAction = 'settings';
import type { SourceProbeContext, SourceHealthResult } from './source-health';
import type { PortalRequestFailureEnvelope } from './portal-request-failure.util';
import type { XtreamConnectionFailure } from './xtream-connection-test';
import type {
    XtreamCatalogStateCondition,
    XtreamCatalogStateResult,
} from './xtream-content-selection';
import type { FirebaseBackupPasswordBridge } from './firebase-backup-password.interface';
import type { FirebaseBackupFileBridge } from './firebase-backup-file.interface';
import type { PcLibraryBridge, PcLibraryVideoSize } from './pc-library';
import type {
    KeptXtreamDetailAnswer,
    XtreamDetailAnswerWrite,
} from './xtream-detail-answers.interface';
import type {
    CatchupDownloadMetadata,
    DownloadRecoveryResult,
    DownloadContentType,
} from './catchup-download.interface';
import { ContentMetadataPatch } from './content-metadata.interface';
import { DownloadMetadataSnapshot } from './download-metadata.interface';
import type {
    ElectronDownloadFoundFile,
    ElectronDownloadRelocationProgress,
    ElectronDownloadRelocationResult,
} from './download-relocation.interface';
import type { ElectronDownloadDiskSpace } from './download-space-wait';
import { EpgChannelMetadata } from './epg-channel-metadata.model';
import { EpgProgram } from './epg-program.model';
import { M3uFavoriteChannel } from './m3u-favorite-channel.interface';
import type { OtherPlayerPlace, OtherPlayerReads } from './phone-other-player';
import type { PlaybackCut } from './playback-cut';
import { PlaybackPositionData } from './playback-position.interface';
import type {
    ProgrammeSearchHit,
    ProgrammeSearchRequest,
} from './programme-search.interface';
import { AutoUpdatePlaylistsResult } from './playlist-auto-update.interface';
import {
    XtreamBackupFavoriteItem,
    XtreamBackupHiddenCategory,
    XtreamBackupRecentlyViewedItem,
} from './playlist-backup.interface';
import {
    PlaylistRefreshCancelledResult,
    PlaylistRefreshEvent,
    PlaylistRefreshPayload,
} from './playlist-refresh.interface';
import { Playlist } from './playlist.interface';
import { PortalDebugEvent } from './portal-debug.interface';
import { CatalogTitleMatch } from './catalog-title-match.interface';
import {
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
    AudioRelaySubtitlesUpdate,
    StreamProbeHeaders,
    StreamProbeOptions,
    VodSourceCandidateRow,
    VodSourcePin,
} from './vod-source.interface';
import { Settings } from './settings.interface';
import type { SoundTracksOfTitle } from './sound-tracks.util';
import {
    CastControl,
    CastDeviceInfo,
    CastPlaybackStatus,
    CastStartPayload,
    CastStartResult,
} from './cast.interface';
import type {
    TmdbCardPosterAnswer,
    TmdbCardTitleCandidate,
    TmdbCardTitleVerdict,
} from './card-title-translation.util';
import {
    TmdbCacheEntry,
    TmdbCacheMediaType,
    TmdbCacheStats,
} from './tmdb.interface';
import type {
    AccountTakeoverChoice,
    AccountTakeoverPreview,
} from './account-takeover.interface';
import { XtreamCategory } from './xtream-category.interface';

export const ELECTRON_BRIDGE_CONTENT_TYPES = {
    Episode: 'episode',
    Live: 'live',
    Movie: 'movie',
    Series: 'series',
    Vod: 'vod',
} as const;

export type ElectronBridgePortalContentType =
    | typeof ELECTRON_BRIDGE_CONTENT_TYPES.Live
    | typeof ELECTRON_BRIDGE_CONTENT_TYPES.Movie
    | typeof ELECTRON_BRIDGE_CONTENT_TYPES.Series;

export type ElectronBridgePlaybackContentType =
    | typeof ELECTRON_BRIDGE_CONTENT_TYPES.Vod
    | typeof ELECTRON_BRIDGE_CONTENT_TYPES.Episode;

export const ELECTRON_BRIDGE_PLAYLIST_TYPES = {
    M3uFile: 'm3u-file',
    M3uText: 'm3u-text',
    M3uUrl: 'm3u-url',
    Stalker: 'stalker',
    Xtream: 'xtream',
} as const;

export type ElectronBridgePlaylistType =
    (typeof ELECTRON_BRIDGE_PLAYLIST_TYPES)[keyof typeof ELECTRON_BRIDGE_PLAYLIST_TYPES];

export const ELECTRON_BRIDGE_EPG_PROGRESS_STATUSES = {
    Cancelled: 'cancelled',
    Complete: 'complete',
    Error: 'error',
    Loading: 'loading',
    Queued: 'queued',
} as const;

export type ElectronBridgeEpgProgressStatus =
    (typeof ELECTRON_BRIDGE_EPG_PROGRESS_STATUSES)[keyof typeof ELECTRON_BRIDGE_EPG_PROGRESS_STATUSES];

export const ELECTRON_BRIDGE_SECURITY_ERROR_CODES = {
    EpgPrivateNetworkBlocked: 'epg-private-network-blocked',
    InvalidTlsCertificate: 'invalid-tls-certificate',
} as const;

export type ElectronBridgeSecurityErrorCode =
    (typeof ELECTRON_BRIDGE_SECURITY_ERROR_CODES)[keyof typeof ELECTRON_BRIDGE_SECURITY_ERROR_CODES];

export const ELECTRON_BRIDGE_DB_OPERATION_STATUSES = {
    Cancelled: 'cancelled',
    Completed: 'completed',
    Error: 'error',
    Progress: 'progress',
    Started: 'started',
} as const;

export type ElectronBridgeDbOperationStatus =
    (typeof ELECTRON_BRIDGE_DB_OPERATION_STATUSES)[keyof typeof ELECTRON_BRIDGE_DB_OPERATION_STATUSES];

export const ELECTRON_BRIDGE_DOWNLOAD_STATUSES = {
    Canceled: 'canceled',
    Completed: 'completed',
    Downloading: 'downloading',
    Failed: 'failed',
    Paused: 'paused',
    Queued: 'queued',
} as const;

export type ElectronBridgeDownloadStatus =
    (typeof ELECTRON_BRIDGE_DOWNLOAD_STATUSES)[keyof typeof ELECTRON_BRIDGE_DOWNLOAD_STATUSES];

export const ELECTRON_BRIDGE_DOWNLOAD_START_REASONS = {
    AlreadyDownloaded: 'already-downloaded',
    AlreadyInProgress: 'already-in-progress',
} as const;

export type ElectronBridgeDownloadStartReason =
    (typeof ELECTRON_BRIDGE_DOWNLOAD_START_REASONS)[keyof typeof ELECTRON_BRIDGE_DOWNLOAD_START_REASONS];

export const ELECTRON_BRIDGE_EPISODE_IDENTITY_SCOPES = {
    StalkerEmbeddedVod: 'stalker-embedded-vod',
    StalkerLazyVod: 'stalker-lazy-vod',
    StalkerRegularSeries: 'stalker-regular-series',
} as const;

export type ElectronBridgeEpisodeIdentityScope =
    (typeof ELECTRON_BRIDGE_EPISODE_IDENTITY_SCOPES)[keyof typeof ELECTRON_BRIDGE_EPISODE_IDENTITY_SCOPES];

export type ElectronDownloadFileAvailability =
    'available' | 'missing' | 'not-applicable';

export const ELECTRON_BRIDGE_GLOBAL_RECENTLY_ADDED_KINDS = {
    All: 'all',
    Series: 'series',
    Vod: 'vod',
} as const;

export type ElectronBridgeGlobalRecentlyAddedKind =
    (typeof ELECTRON_BRIDGE_GLOBAL_RECENTLY_ADDED_KINDS)[keyof typeof ELECTRON_BRIDGE_GLOBAL_RECENTLY_ADDED_KINDS];

export interface ElectronBridgeResult {
    success: boolean;
}

export interface ElectronBridgeErrorResult extends ElectronBridgeResult {
    error?: string;
}

export interface ElectronBridgeCountResult extends ElectronBridgeResult {
    count: number;
}

/**
 * Why a daily catalog update wrote nothing (R5, C207 b): an empty list, an
 * answer that is not a list, a catalog that was never fully imported, or a
 * list that lost too much at once.
 */
export type XtreamCatalogSyncSkip =
    'empty' | 'invalid' | 'not-imported' | 'shrunk';

/** What one catalog update by difference did (R5, C207 b). */
export interface XtreamCatalogSyncResult extends ElectronBridgeResult {
    /** False when a guard kept the catalog as it was: see `skipped`. */
    applied: boolean;
    skipped?: XtreamCatalogSyncSkip;
    added: number;
    updated: number;
    removed: number;
    categoriesAdded: number;
    categoriesRenamed: number;
    categoriesRemoved: number;
    /**
     * 3R-NOUVEAUTES-ECRAN: the films' or series' titles `added` wrote, each
     * once, the provider's newest first — the « Nouveautés » page shows them.
     * Absent for channels, a first import, or an older main process.
     */
    addedIds?: number[];
    /**
     * History rows of removed titles, kept in the native journal before their
     * rows went (R5-historique): the renderer then parks what stays missing.
     */
    historyKept?: number;
}

/**
 * One Xtream account to update (R5, C207 b; « Actualiser », C216 a): the main
 * process asks the provider's lists and hands their bytes to the database
 * worker; nothing of them comes back to the renderer.
 */
export interface XtreamCatalogUpdateRequest {
    playlistId: string;
    /** The account's catalogs to update, in this order. */
    types: ElectronBridgePortalContentType[];
    /** The address asked first, then each of `fallbackUrls` (C96-2 B). */
    url: string;
    fallbackUrls?: string[];
    username: string;
    password: string;
    userAgent?: string;
    /**
     * The catalogs whose short list Hugo applies anyway (C221 c, Hugo, 30 Nov
     * 2026: « Fais-le c. »), from his click in the refusal of « Rafraîchir »;
     * the day's update never sets it. An empty list is still refused.
     */
    acceptShrunk?: ElectronBridgePortalContentType[];
}

/** One catalog of the account: updated, kept by a guard, or not downloaded. */
export type XtreamCatalogUpdateTypeOutcome =
    | ({
          type: ElectronBridgePortalContentType;
          downloaded: true;
      } & XtreamCatalogSyncResult)
    | { type: ElectronBridgePortalContentType; downloaded: false };

export interface XtreamCatalogUpdateOutcome {
    types: XtreamCatalogUpdateTypeOutcome[];
    /** The backup address that served, when it was not `url`. */
    servedBy?: string;
}

export interface ElectronBridgeDialogFilter {
    name: string;
    extensions: string[];
}

/** Idea 3: where the picture is in its window, in shares of its size. */
export interface ElectronBridgePicturePlace {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

/** Idea 3: a photo of it, four bytes a pixel, the colours first. */
export interface ElectronBridgePictureStill {
    data: Uint8Array;
    width: number;
    height: number;
}

export interface ElectronBridgeWindowState {
    isMaximized: boolean;
    isFullScreen: boolean;
}

/** Windows' notification of the end of his downloads (idea 150). */
export interface DownloadNotice {
    readonly title: string;
    readonly body: string;
    /** Its buttons, two at most. */
    readonly actions: readonly {
        readonly label: string;
        /** Pressed, it brings Aurora's window back in front. */
        readonly front: boolean;
    }[];
}

/** Windows' notification of titles he was waiting for (4-15-B). */
export interface WaitedArrivalNotice {
    /** « Arrivé : Dune », or how many arrived. */
    readonly title: string;
    /** What he was waiting for, and that a click shows it. */
    readonly body: string;
}

/**
 * The window event behind a Back request: `app-command` (`browser-backward`:
 * mouse Back buttons and the keyboard Browser Back key).
 */
export type ElectronBridgeBackGestureSource = 'app-command';

/**
 * Portal credentials for an auth-gated stream, passed alongside the scoped
 * header override. The main process attaches them only to requests going to
 * the exact origin of the override's `scopeUrl`, keeps them in memory only,
 * and drops them when the scoped override is cleared or replaced.
 */
export interface ElectronBridgeStreamCredentials {
    authorization?: string | null;
    cookie?: string | null;
}

/**
 * A playlist file the operating system asked the app to open — a command line
 * argument or a file association double-click. The main process resolves the
 * path to an absolute one before handing it over.
 */
export interface ElectronBridgePlaylistOpenRequest {
    fileName: string;
    filePath: string;
    /** Pass back to `acknowledgePlaylistOpenRequest` once received. */
    requestId: string;
}

export interface ElectronBridgeStalkerRequestPayload {
    probe?: SourceProbeContext;
    url: string;
    macAddress: string;
    params: Record<string, string>;
    token?: string;
    serialNumber?: string;
    requestId?: string;
    /**
     * Endpoint-discovery probes only: exempt this request from the main
     * process' per-host connectivity guard. Discovery walks several candidate
     * paths on one host and expects most of them to fail, so its failures must
     * neither count towards the guard nor be fast-failed by it.
     */
    skipConnectionGuard?: boolean;
}

export interface ElectronBridgeXtreamRequestPayload {
    userAgent?: string;
    probe?: SourceProbeContext;
    connectionTest?: boolean;
    url: string;
    params: Record<string, string>;
    requestId?: string;
    sessionId?: string;
    suppressErrorLog?: boolean;
    /**
     * C96-2 B: the account's other addresses, tried in order when `url` does
     * not serve. Never used by a connection test nor a probe.
     */
    fallbackUrls?: string[];
}

export interface ElectronBridgeXtreamResponse {
    connectionFailure?: XtreamConnectionFailure;
    payload: unknown;
    action: string;
    /** C96-2 B: the address that served, present when backups were sent. */
    servedBy?: string;
}

/**
 * What `xtreamRequest` resolves with: the provider answer, or — for a
 * cancelled request and an HTTP 401/403 — a `portalRequestFailure` envelope
 * carrying neither `payload` nor `action`. Resolved instead of rejected so
 * Electron does not log the handler as failed; `ElectronService` narrows it
 * with `isPortalRequestFailureEnvelope` and rethrows
 * (`portal-request-failure.util.ts`).
 */
export type ElectronBridgeXtreamResult =
    ElectronBridgeXtreamResponse | PortalRequestFailureEnvelope;

export interface ElectronBridgeXtreamCancelResult extends ElectronBridgeResult {
    cancelled: number;
}

export interface ElectronBridgeXtreamProbeResult {
    /**
     * HTTP status, or 0 when no response was obtained.
     *
     * 0 covers a timeout and a URL rejected by the redirect-safety policy as
     * well as a dead host, so it means "could not check" — never "offline".
     */
    status: number;
    url: string;
    /** Round-trip time; present whenever the request completed either way. */
    latencyMs?: number;
    error?: string;
    /** A 2xx ranged GET whose body ended before a byte (C72 A, « muet »). */
    emptyBody?: boolean;
    /**
     * Only with status 0: the server let no connection in — refused, or no
     * route or name led to it (3R-PC-REPRENDRE-CONTENEUR-F5). A timeout is
     * never this.
     */
    unreachable?: true;
}

export interface ElectronBridgeEpgFetchResult extends ElectronBridgeResult {
    message?: string;
    skipped?: string[];
}

export interface ElectronBridgeTrustOptions {
    trustedPrivateNetworkEpgUrls?: string[];
    trustedInsecureTlsHosts?: string[];
}

export interface ElectronBridgePlaylistFetchOptions extends ElectronBridgeTrustOptions {
    userAgent?: string;
}

/**
 * The welcome's check of a list address (3B-BIENVENUE-MAQUETTE): its first
 * bytes only. Any HTTP status is an answer (`reachable: true`); a network or
 * TLS failure is `reachable: false`.
 */
export type ElectronBridgePlaylistProbeResult =
    | { reachable: true; ms: number; status: number; isM3u: boolean }
    | { reachable: false };

export interface ElectronBridgeEpgFreshnessResult {
    staleUrls: string[];
    freshUrls: string[];
}

export interface ElectronBridgeEpgMapping {
    id: number;
    channelKey: string;
    epgChannelId: string;
    playlistId: string | null;
}

/** A programme-search hit: the programme plus the XMLTV channel's display name. */
export interface ElectronBridgeEpgSearchProgram extends EpgProgram {
    channelName: string | null;
}

export interface ElectronBridgeEpgSearchResult {
    id: string;
    displayName: string;
    iconUrl: string | null;
}

export interface ElectronBridgeEpgLookupOptions {
    sourceUrls?: string[];
    /** For getChannelPrograms: distinguish an unavailable database from an empty schedule. */
    rejectOnError?: boolean;
}

/**
 * Options for the batched "currently airing" lookup. `nowMs` is the instant
 * the lookup is evaluated at: the renderer passes its wall clock shifted into
 * the provider's EPG clock (`epgProviderClockMs`, see
 * `epg-display-offset.util.ts`) so the row the backend picks is the one the
 * renderer will also present as "now". Absent, the main process uses its own
 * clock.
 */
export interface ElectronBridgeCurrentProgramsOptions extends ElectronBridgeEpgLookupOptions {
    nowMs?: number;
}

export interface ElectronBridgeEpgGuideWindow extends ElectronBridgeEpgLookupOptions {
    /**
     * Playlist channel lookup keys (tvg-id, else name), ≤100 keys for
     * programmes, ≤2000 for coverage; larger batches are truncated and the
     * cut keys are absent from the answer.
     */
    channelIds: string[];
    /** Provider-clock window bounds in epoch ms. */
    fromMs: number;
    toMs: number;
}

export interface ElectronBridgeEpgProgressStats {
    totalChannels: number;
    totalPrograms: number;
}

export interface ElectronBridgeEpgProgress {
    url: string;
    generation?: number;
    status: ElectronBridgeEpgProgressStatus;
    stats?: ElectronBridgeEpgProgressStats;
    error?: string;
    errorCode?: ElectronBridgeSecurityErrorCode;
    errorHost?: string;
    queuePosition?: number;
}

export interface ElectronBridgeEpgChannelSummary {
    id: string;
    displayName: string;
}

export interface ElectronBridgeEpgChannelListResult {
    channels: ElectronBridgeEpgChannelSummary[];
    /** Always empty for this endpoint; retained for wire-format compatibility. */
    programs: [];
}

export interface ElectronBridgeDbOperationEvent {
    operationId?: string;
    operation: string;
    playlistId?: string;
    status: ElectronBridgeDbOperationStatus;
    phase?: string;
    current?: number;
    total?: number;
    increment?: number;
    error?: string;
}

/**
 * A row of the `playlists` table as SQLite keeps it: its columns, and the
 * whole document still in text in `payload` (`parseAppPlaylist` decodes it).
 */
export interface StoredPlaylistRow {
    readonly id: string;
    readonly payload: string | null;
}

export interface ElectronBridgePlaylistInput {
    id?: string;
    _id?: string;
    name?: string;
    title?: string;
    serverUrl?: string;
    username?: string;
    password?: string;
    macAddress?: string;
    url?: string;
    type?: ElectronBridgePlaylistType | string;
    lastUpdated?: string;
}

export interface ElectronBridgePlaylistRow {
    id: string;
    name: string;
    serverUrl: string;
    username: string;
    password: string;
    type: string;
    macAddress?: string;
    url?: string;
    lastUpdated?: string;
}

export type ElectronBridgePlaylistUpsertInput =
    Playlist | ElectronBridgePlaylistInput;

export interface ElectronBridgeCategoryRow {
    id: number;
    name: string;
    playlist_id: string;
    type: 'movies' | 'live' | 'series';
    xtream_id: number;
    hidden: boolean;
}

export interface ElectronBridgeXtreamContent {
    id: number;
    category_id: number;
    title: string;
    rating: string;
    added: string;
    poster_url: string;
    backdrop_url?: string | null;
    epg_channel_id?: string | null;
    tv_archive?: number | null;
    tv_archive_duration?: number | null;
    direct_source?: string | null;
    xtream_id: number;
    type: string;
    added_at?: string;
    viewed_at?: string;
    position?: number | null;
    /** Idea 115: found in spite of a typo, nothing holding the term as typed. */
    nearMatch?: boolean;
}

export type ElectronBridgeXtreamContentStream =
    | {
          category_id: string | number;
          rating?: string | number;
          rating_imdb?: string;
          last_modified?: string;
          added?: string;
          stream_icon?: string;
          poster?: string;
          cover?: string;
          name?: string;
          title?: string;
          epg_channel_id?: string;
          tv_archive?: string | number;
          tv_archive_duration?: string | number;
          direct_source?: string;
          series_id?: string | number;
          stream_id?: string | number;
      }
    | Record<string, unknown>;

export interface ElectronBridgeGlobalRecentItem extends ElectronBridgeXtreamContent {
    playlist_id: string;
    playlist_name: string;
    viewed_at: string;
}

export interface ElectronBridgeXtreamFavorite extends Omit<
    ElectronBridgeXtreamContent,
    'id' | 'category_id'
> {
    id: number | null;
    category_id: number | null;
    favorite_id?: number;
    catalog_status?: import('./xtream-favorite.interface').XtreamFavoriteCatalogStatus;
    catalog_missing_reason?: 'absent' | 'identity_conflict' | null;
    tmdb_id?: number | null;
    release_year?: number | null;
    original_title?: string | null;
}

export interface ElectronBridgeGlobalFavoriteItem extends ElectronBridgeXtreamFavorite {
    playlist_id: string;
    playlist_name: string;
    added_at: string;
}

export interface ElectronBridgeGlobalRecentlyAddedItem extends ElectronBridgeXtreamContent {
    playlist_id: string;
    playlist_name: string;
    added_at: string;
}

export interface ElectronBridgeFavoriteReorderUpdate {
    content_id?: number;
    favorite_id?: number;
    /** Favorites are playlist-scoped — scope the position write per playlist */
    playlist_id: string;
    position: number;
}

export interface ElectronBridgeRecentItemsBatchItem {
    contentId: number;
    playlistId: string;
}

export interface ElectronBridgePlaybackPositionInput extends Omit<
    PlaybackPositionData,
    'playlistId' | 'updatedAt'
> {
    playlistType?: ElectronBridgePlaylistType;
}

export interface ElectronBridgeDownloadHeaders {
    userAgent?: string;
    referer?: string;
    origin?: string;
}

/**
 * 4-14: a subtitle the provider sends apart from a film, written beside it
 * once the film is complete (the PC checks it again: http(s), 16 at most).
 */
export interface ElectronBridgeDownloadSubtitle {
    language: string | null;
    url: string;
}

export interface ElectronBridgeDownloadStartPayload {
    playlistId: string;
    xtreamId: number;
    contentType: DownloadContentType;
    catchup?: CatchupDownloadMetadata | null;
    title: string;
    url: string;
    /**
     * The phone alone (`FilmDownloads.java`): the other addresses a replay may
     * be at, each asked in its turn when the one before gives nothing.
     */
    otherUrls?: readonly string[];
    posterUrl?: string;
    metadataSnapshot?: DownloadMetadataSnapshot;
    subtitles?: readonly ElectronBridgeDownloadSubtitle[];
    downloadFolder: string;
    headers?: ElectronBridgeDownloadHeaders;
    seriesXtreamId?: number;
    seasonNumber?: number;
    episodeNumber?: number;
    episodeIdentityScope?: ElectronBridgeEpisodeIdentityScope;
    playlistName?: string;
    playlistType?: ElectronBridgePlaylistType;
    serverUrl?: string;
    portalUrl?: string;
    macAddress?: string;
}

export interface ElectronBridgeDownloadStartResult extends ElectronBridgeErrorResult {
    id?: number;
    reason?: ElectronBridgeDownloadStartReason;
}

export interface ElectronBridgeDownloadRedownloadResult extends ElectronBridgeErrorResult {
    recovered?: boolean;
}

/**
 * 4-22 (C553 A): where a waiting download goes — in front of every other (it
 * starts now), or just before or after another waiting one.
 */
export type ElectronDownloadMovePlacement =
    | { readonly position: 'first' }
    | { readonly position: 'before' | 'after'; readonly targetId: number };

export interface ElectronDownloadMoveResult extends ElectronBridgeErrorResult {
    /**
     * Put first, it waits for the running download, whose server cannot
     * resume where it stopped: cutting it would start it over.
     */
    startsAfterActive?: boolean;
}

/** One « Tester le débit » read: bytes in seconds, and the bytes of each half second. */
export type ElectronDownloadSpeedTestResult =
    | {
          ok: true;
          bytes: number;
          seconds: number;
          samples: number[];
          server: string;
          /** The stream read: the provider still counts it a while after. */
          url?: string;
      }
    | { ok: false; reason: 'nothing-to-test' | 'failed' };

/**
 * Why « Retirer du disque » (C66 3 B) kept a file: not a finished download,
 * still running, not a media file, a path another download or a recording
 * claims, already gone, not a plain file, a size unknown or changed since, in
 * use, a delete that hung, or another failure.
 */
export type ElectronDownloadFileKeptReason =
    | 'not-found'
    | 'not-finished'
    | 'busy'
    | 'not-media'
    | 'shared-path'
    | 'missing'
    | 'not-a-file'
    | 'size-unknown'
    | 'size-changed'
    | 'in-use'
    | 'timeout'
    | 'failed';

/** One chosen file: deleted (its bytes freed) or kept, with the reason. */
export type ElectronDownloadFileDeletion =
    | {
          readonly id: number;
          readonly deleted: true;
          readonly bytes: number;
          /** The file went but its row could not: it shows « fichier absent ». */
          readonly rowKept?: true;
      }
    | {
          readonly id: number;
          readonly deleted: false;
          readonly reason: ElectronDownloadFileKeptReason;
      };

export interface ElectronDownloadFileDeletionResult {
    readonly success: boolean;
    readonly results: readonly ElectronDownloadFileDeletion[];
    readonly freedBytes: number;
    readonly error?: string;
}

/**
 * S2-15 (C118 F5, Hugo: « Supprimer du disque » from the sheet, « au choix
 * corbeille ou définitif »): to the recycle bin, or erased for good.
 */
export type ElectronDownloadFileRemovalMode = 'trash' | 'permanent';

/**
 * Why the sheet kept the file: « Retirer du disque »'s reasons, or a recycle
 * bin Windows refused — then nothing was erased. Its own type: the Library
 * names every `ElectronDownloadFileKeptReason`, and never meets this one.
 */
export type ElectronDownloadFileSheetKeptReason =
    ElectronDownloadFileKeptReason | 'trash-refused';

/**
 * The sheet's « Supprimer du disque » or « Retélécharger » (S2-15):
 * - `removed`: the file left the disk (`rowKept`: its row could not go, it
 *   shows « fichier absent »);
 * - `requeued`: the old file is in the recycle bin, the film is queued again;
 * - `kept`: the file is where it was, for `reason`;
 * - `requeue-failed`: the old file is in the recycle bin but the queue said
 *   no — the row shows « fichier absent » and its own « Retélécharger »;
 * - `unavailable`: the call itself failed (no Electron, a thrown IPC).
 */
export type ElectronDownloadFileSheetResult =
    | {
          readonly outcome: 'removed';
          readonly mode: ElectronDownloadFileRemovalMode;
          readonly bytes: number;
          readonly rowKept?: true;
      }
    | { readonly outcome: 'requeued' }
    | {
          readonly outcome: 'kept';
          readonly reason: ElectronDownloadFileSheetKeptReason;
      }
    | { readonly outcome: 'requeue-failed'; readonly error?: string }
    | { readonly outcome: 'unavailable'; readonly error?: string };

export interface ElectronDownloadItem {
    id: number;
    playlistId: string;
    xtreamId: number;
    contentType: DownloadContentType;
    catchup?: CatchupDownloadMetadata | null;
    seriesXtreamId?: number;
    seasonNumber?: number;
    episodeNumber?: number;
    episodeIdentityScope?: ElectronBridgeEpisodeIdentityScope | null;
    title: string;
    url: string;
    fileName?: string;
    filePath?: string;
    posterUrl?: string;
    metadataSnapshot?: DownloadMetadataSnapshot;
    /** Its pictures kept on this PC (idea 138): the address, its `file:`. */
    keptImages?: Readonly<Record<string, string>>;
    status: ElectronBridgeDownloadStatus;
    fileAvailability: ElectronDownloadFileAvailability;
    bytesDownloaded?: number;
    totalBytes?: number;
    errorMessage?: string;
    /** 4-22: its place in the queue; null for a row older than the order. */
    queuePosition?: number | null;
    createdAt?: string;
    updatedAt?: string;
}

/** Hugo's Firebase backup (3R-FIREBASE), as Settings → Backup sees it. */
export type FirebaseBackupState =
    | 'off'
    | 'restoring'
    | 'ready'
    | 'sending'
    | 'needs-sign-in'
    | 'needs-backup-key';

/** Never a password, a token or a key: what the card may show. */
export interface FirebaseBackupStatus {
    /** Project, session and key all on this PC. */
    configured: boolean;
    state: FirebaseBackupState;
    /** The last send or read-back that worked, ms since 1970. */
    lastSuccessAt: number | null;
    /** The engine's last read-back that worked (never a send); absent before one. */
    lastReadBackAt?: number;
    lastError: string | null;
    apiKey: string | null;
    databaseUrl: string | null;
    email: string | null;
}

/** The sign-in; the password stays in the main process. */
export interface FirebaseBackupSignIn {
    apiKey: string;
    databaseUrl: string;
    email: string;
    password: string;
    /** `true`: « Créer le compte ». */
    create: boolean;
}

export interface FirebaseBackupAnswer {
    ok: boolean;
    error: string | null;
    status: FirebaseBackupStatus;
}

/** A player installed on this PC, beside Aurora's own. */
export interface OtherPlayer {
    readonly id: string;
    readonly name: string;
}

/** What « Lire dans un autre lecteur » hands over. */
export interface OtherPlayerRequest {
    readonly playerId: string;
    readonly url: string;
    readonly title?: string;
    /** Where the film was left, in seconds. */
    readonly startTime?: number;
    /**
     * What the page wants back with its place there (`phoneHandedFilm`), kept
     * as it is; none: nothing is awaited.
     */
    readonly film?: string | null;
}

export interface ElectronBridgeApi
    extends
        FirebaseBackupPasswordBridge,
        FirebaseBackupFileBridge,
        PcLibraryBridge {
    onAppMenuAction: (
        callback: (action: ElectronBridgeAppMenuAction) => void
    ) => () => void;
    firebaseBackupStatus?: () => Promise<FirebaseBackupStatus>;
    firebaseBackupConnect?: (
        input: FirebaseBackupSignIn
    ) => Promise<FirebaseBackupAnswer>;
    firebaseBackupDisconnect?: () => Promise<FirebaseBackupAnswer>;
    firebaseBackupSendNow?: () => Promise<FirebaseBackupAnswer>;
    /** 3R-FIREBASE-ANNULER-ENVOI-F5: stops the send under way. */
    firebaseBackupCancelSend?: () => Promise<FirebaseBackupAnswer>;
    onFirebaseBackupStatus?: (
        callback: (status: FirebaseBackupStatus) => void
    ) => () => void;
    /**
     * 3R-FIREBASE-TOUT-PETIT: the saved settings, mirrored for the backup. At
     * the window's start (C426 B), the shared ones it must take back.
     */
    firebaseBackupMirrorSettings?: (
        settings: Partial<Settings>,
        atStart?: boolean
    ) => Promise<Partial<Settings> | void>;
    /** The settings read back from the backup on a new PC. */
    onFirebaseBackupSettingsRestored?: (
        callback: (settings: Partial<Settings>) => void
    ) => () => void;
    /** The kinds the backup just wrote (another PC's change, a read-back). */
    onFirebaseBackupApplied?: (
        callback: (kinds: string[]) => void
    ) => () => void;
    /** The settings kept in the base (read back on a new PC); `{}` without any. */
    firebaseBackupReadSettings?: () => Promise<Partial<Settings>>;
    /** The window's lists (each its key's text), kept for the backup. */
    firebaseBackupKeepLists?: (
        lists: import('./aurora-list-keys').AuroraBackupLists
    ) => Promise<void>;
    /** The lists kept in the base (read back on a new PC); `{}` without any. */
    firebaseBackupReadLists?: () => Promise<
        import('./aurora-list-keys').AuroraBackupLists
    >;
    hostedServerControl?: (
        command: HostedServerCommand
    ) => Promise<HostedServerStatus>;
    hostedServerAccessCode?: () => Promise<string>;
    /**
     * 3R-TEL-ACTEUR-TMDB-F5: the PC page's TMDB key (null: none, or TMDB
     * off), kept in memory by the main process for its server's phone.
     */
    hostedServerTmdbKey?: (key: string | null) => Promise<void>;
    /**
     * C407 D: the PC page's own stops (its players', its probes'), kept in
     * memory by the main process for its server's phone; and what its
     * players read now (4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1, 2/2:
     * left out when they read nothing), and the places it knows lost a
     * moment ago (left out without any). `playing` holds the download that
     * runs too: `players`, said with one, is the players' alone — no download
     * takes their place (idea 146). `seen`: the accounts the page saw
     * somebody else on this evening, left out without any. Answers the
     * downloads the provider cut a moment ago, and when
     * (3R-PLACE-PERDUE-ARRETS-D-AVANT-F1).
     */
    hostedServerPcStops?: (
        stops: import('./aurora-playing').AuroraElsewhereStop[],
        playing?: string[],
        lost?: import('./aurora-playing').AuroraElsewhereStop[],
        players?: string[],
        seen?: readonly import('./aurora-others-seen').AuroraOthersSeen[]
    ) => Promise<import('./aurora-playing').AuroraElsewhereStop[]>;
    /**
     * Idea 174: the film or episode the PC's player plays (null: none), kept
     * in memory by the main process for its server's phone.
     */
    hostedServerPcFilm?: (
        film: import('./aurora-playing-film').AuroraPlayingFilm | null
    ) => Promise<void>;
    /**
     * Idea 174, the other way: this phone closes its player and gives its
     * film (null: it plays none any more). Null: the phone does not answer.
     */
    hostedServerTakePhoneFilm?: (device: string) => Promise<{
        film: import('./phone-app-film').PhoneAppFilm | null;
    } | null>;
    /** T3 (C245 b): accounts the phone added or changed on the PC's server. */
    onHostedMirrorIncoming?: (
        callback: (
            data: import('./hosted-server.interface').HostedMirrorIncoming
        ) => void
    ) => () => void;
    /** The ids written for one `onHostedMirrorIncoming` request. */
    hostedMirrorApplied?: (requestId: string, ids: string[]) => Promise<void>;
    /** T3 step 3: favourites, views or resume points came from the phone. */
    onHostedMirrorWatchedChanged?: (
        callback: (
            data: import('./hosted-server.interface').HostedMirrorWatchedChanged
        ) => void
    ) => () => void;
    /** The background listening changed which films and series show as French (C142 a). */
    onHeardFrenchChanged?: (callback: () => void) => () => void;
    /** A film or series import just ended: the cards' French names soon (C144 a). */
    onTmdbCardTitlesKick?: (callback: () => void) => () => void;
    onPortalDebugEvent?: (
        callback: (data: PortalDebugEvent) => void
    ) => () => void;
    onPlaylistRefreshEvent?: (
        callback: (data: PlaylistRefreshEvent) => void
    ) => () => void;
    // No app version either: Aurora shows none (Hugo, 17 Nov 2026 at 03:51:
    // « La version de l'app, je m'en fous, tu supprimes » ;
    // 3R-CODE-MORT-VERSION-APP-F1).
    platform: string;
    // No app updates: Aurora has no updater (Hugo, 16 Nov 2026 at 23:35:
    // « Et sup les maj auto aussi » ; 3R-CODE-MORT-MAJ-DEBRANCHEES-F1).
    /** Toggles OS-level window fullscreen (F11). Reports the requested state. */
    toggleFullScreenWindow: () => Promise<ElectronBridgeWindowState>;
    /** Opens the fixed native application menu for frameless desktop windows. */
    showApplicationMenu?: () => Promise<void>;
    /**
     * Colours Windows' own title bar like the app's theme (choice C50 A):
     * its light or dark mode, or `system` for the System theme. Kept by the
     * main process for the next start.
     */
    setNativeThemeMode?: (mode: 'light' | 'dark' | 'system') => Promise<void>;
    /**
     * 4b-1 b — « Ouvrir Aurora » of the mini out of the app: the calling
     * window restored if it was reduced, shown, and brought to the front.
     */
    focusAppWindow?: () => Promise<void>;
    /**
     * 4-24 c — whether a base marked damaged is being checked, and rebuilt
     * if it must, while every database call waits for it.
     */
    databaseCheckRunning?: () => Promise<boolean>;
    /**
     * Idea 148 — resolves once he plays no game, at once when he does not;
     * `true` when it had to wait.
     */
    whenGameOver?: () => Promise<boolean>;
    /**
     * 4b-1 b — the pin of the mini out of the app: its little window kept
     * over the other windows (`true`) or let go behind them. Resolves with
     * the state the little window is in (`false` when there is none).
     */
    setMiniFloatOnTop?: (onTop: boolean) => Promise<boolean>;
    /**
     * Idea 2 — the mouse comes over the mini out of the app (`true`) or
     * leaves it: its page does not see it where the window is dragged by.
     * Returns the unsubscribe.
     */
    onMiniFloatPointer?: (callback: (over: boolean) => void) => () => void;
    /**
     * Idea 3: a photo of the calling page at that place, for the black bars
     * of a film it shows but may not read; null when there is none.
     */
    photographPicture?: (
        place: ElectronBridgePicturePlace
    ) => Promise<ElectronBridgePictureStill | null>;
    /**
     * Platform Back gestures the window receives, forwarded from the main
     * process. Subscribe-only: the renderer runs the workspace Back (or
     * ignores the request) and sends nothing back. Returns the unsubscribe.
     */
    onWindowBackRequested: (
        callback: (source: ElectronBridgeBackGestureSource) => void
    ) => () => void;
    /**
     * While active, the main process intercepts window close / app quit and
     * pushes a close request to the renderer instead of closing. Used by the
     * settings page while its form holds unsaved edits.
     */
    setWindowCloseGuard: (active: boolean) => Promise<void>;
    /**
     * Completes a close the guard intercepted: the main process re-runs the
     * original intent (window close or app quit) with the guard bypassed.
     */
    confirmWindowClose: () => Promise<void>;
    /**
     * Abandons a close the guard intercepted (the user stays), so the
     * remembered close-vs-quit intent cannot leak into a later attempt.
     * Carries the id of the request being abandoned: a cancellation that
     * arrives after a NEWER interception must not wipe that newer intent.
     */
    cancelWindowClose: (requestId?: number) => Promise<void>;
    onWindowCloseRequested: (
        callback: (requestId: number) => void
    ) => () => void;
    /**
     * Aurora: fires when the window's close button hid the app in the
     * notification area instead of quitting (Windows), and when the PC locks
     * or goes to sleep. Playback pauses — it does not stop — so the window
     * comes back to the same moment.
     */
    onWindowHiddenToTray?: (callback: () => void) => () => void;
    /**
     * Aurora (idea 15, 4-15-B): Windows' notification for titles he was
     * waiting for. The main process shows it only when the window is not in
     * front of him — hidden in the notification area, minimised, or another
     * app focused; in front, the arrivals' toast says it alone (the old
     * Aurora's D1141). Never under the Electron E2E. Resolves whether it was
     * shown; a newer one replaces it.
     */
    showWaitedArrivalNotice?: (notice: WaitedArrivalNotice) => Promise<boolean>;
    /** Takes the notification away: its toast was answered in the app. */
    closeWaitedArrivalNotice?: () => Promise<void>;
    /** The notification was clicked; the window is in front again. */
    onWaitedArrivalNoticeClicked?: (callback: () => void) => () => void;
    /**
     * Idea 150: the end of his downloads, shown as `showWaitedArrivalNotice`
     * is — never while Aurora is in front of him — with its own buttons.
     */
    showDownloadNotice?: (notice: DownloadNotice) => Promise<boolean>;
    /** The button pressed, by its rank; `null`, the notification itself. */
    onDownloadNoticeClicked?: (
        callback: (action: number | null) => void
    ) => () => void;
    /**
     * While active, the main process holds a
     * `powerSaveBlocker('prevent-display-sleep')` so the screen stays awake
     * during built-in video playback. The flag is cleared automatically when
     * the renderer navigates, reloads, or dies, so a crashed page can never
     * leave the display pinned awake.
     */
    setPlaybackKeepAwake: (active: boolean) => Promise<void>;
    /** C647 B: a film its provider cut, kept on the PC without its address. */
    notePlaybackCut?: (cut: PlaybackCut) => Promise<void>;
    /**
     * 3R-LECTEUR-REPREND-LA-PLACE-SEUL-F1: asked before the player's own
     * request for the rest of a film whose connection was cut (`cut`), or
     * closed long ago, leaves the PC; `false` drops it. One callback for the
     * page; without it, it leaves.
     */
    onFilmRedemand?: (
        mayGoOn: (url: string, cut: boolean) => Promise<boolean>
    ) => void;
    /**
     * IDEE-160: the film of these addresses fell asleep in a long pause, its
     * place given back: its next request asks `onFilmRedemand` too.
     */
    filmsRested?: (urls: readonly string[]) => void;
    fetchPlaylistByUrl: (
        url: string,
        title?: string,
        options?: ElectronBridgePlaylistFetchOptions
    ) => Promise<Playlist>;
    probePlaylistUrl: (
        url: string,
        options?: ElectronBridgePlaylistFetchOptions
    ) => Promise<ElectronBridgePlaylistProbeResult>;
    updatePlaylistFromFilePath: (
        filePath: string,
        title: string
    ) => Promise<Playlist>;
    openPlaylistFromFile: () => Promise<Playlist | null>;
    onPlaylistOpenRequest: (
        callback: (request: ElectronBridgePlaylistOpenRequest) => void
    ) => () => void;
    /**
     * Tells the main process that an `onPlaylistOpenRequest` listener is
     * attached, so it can push the playlist files the OS handed over — both
     * the ones queued before this renderer existed and any that arrive later.
     * Call it *after* subscribing.
     */
    announcePlaylistOpenListener: () => Promise<void>;
    /**
     * Confirms a pushed request reached this renderer. Until it does, the main
     * process keeps the request and replays it to the next renderer.
     */
    acknowledgePlaylistOpenRequest: (requestId: string) => Promise<void>;
    getPathForFile: (file: File) => string;
    saveFileDialog: (
        defaultPath: string,
        filters?: ElectronBridgeDialogFilter[]
    ) => Promise<string | null>;
    writeFile: (
        filePath: string,
        content: string
    ) => Promise<ElectronBridgeResult>;
    setUserAgent: (
        userAgent?: string | null,
        referer?: string | null,
        scopeUrl?: string | null,
        credentials?: ElectronBridgeStreamCredentials | null,
        origin?: string | null
    ) => Promise<boolean>;
    autoUpdatePlaylists: (
        playlists: Playlist[],
        options?: ElectronBridgeTrustOptions
    ) => Promise<AutoUpdatePlaylistsResult>;
    /** Stops imports without removing sources, mappings or cached programmes. */
    setEpgEnabled?: (enabled: boolean) => Promise<void>;
    fetchEpg: (
        urls: string[],
        options?: ElectronBridgeTrustOptions
    ) => Promise<ElectronBridgeEpgFetchResult>;
    getChannelPrograms: (
        channelId: string,
        options?: ElectronBridgeEpgLookupOptions
    ) => Promise<EpgProgram[]>;
    getCurrentProgramsBatch: (
        channelIds: string[],
        options?: ElectronBridgeCurrentProgramsOptions
    ) => Promise<Record<string, EpgProgram | null>>;
    getEpgChannelMetadata: (
        channelIds: string[],
        options?: ElectronBridgeEpgLookupOptions
    ) => Promise<Record<string, EpgChannelMetadata | null>>;
    getEpgChannels: () => Promise<ElectronBridgeEpgChannelListResult>;
    getEpgProgramsForChannels: (
        window: ElectronBridgeEpgGuideWindow
    ) => Promise<Record<string, EpgProgram[]>>;
    getEpgProgramCoverage: (
        window: ElectronBridgeEpgGuideWindow
    ) => Promise<string[]>;
    forceFetchEpg: (
        url: string,
        options?: ElectronBridgeTrustOptions
    ) => Promise<ElectronBridgeEpgFetchResult>;
    /** Native picker for a local XMLTV file; resolves null when cancelled. */
    openEpgFileDialog: () => Promise<string | null>;
    clearEpgData: () => Promise<ElectronBridgeResult>;
    reconcileEpgSources: (
        urls: string[],
        epgEnabled?: boolean
    ) => Promise<ElectronBridgeResult>;
    clearEpgDataForSource: (sourceUrl: string) => Promise<ElectronBridgeResult>;
    checkEpgFreshness: (
        urls: string[],
        maxAgeHours?: number
    ) => Promise<ElectronBridgeEpgFreshnessResult>;
    searchEpgPrograms: (
        searchTerm: string,
        limit?: number
    ) => Promise<ElectronBridgeEpgSearchProgram[]>;

    // EPG channel mapping (manual user overrides)
    getEpgMapping: (
        channelKey: string
    ) => Promise<ElectronBridgeEpgMapping | null>;
    getEpgMappingsBatch: (
        channelKeys: string[]
    ) => Promise<Record<string, string>>;
    setEpgMapping: (
        channelKey: string,
        epgChannelId: string,
        playlistId?: string
    ) => Promise<ElectronBridgeResult>;
    deleteEpgMapping: (channelKey: string) => Promise<ElectronBridgeResult>;
    searchEpgChannels: (
        searchTerm: string,
        limit?: number
    ) => Promise<ElectronBridgeEpgSearchResult[]>;

    updateSettings: (settings: Partial<Settings>) => Promise<void>;
    /**
     * The portal's JSON, the `{ stalkerAuthFailure }` marker, or a
     * `PortalRequestFailureEnvelope` (cancelled request, HTTP 401/403).
     */
    stalkerRequest: (
        payload: ElectronBridgeStalkerRequestPayload
    ) => Promise<Record<string, unknown> | PortalRequestFailureEnvelope>;
    /**
     * Forgets the connection failures recorded for the host `url` points at, so
     * the next request contacts it for real instead of being fast-failed.
     */
    resetHostConnectivityGuard: (url: string) => Promise<ElectronBridgeResult>;
    /**
     * Forgets the connection failures recorded for every host: the PC's
     * network came back, and what was recorded while it was down said nothing
     * about the portals (3R-PC-BANDEAU-HORS-LIGNE-F5). Optional: the bridge's
     * stubs may leave it out.
     */
    resetAllHostConnectivityGuards?: () => Promise<ElectronBridgeResult>;
    /**
     * Puts the errors kept on this PC in the clipboard, everything personal
     * hidden (IDEE-199), and says how many they are. Optional, as above.
     */
    copyErrorReport?: () => Promise<{ success: boolean; errors: number }>;
    /** The other players found on this PC. Optional, as above. */
    listOtherPlayers?: () => Promise<OtherPlayer[]>;
    /** Opens a film in one of them, and says whether it started. */
    openInOtherPlayer?: (
        request: OtherPlayerRequest
    ) => Promise<{ success: boolean }>;
    /** Where that film is over there, while it plays and as it is closed. */
    onOtherPlayerPlace?: (
        callback: (place: OtherPlayerPlace) => void
    ) => () => void;
    /** Which films are read over there, at each change. Optional, as above. */
    onOtherPlayerReads?: (
        callback: (reads: OtherPlayerReads) => void
    ) => () => void;
    xtreamRequest: (
        payload: ElectronBridgeXtreamRequestPayload
    ) => Promise<ElectronBridgeXtreamResult>;
    xtreamCancelSession: (
        sessionId: string
    ) => Promise<ElectronBridgeXtreamCancelResult>;
    xtreamProbeUrl: (
        url: string,
        method?: 'GET' | 'HEAD'
    ) => Promise<ElectronBridgeXtreamProbeResult>;
    /** Generic stream reachability probe (VOD multi-source availability) */
    cancelSourceProbe: (id: string) => Promise<void>;
    probeM3uSource: (payload: {
        url: string;
        userAgent?: string;
        trustedInsecureTlsHosts?: string[];
        probe: SourceProbeContext;
    }) => Promise<SourceHealthResult>;
    probeStreamUrl: (
        url: string,
        method?: 'GET' | 'HEAD',
        /** Playback headers the owning playlist requires, when it has any. */
        headers?: StreamProbeHeaders,
        options?: StreamProbeOptions
    ) => Promise<ElectronBridgeXtreamProbeResult>;
    /** Streams a film or episode back with its sound re-encoded to AAC. */
    openAudioRelay?: (
        payload: AudioRelayOpenPayload
    ) => Promise<AudioRelayOpenResult>;
    closeAudioRelay?: (token: string) => Promise<void>;
    /**
     * C291 b: the film's subtitles the relay `token` read since `after`
     * (0 the first time); null for a token that is not this window's.
     */
    readAudioRelaySubtitles?: (
        token: string,
        after: number
    ) => Promise<AudioRelaySubtitlesUpdate | null>;
    /**
     * The TV (C228 d). Only `castStart` and `castControl` reach it, each on
     * Hugo's click (« n'envoie pas auto des trucs a la tele »); finding the
     * TVs only listens to the home network.
     */
    castDiscover?: () => Promise<CastDeviceInfo[]>;
    castStart?: (payload: CastStartPayload) => Promise<CastStartResult>;
    castControl?: (command: CastControl) => Promise<void>;
    /** What the TV is doing now; null when nothing was sent to it. */
    castState?: () => Promise<CastPlaybackStatus | null>;
    /** Each change of what the TV does; returns the unsubscribe. */
    onCastStatus?: (
        callback: (status: CastPlaybackStatus) => void
    ) => () => void;
    refreshPlaylist: (
        payload: PlaylistRefreshPayload
    ) => Promise<Playlist | PlaylistRefreshCancelledResult>;
    cancelPlaylistRefresh: (
        operationId: string
    ) => Promise<ElectronBridgeResult>;
    dbCreatePlaylist: (
        playlist: ElectronBridgePlaylistUpsertInput
    ) => Promise<ElectronBridgeResult>;
    dbGetPlaylist: (
        playlistId: string
    ) => Promise<ElectronBridgePlaylistRow | null>;
    /**
     * Records the panel clock learned from account info as one conditional
     * UPDATE on the row payload; a no-op unless the row still points at the
     * given connection (issue #1562).
     */
    dbSetPlaylistServerTimezone: (
        playlistId: string,
        connection: { serverUrl: string; username: string; password: string },
        serverTimezone: string
    ) => Promise<{ updated: boolean }>;
    dbUpsertAppPlaylist: (
        playlist: Playlist,
        /**
         * Instrumentation-only; stripped before the DB invoke.
         * Never enters the DB worker payload or persisted playlist data.
         */
        operationId?: string
    ) => Promise<ElectronBridgeResult>;
    dbMigrateAppPlaylists: (
        playlists: Playlist[]
    ) => Promise<{ success: boolean; count: number }>;
    dbRecoverLegacyPlaylists: () => Promise<void>;
    dbUpsertAppPlaylists: (
        playlists: Playlist[]
    ) => Promise<ElectronBridgeCountResult>;
    dbGetAppPlaylists: () => Promise<Playlist[]>;
    dbGetAppPlaylistMetas: () => Promise<Playlist[]>;
    dbGetAppPlaylist: {
        (
            playlistId: string,
            /**
             * Instrumentation-only; stripped before the DB invoke.
             * Never enters the DB worker payload or persisted playlist data.
             */
            operationId?: string
        ): Promise<Playlist | null>;
        /**
         * The row as stored, for the page to decode: a list of 10,000
         * channels crosses as one text (24 ms), where its objects are copied
         * one by one, twice (150 ms). A store that has no row to give
         * answers the document.
         */
        (
            playlistId: string,
            operationId: undefined,
            asStored: true
        ): Promise<Playlist | StoredPlaylistRow | null>;
    };
    dbGetAppPlaylistFavoriteChannels: (
        playlistId: string
    ) => Promise<M3uFavoriteChannel[]>;
    dbUpdatePlaylist: (
        playlistId: string,
        updates: Partial<Playlist> | ElectronBridgePlaylistInput
    ) => Promise<ElectronBridgeResult>;
    dbDeletePlaylist: (
        playlistId: string,
        operationId?: string
    ) => Promise<ElectronBridgeResult>;
    dbDeleteXtreamContent: (
        playlistId: string,
        operationId?: string,
        contentTypes?: import('./xtream-content-selection').XtreamContentType[]
    ) => Promise<{
        success: boolean;
        favorites: XtreamBackupFavoriteItem[];
        recentlyViewed: XtreamBackupRecentlyViewedItem[];
        hiddenCategories: XtreamBackupHiddenCategory[];
    }>;
    dbRestoreXtreamFavorites: (
        playlistId: string,
        favorites: XtreamBackupFavoriteItem[],
        restoreId?: string
    ) => Promise<ElectronBridgeResult>;
    dbRestoreXtreamUserData: (
        playlistId: string,
        favorites: XtreamBackupFavoriteItem[],
        recentlyViewed: XtreamBackupRecentlyViewedItem[],
        operationId?: string
    ) => Promise<
        ElectronBridgeResult & {
            resolvedHistory?: Pick<
                XtreamBackupRecentlyViewedItem,
                'contentType' | 'xtreamId'
            >[];
        }
    >;
    dbHasCategories: (playlistId: string, type: string) => Promise<boolean>;
    dbGetCategories: (
        playlistId: string,
        type: string
    ) => Promise<ElectronBridgeCategoryRow[]>;
    dbSaveCategories: (
        playlistId: string,
        categories: XtreamCategory[],
        type: string,
        hiddenCategoryXtreamIds?: number[]
    ) => Promise<ElectronBridgeResult>;
    dbGetAllCategories: (
        playlistId: string,
        type: string
    ) => Promise<ElectronBridgeCategoryRow[]>;
    dbUpdateCategoryVisibility: (
        categoryIds: number[],
        hidden: boolean,
        explicit?: boolean
    ) => Promise<ElectronBridgeResult & { explicitRecorded?: true }>;
    dbHasContent: (playlistId: string, type: string) => Promise<boolean>;
    /**
     * A playlist's channels, films and series, counted in the database (T19d,
     * the « Catalogue » box of Comptes). Optional: a bridge without it leaves
     * the box without a count, nothing else needs it.
     */
    dbCountContentByType?: (
        playlistId: string
    ) => Promise<{ live: number; movie: number; series: number }>;
    /**
     * 5-FILMS-F3: the saved catalogs' revision, null while one may be
     * changing. Optional: without it, no list is read ahead.
     */
    dbGetCatalogRevision?: () => Promise<number | null>;
    /**
     * D798: per type, the keys (`titlesToldApartByCountry`) of a playlist's
     * films and series that a closing country tells apart, read in the
     * database worker as the grids list them. Optional: without it, the home
     * page's cards keep their names as written.
     */
    dbTitlesToldApartByCountry?: (
        playlistId: string
    ) => Promise<{ movie: string[]; series: string[] }>;
    /**
     * Idea 57: the programmes on now or to come whose title holds a term, on
     * an account's channels, read in the guide already on the PC. Optional:
     * without it, the search page has no « À la télé ».
     */
    dbSearchProgrammes?: (
        request: ProgrammeSearchRequest
    ) => Promise<ProgrammeSearchHit[]>;
    /**
     * A whole list. `'columns'`: as one text (`xtreamContentFromColumns`), not
     * copied row by row on its way (5-TRAJET-DES-LISTES-F3).
     */
    dbGetContent: {
        (
            playlistId: string,
            type: string
        ): Promise<ElectronBridgeXtreamContent[]>;
        (
            playlistId: string,
            type: string,
            form: 'columns'
        ): Promise<string | ElectronBridgeXtreamContent[]>;
    };
    dbSaveContent: (
        playlistId: string,
        streams: ElectronBridgeXtreamContentStream[],
        type: string,
        operationId?: string
    ) => Promise<ElectronBridgeCountResult>;
    /** The account's catalogs updated by difference: kept rows keep their ids (R5). */
    xtreamUpdateCatalog?: (
        request: XtreamCatalogUpdateRequest
    ) => Promise<XtreamCatalogUpdateOutcome>;
    /**
     * When the day's update starts after the launch, in ms; -1 = not in this
     * run (R5). A value read by the preload, not a method: nothing is asked
     * over IPC for it before the first card.
     */
    xtreamDailyUpdateStartMs?: number;
    dbClearXtreamImportCache: (
        playlistId: string,
        type: ElectronBridgePortalContentType
    ) => Promise<ElectronBridgeResult>;
    dbSearchContent: (
        playlistId: string,
        searchTerm: string,
        types: string[],
        excludeHidden?: boolean,
        /** Nothing as typed: the titles nearest to it (`nearMatch`). */
        nearly?: boolean
    ) => Promise<ElectronBridgeXtreamContent[]>;
    dbGetGlobalRecentlyAdded: (
        kind: ElectronBridgeGlobalRecentlyAddedKind,
        limit?: number,
        playlistType?: ElectronBridgePlaylistType
    ) => Promise<ElectronBridgeGlobalRecentlyAddedItem[]>;
    dbGetRecentlyViewed: () => Promise<ElectronBridgeGlobalRecentItem[]>;
    dbClearRecentlyViewed: () => Promise<ElectronBridgeResult>;
    dbAddFavorite: (
        contentId: number,
        playlistId: string,
        backdropUrl?: string
    ) => Promise<ElectronBridgeErrorResult>;
    dbRemoveFavorite: (
        contentId: import('./xtream-favorite.interface').XtreamFavoriteRemovalRef,
        playlistId: string
    ) => Promise<ElectronBridgeResult>;
    dbIsFavorite: (contentId: number, playlistId: string) => Promise<boolean>;
    dbGetFavoritesForBackup: (
        playlistId: string
    ) => Promise<ElectronBridgeXtreamFavorite[]>;
    dbGetFavorites: (
        playlistId: string
    ) => Promise<ElectronBridgeXtreamFavorite[]>;
    dbGetAllGlobalFavorites: () => Promise<ElectronBridgeGlobalFavoriteItem[]>;
    dbReorderGlobalFavorites: (
        updates: ElectronBridgeFavoriteReorderUpdate[]
    ) => Promise<ElectronBridgeResult>;
    /** Ordinary reads cap at 100; recovery explicitly requests all entries. */
    dbGetRecentItems: (
        playlistId: string,
        options?: { all?: boolean }
    ) => Promise<ElectronBridgeXtreamContent[]>;
    dbAddRecentItem: (
        contentId: number,
        playlistId: string,
        backdropUrl?: string
    ) => Promise<ElectronBridgeResult>;
    /** `keep`: the content ids whose history row stays. */
    dbClearPlaylistRecentItems: (
        playlistId: string,
        keep?: number[]
    ) => Promise<ElectronBridgeResult>;
    dbRemoveRecentItem: (
        contentId: number,
        playlistId: string
    ) => Promise<ElectronBridgeResult>;
    dbRemoveRecentItemsBatch: (
        items: ElectronBridgeRecentItemsBatchItem[]
    ) => Promise<ElectronBridgeCountResult>;
    dbGetContentByXtreamId: (
        xtreamId: number,
        playlistId: string,
        contentType?: ElectronBridgePortalContentType,
        identity?: ContentMetadataPatch,
        categoryId?: number
    ) => Promise<ElectronBridgeXtreamContent | null>;
    /** Several titles of one kind, in the order asked: null for one that is gone. */
    dbGetContentByXtreamIds?: (
        xtreamIds: number[],
        playlistId: string,
        contentType: ElectronBridgePortalContentType
    ) => Promise<(ElectronBridgeXtreamContent | null)[]>;
    dbSetContentMetadataIfMissing: (
        contentId: number,
        patch?: ContentMetadataPatch
    ) => Promise<ElectronBridgeResult>;
    dbGetAppState: (key: string) => Promise<string | null>;
    dbSetAppState: (
        key: string,
        value: string,
        condition?: XtreamCatalogStateCondition
    ) => Promise<XtreamCatalogStateResult>;
    dbCheckXtreamCatalogConnection: (
        condition: XtreamCatalogStateCondition
    ) => Promise<XtreamCatalogStateResult>;
    // TMDB metadata cache
    dbGetTmdbMetadata: (
        mediaType: TmdbCacheMediaType,
        lookupKey: string,
        language: string
    ) => Promise<TmdbCacheEntry | null>;
    dbSetTmdbMetadata: (entry: TmdbCacheEntry) => Promise<ElectronBridgeResult>;
    /** Row count + payload bytes for the settings cache panel */
    dbGetTmdbCacheStats: () => Promise<TmdbCacheStats>;
    dbClearTmdbMetadata: () => Promise<
        ElectronBridgeResult & { deleted: number }
    >;
    /** C145 d1: the playlist's recently opened sheets, the most recent first */
    dbGetXtreamDetailAnswers?: (
        playlistId: string
    ) => Promise<KeptXtreamDetailAnswer[]>;
    /** C145 d1: keeps a sheet's answer, its TMDB merge, or an opening */
    dbKeepXtreamDetailAnswer?: (
        entry: XtreamDetailAnswerWrite
    ) => Promise<ElectronBridgeResult>;
    /**
     * Every title heard in French, all accounts, as the provider names it;
     * none while « Show French content only » is off
     */
    dbGetHeardFrenchTitles?: () => Promise<string[]>;
    /**
     * The sound tracks a player lists of the film or episode it plays; `true`
     * when the titles « Show French content only » shows changed
     */
    dbNoteSoundTracks?: (heard: SoundTracksOfTitle) => Promise<boolean>;
    /**
     * Reads the sound tracks of a few titles kept for their French, from
     * their own files; the last address opened, which the provider counts a
     * few minutes more, or null when none was
     */
    readSoundTracks?: () => Promise<string | null>;
    /** Something plays: the account's place is given back at once */
    stopReadingSoundTracks?: () => Promise<void>;
    /** C144 a: every card name in French, as [provider's name, TMDB's] */
    dbGetTmdbCardTitles?: (
        language: string
    ) => Promise<Array<[string, string]>>;
    /** The shown films and series TMDB has no fresh verdict on, newest first */
    dbGetTmdbCardTitleCandidates?: (
        language: string,
        limit: number
    ) => Promise<TmdbCardTitleCandidate[]>;
    dbSetTmdbCardTitles?: (
        language: string,
        verdicts: TmdbCardTitleVerdict[]
    ) => Promise<ElectronBridgeResult & { saved: number }>;
    /** C161 c: each card's TMDB poster as the database knows it, in order */
    dbGetTmdbCardPosters?: (
        language: string,
        titles: TmdbCardTitleCandidate[]
    ) => Promise<TmdbCardPosterAnswer[]>;
    /**
     * C204 d: the shown films or series TMDB was asked about and left without
     * a name to wear (a miss, or the provider's own name), read when a sheet's
     * choice is saved; an older main has no such call
     */
    dbGetTmdbCardTitlesUnnamed?: (
        language: string,
        type: TmdbCardTitleCandidate['type']
    ) => Promise<string[]>;
    /**
     * C419 A: the provider's names whose match is this TMDB number and that
     * wear no name, read when a sheet brings a French name its own card does
     * not wear; an older main has no such call
     */
    dbGetTmdbCardTitlesOfMatch?: (
        language: string,
        type: TmdbCardTitleCandidate['type'],
        tmdbId: number
    ) => Promise<string[]>;
    /**
     * C204 d: the provider's TMDB poster of each shown title asked, of one
     * type (none without one), read when « Automatique » is saved on a sheet
     * so namesakes are parted as the pass parts them; an older main has none
     */
    dbGetTmdbCardProviderPosters?: (
        type: TmdbCardTitleCandidate['type'],
        titles: string[]
    ) => Promise<{ title: string; providerPoster: string }[]>;
    /**
     * C204 c: the provider's `get_vod_info` sheet of a shown film the French
     * names pass finds tied with namesakes — its `info` only, or why there is
     * none (never the account) —; null when no shown row of it is left. An
     * older main has none: the pass parts namesakes by their posters alone.
     */
    dbGetTmdbCardProviderSheet?: (
        title: string
    ) => Promise<{ info: Record<string, unknown> } | { failed: string } | null>;
    /**
     * When the first pass may ask TMDB, in ms (a minute); -1: never (the
     * e2e). A value the preload reads: nothing asked before the first card.
     */
    tmdbCardTitlesStartMs?: number;
    /** Cross-playlist title matching (actor page "All portals" scope) */
    dbMatchTitles: (titles: string[]) => Promise<CatalogTitleMatch[]>;
    /** VOD multi-source: the same movie in the user's other Xtream playlists */
    dbFindTitleSources: (request: {
        title: string;
        /** A film's copies, or a series': a film when not said. */
        kind?: 'movie' | 'series';
        year?: number | null;
        excludePlaylistId?: string | null;
        /** A stream id inside the excluded playlist to keep anyway (a pin). */
        keepContentId?: number | null;
        /**
         * The film open in the excluded playlist: the copies « N'afficher que
         * le français » hides beside it there are its sources too (C614 A).
         */
        currentContentId?: number | null;
    }) => Promise<VodSourceCandidateRow[]>;
    /** Idea 159: what `to` can take from `from`; writes nothing. */
    dbPreviewAccountTakeover: (
        from: string,
        to: string
    ) => Promise<AccountTakeoverPreview>;
    /** Those found, and the ones he chose; `from` stays as it is. */
    dbApplyAccountTakeover: (
        from: string,
        to: string,
        choices: readonly AccountTakeoverChoice[]
    ) => Promise<{ success: boolean }>;
    /** Per-movie pinned source; keys are passed most-trusted first */
    dbGetVodSourcePin: (matchKeys: string[]) => Promise<VodSourcePin | null>;
    /** Every pin pointing at this playlist — used by playlist backup. */
    dbListVodSourcePins: (playlistId: string) => Promise<VodSourcePin[]>;
    /**
     * `aliasKeys` receive the same pin, and `retireKeys` are removed, all in
     * the SAME transaction as the write. Aliases keep a pin readable under the
     * poorer key forms the movie had before enrichment.
     */
    dbSetVodSourcePin: (
        pin: VodSourcePin,
        retireKeys?: string[],
        aliasKeys?: string[]
    ) => Promise<ElectronBridgeResult>;
    /** Makes the playlist's pins exactly `pins`, in one transaction. */
    dbReplaceVodSourcePins: (
        playlistId: string,
        pins: VodSourcePin[]
    ) => Promise<ElectronBridgeResult>;
    dbClearVodSourcePin: (matchKeys: string[]) => Promise<ElectronBridgeResult>;
    onEpgProgress?: (
        callback: (data: ElectronBridgeEpgProgress) => void
    ) => void;
    onDbSaveContentProgress: (callback: (count: number) => void) => void;
    removeDbSaveContentProgress: () => void;
    onDbOperationEvent?: (
        callback: (data: ElectronBridgeDbOperationEvent) => void
    ) => () => void;
    dbDeleteAllPlaylists: (
        operationId?: string
    ) => Promise<ElectronBridgeResult>;
    dbCancelOperation: (operationId: string) => Promise<ElectronBridgeResult>;
    dbSavePlaybackPosition: (
        playlistId: string,
        data: ElectronBridgePlaybackPositionInput
    ) => Promise<ElectronBridgeResult>;
    dbGetPlaybackPosition: (
        playlistId: string,
        contentXtreamId: number,
        contentType: ElectronBridgePlaybackContentType
    ) => Promise<PlaybackPositionData | null>;
    dbGetSeriesPlaybackPositions: (
        playlistId: string,
        seriesXtreamId: number
    ) => Promise<PlaybackPositionData[]>;
    dbGetAllPlaybackPositions: (
        playlistId: string
    ) => Promise<PlaybackPositionData[]>;
    dbReplaceAllPlaybackPositions: (
        playlistId: string,
        items: ElectronBridgePlaybackPositionInput[]
    ) => Promise<ElectronBridgeResult>;
    dbClearPlaybackPosition: (
        playlistId: string,
        contentXtreamId: number,
        contentType: ElectronBridgePlaybackContentType
    ) => Promise<ElectronBridgeResult>;
    dbSavePlaybackPositionsBatch: (
        playlistId: string,
        items: ElectronBridgePlaybackPositionInput[]
    ) => Promise<ElectronBridgeResult>;
    dbClearPlaybackPositionsBatch: (
        playlistId: string,
        items: {
            contentXtreamId: number;
            contentType: ElectronBridgePlaybackContentType;
        }[]
    ) => Promise<ElectronBridgeResult>;
    onPlaybackPositionUpdate: (
        callback: (data: PlaybackPositionData) => void
    ) => () => void;
    downloadsStart: (
        data: ElectronBridgeDownloadStartPayload
    ) => Promise<ElectronBridgeDownloadStartResult>;
    downloadsCancel: (downloadId: number) => Promise<ElectronBridgeErrorResult>;
    downloadsPause: (downloadId: number) => Promise<ElectronBridgeErrorResult>;
    downloadsResume: (
        downloadId: number,
        downloadFolder: string
    ) => Promise<ElectronBridgeErrorResult>;
    downloadsRetry: (
        downloadId: number,
        downloadFolder: string
    ) => Promise<ElectronBridgeErrorResult>;
    downloadsRedownloadMissing: (
        downloadId: number
    ) => Promise<ElectronBridgeDownloadRedownloadResult>;
    downloadsRemove: (downloadId: number) => Promise<DownloadRecoveryResult>;
    /**
     * 4-22, monter ou descendre un téléchargement (C553 A): a waiting one
     * moved in the queue; put first, a paused one resumes and the running
     * one steps aside when it can resume. Optional, like the one below:
     * outside the all-or-nothing `supportsDownloads` list.
     */
    downloadsMove?: (
        downloadId: number,
        placement: ElectronDownloadMovePlacement,
        downloadFolder: string
    ) => Promise<ElectronDownloadMoveResult>;
    /**
     * « Retirer du disque » (C66 3 B): deletes the chosen finished files, then
     * their rows. Optional, like `downloadsSpeedTest`: outside the
     * all-or-nothing `supportsDownloads` list.
     */
    downloadsDeleteFiles?: (
        downloadIds: number[]
    ) => Promise<ElectronDownloadFileDeletionResult>;
    /**
     * The sheet's « Supprimer du disque » (S2-15): one finished file, to the
     * recycle bin or for good, then its row. Optional, like the one above.
     */
    downloadsRemoveFile?: (
        downloadId: number,
        mode: ElectronDownloadFileRemovalMode
    ) => Promise<ElectronDownloadFileSheetResult>;
    /**
     * The sheet's « Retélécharger » (S2-15): the file on the disk to the
     * recycle bin, its row kept, then the film queued again.
     */
    downloadsRedownloadFile?: (
        downloadId: number
    ) => Promise<ElectronDownloadFileSheetResult>;
    downloadsGetList: (playlistId?: string) => Promise<ElectronDownloadItem[]>;
    /** `orCatalogue`: a film of the account when it downloaded none (4-19). */
    downloadsSpeedTest?: (
        playlistId?: string,
        orCatalogue?: boolean
    ) => Promise<ElectronDownloadSpeedTestResult>;
    /** Cuts the test under way: it answers with what it read so far. */
    downloadsCancelSpeedTest?: () => Promise<void>;
    downloadsGet: (downloadId: number) => Promise<ElectronDownloadItem | null>;
    downloadsUpdateMetadata: (
        downloadId: number,
        metadataSnapshot: DownloadMetadataSnapshot
    ) => Promise<ElectronBridgeErrorResult>;
    downloadsGetDefaultFolder: () => Promise<string>;
    /**
     * `true` only for a folder that exists and answers within 1 s, named by a
     * drive-letter path under Windows (`X:\…` or `X:/…`, a mapped network drive
     * too, never `\\host\share`) or an absolute path elsewhere outside `/net`,
     * `/Network`, even below `/System/Volumes/Data` (any case, links too);
     * anything else `false`; older preloads lack it (this PC's folder stays).
     */
    downloadsFolderExists?: (folder: string) => Promise<boolean>;
    /**
     * Idea 145: Windows' own dialog opens, then these downloads' files go to
     * the chosen folder and their rows follow; for a lost file, its row takes
     * the one shown there. Older preloads lack them.
     */
    downloadsRelocateFiles?: (
        downloadIds: number[]
    ) => Promise<ElectronDownloadRelocationResult>;
    downloadsStopRelocation?: () => Promise<void>;
    downloadsFindFile?: (
        downloadId: number
    ) => Promise<ElectronDownloadFoundFile>;
    onDownloadsRelocateProgress?: (
        callback: (progress: ElectronDownloadRelocationProgress) => void
    ) => () => void;
    /**
     * Idea 132: the free space of the download folder's disk, and the
     * downloads waiting for room that fit again. Older preloads lack it.
     */
    downloadsDiskSpace?: () => Promise<ElectronDownloadDiskSpace>;
    /**
     * Opens the native folder dialog on `defaultPath` when it is a folder on
     * this PC (the `downloadsFolderExists` rules), else on the system
     * Downloads folder; resolves the folder picked, which the main then
     * authorizes (`defaultPath` only once picked there), or `null` when
     * cancelled;
     * rejects when the main cannot save that choice.
     */
    downloadsSelectFolder: (defaultPath?: string) => Promise<string | null>;
    downloadsRevealFile: (
        filePath: string
    ) => Promise<ElectronBridgeErrorResult>;
    downloadsPlayFile: (filePath: string) => Promise<ElectronBridgeErrorResult>;
    /**
     * Idea 130: the address the app's own player reads a downloaded film at,
     * checked as `downloadsPlayFile` does. Older preloads lack it.
     */
    downloadsOpenFileHere?: (
        filePath: string
    ) => Promise<ElectronBridgeErrorResult & { url?: string }>;
    /**
     * The size of a downloaded film's picture, read in its file; `null` when
     * it could not be. Older preloads lack it.
     */
    downloadsVideoSize?: (
        filePath: string
    ) => Promise<PcLibraryVideoSize | null>;
    downloadsClearCompleted: (
        playlistId?: string
    ) => Promise<DownloadRecoveryResult>;
    onDownloadsUpdate: (callback: () => void) => () => void;
}
