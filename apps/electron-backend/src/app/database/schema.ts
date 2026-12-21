/**
 * Database schema re-export from shared library
 * This file maintains backwards compatibility for existing imports
 */

export {
    // Tables
    playlists,
    categories,
    content,
    recentlyViewed,
    favorites,
    epgChannels,
    epgChannelSources,
    epgChannelMappings,
    epgPrograms,
    playbackPositions,
    downloads,
    downloadArchiveFinalizations,
    recordings,
    appState,
    // Types
    type Playlist,
    type NewPlaylist,
    type Download,
} from '@iptvnator/shared/database';
