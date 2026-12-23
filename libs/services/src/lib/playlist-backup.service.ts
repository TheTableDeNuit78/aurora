import { localBackupPosition } from './playlist-backup-playback-position';
import { resolvePlaylistEpgSourceState } from '@iptvnator/shared/m3u-utils';
import {
    projectBackupPositions,
    type BackupPositionProjector,
} from './playlist-backup-position-projection';
import {
    hasValidBackupEntryData,
    hasValidBackupSettings,
} from './playlist-backup-validation';
import {
    backupSettingsPayload,
    firebaseConnectionForBackup,
    mirrorRestoredSettings,
    restorableSettings,
    restoreFirebaseConnection,
} from './playlist-backup-settings';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { PlaylistsService } from './playlists.service';
import { SettingsStore } from './settings-store.service';
import { toXtreamBackupFavorite } from './xtream-favorite-backup';
import { DatabaseService } from './database-electron.service';
import { VodSourcePinService } from './vod-source-pin.service';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';
import { PlaybackPositionService } from './playback-position.service';
import { PwaXtreamBackupStateService } from './pwa-xtream-backup-state.service';
import { XtreamPendingRestoreService } from './xtream-pending-restore.service';
import { XtreamDeferredCatalogRestoreService } from './xtream-deferred-catalog-restore.service';
import {
    isM3uRecentlyViewedItem,
    normalizeXtreamPendingRestoreState,
    normalizeXtreamContentTypes,
    xtreamServerCandidates,
    XTREAM_CONTENT_TYPES,
    M3uPlaylistBackupEntry,
    M3uRecentlyViewedItem,
    Playlist,
    PlaylistBackupEntry,
    PlaylistBackupManifestV1,
    PlaylistBackupSettings,
    PLAYLIST_BACKUP_KIND,
    PLAYLIST_BACKUP_VERSION,
    StalkerPlaylistBackupEntry,
    StalkerPortalItem,
    XtreamBackupCategoryType,
    XtreamBackupContentType,
    XtreamPlaylistBackupEntry,
    type XtreamContentType,
    XtreamBackupSourcePin,
    XtreamPendingRestoreState,
    createRandomId,
    XtreamBackupHiddenCategory,
    type FirebaseBackupFileRestore,
} from '@iptvnator/shared/interfaces';

export interface PlaylistBackupExportPayload {
    defaultFileName: string;
    json: string;
    manifest: PlaylistBackupManifestV1;
}

export interface PlaylistBackupImportSummary {
    imported: number;
    merged: number;
    skipped: number;
    failed: number;
    errors: string[];
    /**
     * 3R-FIREBASE-COMPTE-ENVOI-AUTO-F1 (C549 A): what Electron did with the
     * file's Firebase connection; absent when the file had none (or there is
     * no Electron). The card of a PC not connected yet says why it still is.
     */
    firebase?: FirebaseBackupFileRestore;
}

export class PlaylistBackupError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'PlaylistBackupError';
    }
}

/**
 * The day in the backup file's name: the one on his clock (YYYY-MM-DD). An
 * export just after midnight in Paris is already the next day, while UTC
 * still says the day before.
 */
export function backupFileDay(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
        date.getDate()
    )}`;
}

type PlaylistPortalType = 'm3u' | 'xtream' | 'stalker';
export type BackupFavoriteRestorer = (
    sourceId: string,
    entry: PlaylistBackupEntry
) => Promise<void>;

@Injectable({
    providedIn: 'root',
})
export class PlaylistBackupService {
    private readonly playlistsService = inject(PlaylistsService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly databaseService = inject(DatabaseService);
    private readonly playbackPositionService = inject(PlaybackPositionService);
    private readonly vodSourcePinService = inject(VodSourcePinService);
    private readonly pendingRestoreService = inject(
        XtreamPendingRestoreService
    );
    private readonly deferredRestore = inject(
        XtreamDeferredCatalogRestoreService
    );
    private readonly pwaXtream = inject(PwaXtreamBackupStateService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private backupImportTail?: Promise<void>;

    async exportBackup(
        projectPositions?: BackupPositionProjector,
        projectFavorites?: (
            playlist: Playlist,
            entry: PlaylistBackupEntry
        ) => Promise<PlaylistBackupEntry>
    ): Promise<PlaylistBackupExportPayload> {
        if (!this.runtime.supportsXtreamSqliteDataSource) {
            await this.pwaXtream.ready();
        }
        const playlists = await firstValueFrom(
            this.playlistsService.getAllData()
        );
        const settings = this.buildSettingsPayload();
        const playlistEntries = await Promise.all(
            playlists.map(async (playlist) => {
                const entry = await this.buildPlaylistEntry(
                    playlist,
                    projectPositions
                );
                return projectFavorites
                    ? projectFavorites(playlist, entry)
                    : entry;
            })
        );
        // 3R-SAUVEGARDE-FICHIER-FIREBASE: the Firebase connection, when
        // Electron has one.
        const firebase = await firebaseConnectionForBackup();
        const now = new Date();
        const exportedAt = now.toISOString();
        const manifest: PlaylistBackupManifestV1 = {
            kind: PLAYLIST_BACKUP_KIND,
            version: PLAYLIST_BACKUP_VERSION,
            exportedAt,
            includeSecrets: true,
            ...(settings ? { settings } : {}),
            ...(firebase ? { firebase } : {}),
            playlists: playlistEntries,
        };

        return {
            // Only the file name carries the Aurora brand: manifest.kind keeps
            // PLAYLIST_BACKUP_KIND, so files exported before still import.
            defaultFileName: `aurora-sauvegarde-${backupFileDay(now)}.json`,
            json: JSON.stringify(manifest, null, 2),
            manifest,
        };
    }

    importBackup(
        json: string,
        restoreFavorites?: BackupFavoriteRestorer
    ): Promise<PlaylistBackupImportSummary> {
        const importResult = (this.backupImportTail ?? Promise.resolve()).then(
            () => this.executeImportBackup(json, restoreFavorites)
        );
        this.backupImportTail = importResult.then(
            () => undefined,
            () => undefined
        );
        return importResult;
    }

    private async executeImportBackup(
        json: string,
        restoreFavorites?: BackupFavoriteRestorer
    ): Promise<PlaylistBackupImportSummary> {
        // Archives written while the app had a parental lock may still carry
        // `lockedCategories` / `lockedGroupTitles`: they are ignored.
        const manifest = this.parseManifest(json);
        const existingPlaylists = await firstValueFrom(
            this.playlistsService.getAllData()
        );
        const existingIds = new Set(
            existingPlaylists.map((playlist) => playlist._id)
        );
        const fingerprintMap =
            await this.buildExistingFingerprintMap(existingPlaylists);
        const seenBackupFingerprints = new Set<string>();
        const summary: PlaylistBackupImportSummary = {
            imported: 0,
            merged: 0,
            skipped: 0,
            failed: 0,
            errors: [],
        };

        await this.restoreSettings(manifest.settings);

        for (const entry of manifest.playlists) {
            const entryLabel =
                entry.title || entry.exportedId || entry.portalType;

            try {
                const fingerprint = this.getEntryFingerprint(entry);

                if (seenBackupFingerprints.has(fingerprint)) {
                    summary.skipped += 1;
                    summary.errors.push(
                        `${entryLabel}: duplicate backup entry skipped`
                    );
                    continue;
                }

                seenBackupFingerprints.add(fingerprint);

                const existingMatch = fingerprintMap.get(fingerprint);
                let targetId = this.resolveTargetPlaylistId(
                    entry,
                    existingMatch?._id,
                    existingIds
                );
                let isMerge = existingMatch != null;
                if (
                    entry.portalType === 'stalker' &&
                    entry.userState.playbackPositions !== undefined &&
                    this.runtime.supportsXtreamSqliteDataSource
                )
                    this.playbackPositionService.assertSupportsAtomicReplacement();
                const nextPlaylist = await this.buildImportedPlaylist(
                    entry,
                    targetId,
                    existingMatch ?? null
                );

                const saved = await firstValueFrom(
                    this.playlistsService.restorePlaylist(nextPlaylist)
                );
                // A later restore failure must not make a persisted ID reusable.
                existingIds.add(saved._id);
                if (saved._id !== targetId) {
                    targetId = saved._id;
                    isMerge = true;
                    // A source created since the inventory read can deduplicate
                    // to another ID. Restore activity only under that ID.
                    await firstValueFrom(
                        this.playlistsService.restorePlaylist(
                            await this.buildImportedPlaylist(
                                entry,
                                targetId,
                                saved
                            )
                        )
                    );
                }

                if (entry.portalType === 'xtream') {
                    await this.restoreXtreamEntry(targetId, entry);
                }
                if (
                    entry.portalType === 'stalker' &&
                    entry.userState.playbackPositions !== undefined
                ) {
                    const positions = entry.userState.playbackPositions.map(
                        (position) => localBackupPosition(position, targetId)
                    );
                    if (this.runtime.supportsXtreamSqliteDataSource)
                        await this.playbackPositionService.replaceAllPlaybackPositions(
                            targetId,
                            positions
                        );
                    else
                        await this.pwaXtream.replacePlaybackPositions(
                            targetId,
                            positions
                        );
                }

                await restoreFavorites?.(targetId, entry);

                if (isMerge) {
                    summary.merged += 1;
                } else {
                    summary.imported += 1;
                }
            } catch (error) {
                summary.failed += 1;
                summary.errors.push(
                    `${entryLabel}: ${this.getErrorMessage(error)}`
                );
            }
        }

        // 3R-SAUVEGARDE-FICHIER-FIREBASE: last, once the accounts are here —
        // the backup's start reads Firebase back into them.
        const firebase = await restoreFirebaseConnection(manifest.firebase);
        if (firebase !== undefined) summary.firebase = firebase;

        return summary;
    }

    private async buildPlaylistEntry(
        playlist: Playlist,
        projectPositions?: BackupPositionProjector
    ): Promise<PlaylistBackupEntry> {
        const portalType = this.getPlaylistPortalType(playlist);

        switch (portalType) {
            case 'xtream':
                return this.buildXtreamEntry(playlist, projectPositions);
            case 'stalker':
                return this.buildStalkerEntry(playlist, projectPositions);
            case 'm3u':
            default:
                return this.buildM3uEntry(playlist);
        }
    }

    private async buildM3uEntry(
        playlist: Playlist
    ): Promise<M3uPlaylistBackupEntry> {
        const rawM3u = await firstValueFrom(
            this.playlistsService.getRawPlaylistById(playlist._id)
        );
        const favorites = Array.isArray(playlist.favorites)
            ? playlist.favorites.filter(
                  (item): item is string =>
                      typeof item === 'string' && item.trim().length > 0
              )
            : [];
        const recentlyViewed = Array.isArray(playlist.recentlyViewed)
            ? playlist.recentlyViewed.filter(isM3uRecentlyViewedItem)
            : [];

        return {
            portalType: 'm3u',
            exportedId: playlist._id,
            title: playlist.title,
            autoRefresh: Boolean(playlist.autoRefresh),
            autoImportEpg: playlist.autoImportEpg !== false,
            epgUrls: this.uniqueStrings(playlist.epgUrls ?? []),
            manualEpgUrls: this.uniqueStrings(playlist.manualEpgUrls ?? []),
            disabledEpgUrls: this.uniqueStrings(playlist.disabledEpgUrls ?? []),
            position: playlist.position,
            source: {
                kind: this.resolveM3uSourceKind(playlist),
                rawM3u,
                ...(playlist.url ? { url: playlist.url } : {}),
                ...(playlist.userAgent
                    ? { userAgent: playlist.userAgent }
                    : {}),
                ...(playlist.referrer ? { referrer: playlist.referrer } : {}),
                ...(playlist.origin ? { origin: playlist.origin } : {}),
                ...(playlist.filePath
                    ? { filePathHint: playlist.filePath }
                    : {}),
            },
            userState: {
                favorites: this.uniqueStrings(favorites),
                recentlyViewed: recentlyViewed.map((item) => ({ ...item })),
                hiddenGroupTitles: [
                    ...new Set(
                        Array.isArray(playlist.hiddenGroupTitles)
                            ? playlist.hiddenGroupTitles
                            : []
                    ),
                ],
            },
        };
    }

    private async buildXtreamEntry(
        playlist: Playlist,
        projectPositions?: BackupPositionProjector
    ): Promise<XtreamPlaylistBackupEntry> {
        const entry: XtreamPlaylistBackupEntry = {
            portalType: 'xtream',
            ...(playlist.xtreamContentTypes === undefined
                ? {}
                : {
                      xtreamContentTypes: normalizeXtreamContentTypes(
                          playlist.xtreamContentTypes
                      ),
                  }),
            exportedId: playlist._id,
            title: playlist.title,
            autoRefresh: Boolean(playlist.autoRefresh),
            position: playlist.position,
            connection: {
                serverUrl: playlist.serverUrl ?? '',
                username: playlist.username ?? '',
                ...(playlist.password ? { password: playlist.password } : {}),
                ...(playlist.backupServerUrls?.length
                    ? { backupServerUrls: [...playlist.backupServerUrls] }
                    : {}),
            },
            userState: {
                hiddenCategories: [],
                favorites: [],
                recentlyViewed: [],
                playbackPositions: [],
            },
        };
        const pending = this.pendingRestoreService.getOrThrow(playlist._id);
        if (pending) {
            const recovery = pending.preservePlaybackPositions
                ? await (
                      await import('./xtream-catalog-history-recovery')
                  ).exportCatalogRecoveryState(
                      this.databaseService,
                      this.playbackPositionService,
                      playlist._id,
                      pending.hiddenCategories,
                      pending.catalogSnapshot,
                      { state: pending, deferred: this.deferredRestore }
                  )
                : null;
            // Other parked user state is authoritative during an import. Favorites
            // already have a durable owner: materialize old parked identities once,
            // then export the current saved records (including explicit removals).
            let favorites = pending.favorites;
            if (this.runtime.supportsXtreamSqliteDataSource) {
                if (favorites.length) {
                    this.playbackPositionService.assertSupportsAtomicReplacement();
                }
                await this.databaseService.restoreXtreamFavoriteSnapshots(
                    playlist._id,
                    pending.favorites,
                    pending.favoritesRestoreId
                );
                favorites = (
                    await this.databaseService.getFavoritesOrThrow(playlist._id)
                ).map(toXtreamBackupFavorite);
            }
            const sourcePins =
                pending.sourcePins ??
                (await this.readSourcePinsForExport(playlist._id));
            const pendingEntry: XtreamPlaylistBackupEntry = {
                ...entry,
                userState: {
                    hiddenCategories:
                        recovery?.hiddenCategories ?? pending.hiddenCategories,
                    favorites,
                    recentlyViewed:
                        recovery?.recentlyViewed ?? pending.recentlyViewed,
                    playbackPositions:
                        recovery?.playbackPositions ??
                        pending.playbackPositions,
                    ...(sourcePins ? { sourcePins } : {}),
                },
            };
            return this.runtime.supportsXtreamSqliteDataSource
                ? {
                      ...pendingEntry,
                      userState: {
                          ...pendingEntry.userState,
                          ...this.deferredRestore.forExport(
                              playlist._id,
                              pendingEntry.userState,
                              pending.favoritesRestoreId,
                              recovery?.historyRecovery
                          ),
                      },
                  }
                : this.pwaXtream.exportInto(pendingEntry, pending);
        }
        // An unavailable pin store is no opinion, never an authoritative [].
        // Same choice as XTREAM_DATA_SOURCE: user state lives where it reads.
        if (!this.runtime.supportsXtreamSqliteDataSource)
            return projectBackupPositions(
                this.pwaXtream.exportInto(entry),
                projectPositions
            );

        const [
            liveCategories,
            movieCategories,
            seriesCategories,
            favorites,
            recent,
            playbackPositions,
            sourcePins,
        ] = await Promise.all([
            this.databaseService.getAllXtreamCategories(playlist._id, 'live'),
            this.databaseService.getAllXtreamCategories(playlist._id, 'movies'),
            this.databaseService.getAllXtreamCategories(playlist._id, 'series'),
            this.databaseService.getFavoritesOrThrow(playlist._id),
            this.databaseService.getRecentItemsOrThrow(playlist._id),
            this.playbackPositionService.getAllPlaybackPositionsOrThrow(
                playlist._id
            ),
            // Throws rather than reading a failure as "no pins": restore
            // treats this collection as authoritative and clears the
            // playlist's pins before applying it, so an empty list born of a
            // failed read would wipe them. `null` where the store is not
            // reachable at all, which is a different answer again — see below.
            this.readSourcePinsForExport(playlist._id),
        ]);

        const {
            readExplicitCatalogVisibility,
            reconcileExplicitCatalogVisibilityForExport,
        } = await import('./xtream-explicit-category-visibility');
        const explicitVisibility = await readExplicitCatalogVisibility(
            this.databaseService,
            playlist._id
        );
        const catalogState = reconcileExplicitCatalogVisibilityForExport(
            this.deferredRestore.forExport(playlist._id, {
                hiddenCategories: [
                    ...this.mapHiddenCategories(liveCategories, 'live'),
                    ...this.mapHiddenCategories(movieCategories, 'movies'),
                    ...this.mapHiddenCategories(seriesCategories, 'series'),
                ],
                recentlyViewed: recent.map((item) => ({
                    xtreamId: item.xtream_id,
                    contentType: item.type as XtreamBackupContentType,
                    viewedAt: item.viewed_at ?? new Date().toISOString(),
                })),
            }),
            explicitVisibility
        );
        return projectBackupPositions(
            {
                ...entry,
                userState: {
                    ...catalogState,
                    favorites: favorites.map(toXtreamBackupFavorite),
                    playbackPositions: playbackPositions.map((item) => ({
                        ...item,
                    })),
                    // Carried under the playlist they point AT, so a restore that
                    // does not include that portal cannot resurrect a preference
                    // for something the archive never had.
                    //
                    // Present ONLY when this runtime can actually read them. The
                    // collection is authoritative on restore, so stating `[]`
                    // where the answer is "could not look" turns the archive into
                    // an instruction to delete.
                    ...(sourcePins ? { sourcePins } : {}),
                },
            },
            projectPositions
        );
    }

    /**
     * The playlist's pins for the archive, or `null` when this runtime cannot
     * read them at all.
     *
     * Three outcomes, and conflating any two of them loses data: pins exist,
     * there are none, and "could not look". Only the first two belong in an
     * archive — the third has to leave `sourcePins` out entirely, so restore
     * treats it as no opinion rather than as an instruction to delete. A read
     * that FAILS is neither: it throws, and the export fails with it.
     */
    private async readSourcePinsForExport(
        playlistId: string
    ): Promise<XtreamBackupSourcePin[] | null> {
        if (!this.vodSourcePinService.isAvailable) {
            return null;
        }

        const pins =
            await this.vodSourcePinService.listForPlaylistOrThrow(playlistId);

        return pins.map((pin) => ({
            matchKey: pin.matchKey,
            contentId: pin.contentId,
            ...(pin.updatedAt ? { updatedAt: pin.updatedAt } : {}),
        }));
    }

    private async buildStalkerEntry(
        playlist: Playlist,
        projectPositions?: BackupPositionProjector
    ): Promise<StalkerPlaylistBackupEntry> {
        const entry: StalkerPlaylistBackupEntry = {
            portalType: 'stalker',
            exportedId: playlist._id,
            title: playlist.title,
            autoRefresh: Boolean(playlist.autoRefresh),
            position: playlist.position,
            connection: {
                portalUrl: playlist.portalUrl ?? playlist.url ?? '',
                macAddress: playlist.macAddress ?? '',
                ...(playlist.isFullStalkerPortal !== undefined
                    ? {
                          isFullStalkerPortal: playlist.isFullStalkerPortal,
                      }
                    : {}),
                ...(playlist.username ? { username: playlist.username } : {}),
                ...(playlist.password ? { password: playlist.password } : {}),
                ...(playlist.userAgent
                    ? { userAgent: playlist.userAgent }
                    : {}),
                ...(playlist.referrer ? { referrer: playlist.referrer } : {}),
                ...(playlist.origin ? { origin: playlist.origin } : {}),
                ...(playlist.stalkerSerialNumber
                    ? { stalkerSerialNumber: playlist.stalkerSerialNumber }
                    : {}),
                ...(playlist.stalkerDeviceId1
                    ? { stalkerDeviceId1: playlist.stalkerDeviceId1 }
                    : {}),
                ...(playlist.stalkerDeviceId2
                    ? { stalkerDeviceId2: playlist.stalkerDeviceId2 }
                    : {}),
                ...(playlist.stalkerSignature1
                    ? { stalkerSignature1: playlist.stalkerSignature1 }
                    : {}),
                ...(playlist.stalkerSignature2
                    ? { stalkerSignature2: playlist.stalkerSignature2 }
                    : {}),
            },
            userState: {
                playbackPositions: this.runtime.supportsXtreamSqliteDataSource
                    ? await this.playbackPositionService.getAllPlaybackPositionsOrThrow(
                          playlist._id
                      )
                    : this.pwaXtream.getPlaybackPositions(playlist._id),
                favorites: this.extractStalkerItems(playlist.favorites),
                recentlyViewed: this.extractStalkerItems(
                    playlist.recentlyViewed
                ),
            },
        };
        return projectBackupPositions(entry, projectPositions);
    }

    private buildSettingsPayload(): PlaylistBackupSettings | undefined {
        const settings = this.settingsStore.getSettings();
        return backupSettingsPayload(
            settings,
            this.normalizeSettingsUrls(settings.epgUrl ?? [])
        );
    }

    private parseManifest(json: string): PlaylistBackupManifestV1 {
        let parsed: unknown;

        try {
            parsed = JSON.parse(json);
        } catch (error) {
            throw new PlaylistBackupError(
                `Invalid backup JSON: ${this.getErrorMessage(error)}`
            );
        }

        if (Array.isArray(parsed)) {
            throw new PlaylistBackupError(
                'Legacy playlist JSON exports are not supported. Create a versioned backup first.'
            );
        }

        if (!parsed || typeof parsed !== 'object') {
            throw new PlaylistBackupError('Backup file must be a JSON object.');
        }

        const manifest = parsed as Partial<PlaylistBackupManifestV1>;

        if (manifest.kind !== PLAYLIST_BACKUP_KIND) {
            throw new PlaylistBackupError('Unsupported backup file format.');
        }

        if (manifest.version !== PLAYLIST_BACKUP_VERSION) {
            throw new PlaylistBackupError(
                `Unsupported backup version: ${manifest.version ?? 'unknown'}`
            );
        }

        if (!Array.isArray(manifest.playlists)) {
            throw new PlaylistBackupError(
                'Backup file must contain playlists.'
            );
        }

        if (!hasValidBackupSettings(manifest.settings)) {
            throw new PlaylistBackupError('Backup has invalid EPG settings.');
        }

        for (const entry of manifest.playlists) {
            this.validateEntry(entry);
        }

        return manifest as PlaylistBackupManifestV1;
    }

    private validateEntry(entry: PlaylistBackupEntry): void {
        if (!entry || typeof entry !== 'object') {
            throw new PlaylistBackupError(
                'Backup contains an invalid playlist entry.'
            );
        }

        if (!entry.exportedId || !entry.title) {
            throw new PlaylistBackupError(
                'Backup contains a playlist entry without required metadata.'
            );
        }

        if (!hasValidBackupEntryData(entry)) {
            throw new PlaylistBackupError(
                'Backup contains incomplete user state or invalid playlist data.'
            );
        }

        switch (entry.portalType) {
            case 'm3u':
                if (!entry.source?.rawM3u) {
                    throw new PlaylistBackupError(
                        `M3U backup "${entry.title}" is missing raw playlist data.`
                    );
                }
                break;
            case 'xtream':
                if (
                    !entry.connection?.serverUrl ||
                    !entry.connection?.username
                ) {
                    throw new PlaylistBackupError(
                        `Xtream backup "${entry.title}" is missing connection metadata.`
                    );
                }

                if (
                    entry.xtreamContentTypes !== undefined &&
                    (!Array.isArray(entry.xtreamContentTypes) ||
                        entry.xtreamContentTypes.some(
                            (type) => !XTREAM_CONTENT_TYPES.includes(type)
                        ))
                ) {
                    throw new PlaylistBackupError(
                        'Xtream backup has invalid content selection.'
                    );
                }

                if (
                    entry.connection.backupServerUrls !== undefined &&
                    (!Array.isArray(entry.connection.backupServerUrls) ||
                        entry.connection.backupServerUrls.some(
                            (url) => typeof url !== 'string'
                        ))
                ) {
                    throw new PlaylistBackupError(
                        'Xtream backup has invalid backup addresses.'
                    );
                }

                // Restore treats the backup's user state as authoritative and
                // replaces the existing state with it. Every v1 export writes
                // all four collections, so a missing one signals a damaged or
                // hand-edited file — reject it instead of wiping user data
                // with normalized empty arrays.
                if (
                    !Array.isArray(entry.userState?.hiddenCategories) ||
                    !Array.isArray(entry.userState?.favorites) ||
                    !Array.isArray(entry.userState?.recentlyViewed) ||
                    !Array.isArray(entry.userState?.playbackPositions)
                ) {
                    throw new PlaylistBackupError(
                        `Xtream backup "${entry.title}" has incomplete user state.`
                    );
                }

                // Absent in archives written before multi-source existed, so
                // its absence is not damage — only a wrong type is.
                if (
                    entry.userState.sourcePins !== undefined &&
                    !Array.isArray(entry.userState.sourcePins)
                ) {
                    throw new PlaylistBackupError(
                        `Xtream backup "${entry.title}" has incomplete user state.`
                    );
                }
                break;
            case 'stalker':
                if (
                    !entry.connection?.portalUrl ||
                    !entry.connection?.macAddress
                ) {
                    throw new PlaylistBackupError(
                        `Stalker backup "${entry.title}" is missing connection metadata.`
                    );
                }
                break;
            default:
                throw new PlaylistBackupError(
                    `Unsupported backup playlist type: ${(entry as { portalType?: string }).portalType ?? 'unknown'}`
                );
        }
    }

    private async buildExistingFingerprintMap(
        playlists: Playlist[]
    ): Promise<Map<string, Playlist>> {
        const map = new Map<string, Playlist>();

        for (const playlist of playlists) {
            const portalType = this.getPlaylistPortalType(playlist);

            if (portalType === 'm3u' && !playlist.url) {
                const rawM3u = await firstValueFrom(
                    this.playlistsService.getRawPlaylistById(playlist._id)
                );
                map.set(this.buildM3uRawFingerprint(rawM3u), playlist);
                continue;
            }

            map.set(this.getPlaylistFingerprint(playlist), playlist);
        }

        return map;
    }

    private getPlaylistFingerprint(playlist: Playlist): string {
        const portalType = this.getPlaylistPortalType(playlist);

        switch (portalType) {
            case 'xtream':
                return [
                    'xtream',
                    this.normalizeUrlIdentity(playlist.serverUrl ?? ''),
                    this.normalizeIdentityValue(playlist.username ?? ''),
                ].join('|');
            case 'stalker':
                return [
                    'stalker',
                    this.normalizeUrlIdentity(
                        playlist.portalUrl ?? playlist.url ?? ''
                    ),
                    this.normalizeIdentityValue(
                        playlist.macAddress ?? '',
                        true
                    ),
                ].join('|');
            case 'm3u':
            default:
                if (playlist.url) {
                    return this.buildM3uUrlFingerprint(playlist.url);
                }

                throw new PlaylistBackupError(
                    `Unable to fingerprint M3U playlist "${playlist.title}".`
                );
        }
    }

    private getEntryFingerprint(entry: PlaylistBackupEntry): string {
        switch (entry.portalType) {
            case 'xtream':
                return [
                    'xtream',
                    this.normalizeUrlIdentity(entry.connection.serverUrl),
                    this.normalizeIdentityValue(entry.connection.username),
                ].join('|');
            case 'stalker':
                return [
                    'stalker',
                    this.normalizeUrlIdentity(entry.connection.portalUrl),
                    this.normalizeIdentityValue(
                        entry.connection.macAddress,
                        true
                    ),
                ].join('|');
            case 'm3u':
            default:
                if (entry.source.url) {
                    return this.buildM3uUrlFingerprint(entry.source.url);
                }

                return this.buildM3uRawFingerprint(entry.source.rawM3u);
        }
    }

    private buildM3uUrlFingerprint(url: string): string {
        return ['m3u', 'url', this.normalizeUrlIdentity(url)].join('|');
    }

    private buildM3uRawFingerprint(rawM3u: string): string {
        return [
            'm3u',
            'raw',
            this.hashString(this.canonicalizeM3u(rawM3u)),
        ].join('|');
    }

    private resolveTargetPlaylistId(
        entry: PlaylistBackupEntry,
        matchedId: string | undefined,
        existingIds: Set<string>
    ): string {
        if (matchedId) {
            return matchedId;
        }

        if (entry.exportedId && !existingIds.has(entry.exportedId)) {
            return entry.exportedId;
        }

        let nextId = createRandomId();

        while (existingIds.has(nextId)) {
            nextId = createRandomId();
        }

        return nextId;
    }

    private async buildImportedPlaylist(
        entry: PlaylistBackupEntry,
        playlistId: string,
        existing: Playlist | null
    ): Promise<Playlist> {
        switch (entry.portalType) {
            case 'xtream':
                return this.buildImportedXtreamPlaylist(
                    entry,
                    playlistId,
                    existing
                );
            case 'stalker':
                return this.buildImportedStalkerPlaylist(
                    entry,
                    playlistId,
                    existing
                );
            case 'm3u':
            default:
                return this.buildImportedM3uPlaylist(
                    entry,
                    playlistId,
                    existing
                );
        }
    }

    private async buildImportedM3uPlaylist(
        entry: M3uPlaylistBackupEntry,
        playlistId: string,
        existing: Playlist | null
    ): Promise<Playlist> {
        const parsedPlaylist =
            await this.playlistsService.handlePlaylistParsing(
                'TEXT',
                entry.source.rawM3u,
                entry.title
            );
        const autoImportEpg = entry.autoImportEpg ?? existing?.autoImportEpg;
        const now = new Date().toISOString();

        return {
            ...existing,
            ...parsedPlaylist,
            ...resolvePlaylistEpgSourceState({
                autoImportEpg,
                detectedEpgUrls: parsedPlaylist.detectedEpgUrls,
                enabledEpgUrls:
                    entry.epgUrls ??
                    parsedPlaylist.epgUrls ??
                    (entry.manualEpgUrls === undefined &&
                    entry.disabledEpgUrls === undefined
                        ? existing?.epgUrls
                        : undefined),
                manualEpgUrls:
                    entry.manualEpgUrls ??
                    existing?.manualEpgUrls ??
                    parsedPlaylist.manualEpgUrls,
                disabledEpgUrls:
                    entry.disabledEpgUrls ??
                    existing?.disabledEpgUrls ??
                    parsedPlaylist.disabledEpgUrls,
            }),
            ...(autoImportEpg !== undefined ? { autoImportEpg } : {}),
            _id: playlistId,
            title: entry.title,
            filename: entry.title,
            importDate: existing?.importDate ?? now,
            lastUsage: existing?.lastUsage ?? now,
            autoRefresh: entry.autoRefresh,
            position: entry.position,
            favorites: this.uniqueStrings(entry.userState.favorites),
            recentlyViewed: entry.userState.recentlyViewed.map((item) =>
                this.normalizeM3uRecentlyViewedItem(item)
            ),
            hiddenGroupTitles: [...new Set(entry.userState.hiddenGroupTitles)],
            ...(entry.source.url
                ? { url: entry.source.url }
                : { url: undefined }),
            ...(entry.source.userAgent
                ? { userAgent: entry.source.userAgent }
                : { userAgent: undefined }),
            ...(entry.source.referrer
                ? { referrer: entry.source.referrer }
                : { referrer: undefined }),
            ...(entry.source.origin
                ? { origin: entry.source.origin }
                : { origin: undefined }),
            filePath: undefined,
        };
    }

    private buildImportedXtreamPlaylist(
        entry: XtreamPlaylistBackupEntry,
        playlistId: string,
        existing: Playlist | null
    ): Playlist {
        const now = new Date().toISOString();

        return {
            ...existing,
            _id: playlistId,
            title: entry.title,
            filename: entry.title,
            count: existing?.count ?? 0,
            importDate: existing?.importDate ?? now,
            lastUsage: existing?.lastUsage ?? now,
            autoRefresh: entry.autoRefresh,
            position: entry.position,
            serverUrl: entry.connection.serverUrl,
            // An archive written before backups keeps the account's own.
            ...(entry.connection.backupServerUrls === undefined
                ? {}
                : {
                      backupServerUrls: xtreamServerCandidates(
                          entry.connection.serverUrl,
                          entry.connection.backupServerUrls
                      ).slice(1),
                  }),
            xtreamContentTypes:
                entry.xtreamContentTypes === undefined
                    ? undefined
                    : normalizeXtreamContentTypes(entry.xtreamContentTypes),
            username: entry.connection.username,
            password: entry.connection.password,
            favorites: [],
            recentlyViewed: [],
        };
    }

    private buildImportedStalkerPlaylist(
        entry: StalkerPlaylistBackupEntry,
        playlistId: string,
        existing: Playlist | null
    ): Playlist {
        const now = new Date().toISOString();

        return {
            ...existing,
            _id: playlistId,
            title: entry.title,
            filename: entry.title,
            count: existing?.count ?? 0,
            importDate: existing?.importDate ?? now,
            lastUsage: existing?.lastUsage ?? now,
            autoRefresh: entry.autoRefresh,
            position: entry.position,
            portalUrl: entry.connection.portalUrl,
            url: entry.connection.portalUrl,
            macAddress: entry.connection.macAddress,
            username: entry.connection.username,
            password: entry.connection.password,
            userAgent: entry.connection.userAgent,
            referrer: entry.connection.referrer,
            origin: entry.connection.origin,
            isFullStalkerPortal: entry.connection.isFullStalkerPortal,
            favorites: entry.userState.favorites.map((item) => ({ ...item })),
            recentlyViewed: entry.userState.recentlyViewed.map((item) => ({
                ...item,
            })),
            stalkerSerialNumber: entry.connection.stalkerSerialNumber,
            stalkerDeviceId1: entry.connection.stalkerDeviceId1,
            stalkerDeviceId2: entry.connection.stalkerDeviceId2,
            stalkerSignature1: entry.connection.stalkerSignature1,
            stalkerSignature2: entry.connection.stalkerSignature2,
            stalkerToken: undefined,
            stalkerAccountInfo: undefined,
        };
    }

    private async restoreSettings(
        settings: PlaylistBackupSettings | undefined
    ): Promise<void> {
        if (!settings?.epgUrls) {
            return;
        }

        const existingSettings = this.settingsStore.getSettings();
        // Every other setting, checked before the one write.
        const restored = await restorableSettings(
            settings.values,
            existingSettings
        );
        const mergedEpgUrls = this.mergeUrls(
            settings.epgUrls,
            existingSettings.epgUrl ?? []
        );

        await this.settingsStore.updateSettings({
            ...restored,
            epgUrl: mergedEpgUrls,
        });
        await mirrorRestoredSettings(restored, this.settingsStore);
    }

    private async restoreXtreamEntry(
        playlistId: string,
        entry: XtreamPlaylistBackupEntry
    ): Promise<void> {
        // Backup files are user-supplied JSON; normalization drops user-state
        // entries without a usable numeric xtreamId (e.g. hiddenCategories
        // exported by builds affected by issue #1017) so they cannot match
        // arbitrary categories during restore.
        const restoreState: XtreamPendingRestoreState =
            normalizeXtreamPendingRestoreState(entry.userState);
        // A deliberate re-import is a fresh user action. Do not accept an archive's
        // internal receipt or confuse it with a retry of an older parked import.
        restoreState.favoritesRestoreId = createRandomId();
        delete restoreState.preservePlaybackPositions;
        delete restoreState.catalogSnapshot;

        // Preserve an older unfinished import before parking the incoming backup.
        // Canonical favorites are additive; legacy-only ones need the same protection.
        const sqlite = this.runtime.supportsXtreamSqliteDataSource;
        const previous = this.pendingRestoreService.getOrThrow(playlistId);
        if (previous && sqlite) {
            // An unsupported restore must leave the older pending state intact.
            this.playbackPositionService.assertSupportsAtomicReplacement();
            await this.databaseService.restoreXtreamFavoriteSnapshots(
                playlistId,
                previous.favorites,
                previous.favoritesRestoreId
            );
        }
        const restoreSnapshot = this.pendingRestoreService.set(
            playlistId,
            restoreState
        );
        if (!restoreSnapshot) {
            throw new PlaylistBackupError(
                `Parking pending restore state for "${playlistId}" failed.`
            );
        }

        // Browser storage has no catalog cache to wait for: apply at once.
        if (sqlite) {
            // With no older pending state, park the archive before failing preflight.
            if (!previous) {
                this.playbackPositionService.assertSupportsAtomicReplacement();
            }
            await (
                await import('./xtream-catalog-history-recovery')
            ).clearCatalogHistoryRecovery(this.databaseService, playlistId);
            await (
                await import('./xtream-explicit-category-visibility')
            ).clearExplicitCatalogVisibility(this.databaseService, playlistId);
            await this.databaseService.restoreXtreamFavoriteSnapshots(
                playlistId,
                restoreState.favorites,
                restoreState.favoritesRestoreId
            );
            if (
                !(await this.hasCompletedOfflineCache(
                    playlistId,
                    entry.xtreamContentTypes
                ))
            )
                return;
        }

        const restoreResult = await this.pendingRestoreService.applyAndConsume(
            playlistId,
            restoreSnapshot,
            async (state) =>
                sqlite
                    ? this.applyXtreamRestoreState(
                          playlistId,
                          state,
                          entry.xtreamContentTypes
                      )
                    : this.pwaXtream.restore(playlistId, state, entry)
        );
        if (restoreResult !== 'consumed') {
            throw new PlaylistBackupError(
                `Clearing pending restore state for "${playlistId}" failed.`
            );
        }
    }

    private async hasCompletedOfflineCache(
        playlistId: string,
        selected?: XtreamContentType[]
    ): Promise<boolean> {
        const checks = await Promise.all(
            normalizeXtreamContentTypes(selected).map(async (type) => {
                const [status, categories, content] = await Promise.all([
                    this.databaseService.getXtreamImportStatus(
                        playlistId,
                        type
                    ),
                    this.databaseService.hasXtreamCategories(
                        playlistId,
                        type === 'movie' ? 'movies' : type
                    ),
                    this.databaseService.hasXtreamContent(playlistId, type),
                ]);
                return status === 'completed' && categories && content;
            })
        );
        return checks.every(Boolean);
    }

    private async applyXtreamRestoreState(
        playlistId: string,
        state: XtreamPendingRestoreState,
        selected?: XtreamContentType[]
    ): Promise<void> {
        this.playbackPositionService.assertSupportsAtomicReplacement();
        const archiveHistory = state.recentlyViewed;
        const archiveVisibility = state.hiddenCategories;
        const { resolveAvailableCatalogs } =
            await import('./xtream-catalog-availability');
        const available = await resolveAvailableCatalogs(
            this.databaseService,
            playlistId,
            normalizeXtreamContentTypes(selected)
        );
        const prepared = this.deferredRestore.prepare(
            playlistId,
            state,
            available
        );
        const {
            completeExplicitCatalogHistoryRestore,
            explicitCatalogHistoryForReplay,
        } = await import('./xtream-catalog-history-recovery');
        state = prepared.state;
        const { explicitCategoryVisibilityForReplay } =
            await import('./xtream-explicit-category-visibility');
        const appliedCategories = await this.restoreXtreamCategoryVisibility(
            playlistId,
            explicitCategoryVisibilityForReplay(
                prepared.snapshot,
                archiveVisibility
            )
        );
        await this.databaseService.restoreXtreamFavoriteSnapshots(
            playlistId,
            state.favorites,
            state.favoritesRestoreId
        );
        const restored = await this.databaseService.restoreXtreamUserData(
            playlistId,
            [],
            explicitCatalogHistoryForReplay(prepared.snapshot, archiveHistory)
        );

        await this.playbackPositionService.replaceAllPlaybackPositions(
            playlistId,
            state.playbackPositions
        );

        // Present-but-empty is an answer, like the positions cleared above: a
        // backup that holds no pin for this playlist means the user had none,
        // so leaving the current ones would resurrect preferences the archive
        // deliberately does not contain. Absent (an older archive) means "no
        // opinion", and those are left alone.
        // ONE call, not a clear followed by writes. Split up, a write that
        // fails partway leaves the previous pins already deleted and only part
        // of the archive applied — a state belonging to neither, reported as a
        // failure the user has no way to undo. The match key identifies the
        // film and survives untouched; only the playlist has a new id here.
        if (state.sourcePins) {
            const replaced = await this.vodSourcePinService.replaceForPlaylist(
                playlistId,
                state.sourcePins.map((pin) => ({
                    matchKey: pin.matchKey,
                    playlistId,
                    contentId: pin.contentId,
                    portalType: 'xtream' as const,
                    ...(pin.updatedAt ? { updatedAt: pin.updatedAt } : {}),
                }))
            );

            // Reported rather than thrown, so ignoring it would drop every
            // preference while the summary claims the import succeeded.
            if (!replaced) {
                throw new PlaylistBackupError(
                    `Restoring the pinned sources for "${playlistId}" failed.`
                );
            }
        }
        await completeExplicitCatalogHistoryRestore(
            this.databaseService,
            this.deferredRestore,
            playlistId,
            prepared.snapshot,
            available,
            restored,
            appliedCategories
        );
    }

    private async restoreXtreamCategoryVisibility(
        playlistId: string,
        hiddenCategories: XtreamBackupHiddenCategory[]
    ): Promise<XtreamBackupHiddenCategory[]> {
        const categoriesByType = await Promise.all([
            this.databaseService.getAllXtreamCategories(playlistId, 'live'),
            this.databaseService.getAllXtreamCategories(playlistId, 'movies'),
            this.databaseService.getAllXtreamCategories(playlistId, 'series'),
        ]);

        const applied: XtreamBackupHiddenCategory[] = [];
        for (const categories of categoriesByType) {
            if (categories.length === 0) {
                continue;
            }

            const reset = await this.databaseService.updateCategoryVisibility(
                categories.map((category) => category.id),
                false
            );
            if (!reset) {
                throw new PlaylistBackupError(
                    'Restoring category visibility failed.'
                );
            }

            const hiddenCategoryIds = categories
                .filter((category) =>
                    hiddenCategories.some(
                        (hiddenCategory) =>
                            hiddenCategory.categoryType === category.type &&
                            hiddenCategory.xtreamId === category.xtream_id
                    )
                )
                .map((category) => category.id);

            if (hiddenCategoryIds.length > 0) {
                const hidden =
                    await this.databaseService.updateCategoryVisibility(
                        hiddenCategoryIds,
                        true
                    );
                if (!hidden) {
                    throw new PlaylistBackupError(
                        'Restoring hidden categories failed.'
                    );
                }
            }
            applied.push(
                ...categories.map((row) => ({
                    categoryType: row.type,
                    xtreamId: row.xtream_id,
                }))
            );
        }
        return applied;
    }

    private mapHiddenCategories(
        categories: Array<{
            hidden: boolean;
            xtream_id: number;
            type: XtreamBackupCategoryType;
        }>,
        categoryType: XtreamBackupCategoryType
    ): XtreamPendingRestoreState['hiddenCategories'] {
        return categories
            .filter((category) => category.hidden)
            .map((category) => ({
                categoryType,
                xtreamId: category.xtream_id,
            }));
    }

    private getPlaylistPortalType(playlist: Playlist): PlaylistPortalType {
        if (playlist.serverUrl && playlist.username) {
            return 'xtream';
        }

        if (playlist.macAddress && (playlist.portalUrl || playlist.url)) {
            return 'stalker';
        }

        return 'm3u';
    }

    private resolveM3uSourceKind(playlist: Playlist): 'url' | 'file' | 'text' {
        if (playlist.url) {
            return 'url';
        }

        if (playlist.filePath) {
            return 'file';
        }

        return 'text';
    }

    private extractStalkerItems(items: unknown): StalkerPortalItem[] {
        if (!Array.isArray(items)) {
            return [];
        }

        return items.filter(
            (item): item is StalkerPortalItem =>
                !!item && typeof item === 'object' && !Array.isArray(item)
        );
    }

    private normalizeM3uRecentlyViewedItem(
        item: M3uRecentlyViewedItem
    ): M3uRecentlyViewedItem {
        return {
            ...item,
            source: 'm3u',
            id: String(item.id ?? item.url),
            url: String(item.url),
            title: String(item.title ?? ''),
            category_id: 'live',
            added_at: item.added_at ?? new Date().toISOString(),
        };
    }

    private normalizeSettingsUrls(urls: string[]): string[] {
        return this.uniqueStrings(
            urls
                .map((url) => String(url ?? '').trim())
                .filter((url) => url.length > 0)
        );
    }

    private mergeUrls(primary: string[], secondary: string[]): string[] {
        const merged = new Map<string, string>();

        for (const url of [...primary, ...secondary]) {
            const normalized = this.normalizeUrlIdentity(url);

            if (!normalized || merged.has(normalized)) {
                continue;
            }

            merged.set(normalized, url.trim());
        }

        return [...merged.values()];
    }

    private uniqueStrings(values: string[]): string[] {
        const seen = new Set<string>();
        const result: string[] = [];

        for (const value of values) {
            const normalized = value.trim();

            if (!normalized || seen.has(normalized)) {
                continue;
            }

            seen.add(normalized);
            result.push(normalized);
        }

        return result;
    }

    private normalizeUrlIdentity(value: string): string {
        const trimmed = value.trim();

        if (!trimmed) {
            return '';
        }

        try {
            const url = new URL(trimmed);
            const pathname =
                url.pathname === '/'
                    ? '/'
                    : url.pathname.replace(/\/+$/, '') || '/';

            return `${url.protocol.toLowerCase()}//${url.host.toLowerCase()}${pathname}${url.search}${url.hash}`;
        } catch {
            return trimmed.toLowerCase();
        }
    }

    private normalizeIdentityValue(value: string, toLowerCase = false): string {
        const trimmed = value.trim();
        return toLowerCase ? trimmed.toLowerCase() : trimmed;
    }

    private canonicalizeM3u(rawM3u: string): string {
        return rawM3u.replace(/\r\n?/g, '\n').trim();
    }

    private hashString(value: string): string {
        let hash = 0x811c9dc5;

        for (let index = 0; index < value.length; index += 1) {
            hash ^= value.charCodeAt(index);
            hash = Math.imul(hash, 0x01000193);
        }

        return (hash >>> 0).toString(16);
    }

    private getErrorMessage(error: unknown): string {
        return error instanceof Error ? error.message : String(error);
    }
}
