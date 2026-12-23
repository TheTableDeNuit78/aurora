import {
    isM3uRecentlyViewedItem,
    normalizeXtreamContentTypes,
    type M3uPlaylistBackupEntry,
    type PlaybackPositionData,
    type Playlist,
    type PlaylistBackupPortalType,
    type StalkerPlaylistBackupEntry,
    type StalkerPortalItem,
    type XtreamPlaylistBackupEntry,
} from '@iptvnator/shared/interfaces';

/**
 * An account as the backup file writes it, from the account alone. Out of
 * `playlist-backup.service.ts` (the mobile app, 4.2): the export of this
 * device and the accounts the phone reads in Firebase give the same entry.
 */
export function backupPortalType(playlist: Playlist): PlaylistBackupPortalType {
    if (playlist.serverUrl && playlist.username) {
        return 'xtream';
    }

    if (playlist.macAddress && (playlist.portalUrl || playlist.url)) {
        return 'stalker';
    }

    return 'm3u';
}

/** Its user state is left empty: it lives outside the account. */
export function xtreamBackupEntry(
    playlist: Playlist
): XtreamPlaylistBackupEntry {
    return {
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
}

export function stalkerBackupEntry(
    playlist: Playlist,
    playbackPositions: PlaybackPositionData[]
): StalkerPlaylistBackupEntry {
    return {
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
            ...(playlist.userAgent ? { userAgent: playlist.userAgent } : {}),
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
            playbackPositions,
            favorites: stalkerItems(playlist.favorites),
            recentlyViewed: stalkerItems(playlist.recentlyViewed),
        },
    };
}

export function m3uBackupEntry(
    playlist: Playlist,
    rawM3u: string
): M3uPlaylistBackupEntry {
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
        epgUrls: uniqueStrings(playlist.epgUrls ?? []),
        manualEpgUrls: uniqueStrings(playlist.manualEpgUrls ?? []),
        disabledEpgUrls: uniqueStrings(playlist.disabledEpgUrls ?? []),
        position: playlist.position,
        source: {
            kind: m3uSourceKind(playlist),
            rawM3u,
            ...(playlist.url ? { url: playlist.url } : {}),
            ...(playlist.userAgent ? { userAgent: playlist.userAgent } : {}),
            ...(playlist.referrer ? { referrer: playlist.referrer } : {}),
            ...(playlist.origin ? { origin: playlist.origin } : {}),
            ...(playlist.filePath ? { filePathHint: playlist.filePath } : {}),
        },
        userState: {
            favorites: uniqueStrings(favorites),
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

/** The whole text of an M3U list, from the lines kept of each channel. */
export function rawM3uOf(playlist: Pick<Playlist, 'playlist'>): string {
    return (
        `${playlist.playlist?.header?.raw ?? ''}` +
        '\n' +
        (playlist.playlist?.items ?? [])
            .map((item: { raw?: string }) => item.raw)
            .join('\n')
    );
}

/** Trimmed, the empty ones out, each once, in order. */
export function uniqueStrings(values: string[]): string[] {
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

function m3uSourceKind(playlist: Playlist): 'url' | 'file' | 'text' {
    if (playlist.url) {
        return 'url';
    }

    if (playlist.filePath) {
        return 'file';
    }

    return 'text';
}

function stalkerItems(items: unknown): StalkerPortalItem[] {
    if (!Array.isArray(items)) {
        return [];
    }

    return items.filter(
        (item): item is StalkerPortalItem =>
            !!item && typeof item === 'object' && !Array.isArray(item)
    );
}
