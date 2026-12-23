import type {
    ElectronBridgeApi,
    ElectronBridgeDbOperationEvent,
} from './electron-api.interface';

/**
 * What the page of the phone's app says to the worker of its database (4.12,
 * `apps/electron-backend/build-phone-worker.js`), and what it hears back: the
 * PC's own requests, by their names there, with the same arguments.
 */
export interface PhoneDatabaseQuestion {
    readonly id: number;
    readonly channel: string;
    readonly args: readonly unknown[];
}

export type PhoneDatabaseMessage =
    | { readonly id: number; readonly result: unknown }
    | {
          readonly id: number;
          readonly error: { readonly name: string; readonly message: string };
      }
    /** How a long operation goes on, for whoever listens. */
    | { readonly event: ElectronBridgeDbOperationEvent };

/**
 * `dbGetContent` asks for `DB_GET_CONTENT`: the rule of every database name of
 * the PC's bridge (`main.preload.spec.ts` holds them to it).
 */
export function databaseChannel(method: string): string {
    return method.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase();
}

/**
 * All that this worker answers: what the PC's handlers in it do, but a repair
 * of the PC app's past, and the programmes, kept in another file there
 * (`phone-worker.spec.ts` holds the list to them).
 */
export const PHONE_DATABASE_REQUESTS = [
    'dbAddFavorite',
    'dbAddRecentItem',
    'dbCancelOperation',
    'dbCheckXtreamCatalogConnection',
    'dbClearPlaybackPosition',
    'dbClearPlaybackPositionsBatch',
    'dbClearPlaylistRecentItems',
    'dbClearRecentlyViewed',
    'dbClearXtreamImportCache',
    'dbCountContentByType',
    'dbCreatePlaylist',
    'dbDeleteAllPlaylists',
    'dbDeletePlaylist',
    'dbDeleteXtreamContent',
    'dbGetAllCategories',
    'dbGetAllGlobalFavorites',
    'dbGetAllPlaybackPositions',
    'dbGetAppPlaylist',
    'dbGetAppPlaylistFavoriteChannels',
    'dbGetAppPlaylistMetas',
    'dbGetAppPlaylists',
    'dbGetAppState',
    'dbGetCategories',
    'dbGetContent',
    'dbGetContentByXtreamId',
    'dbGetContentByXtreamIds',
    'dbGetFavorites',
    'dbGetFavoritesForBackup',
    'dbGetGlobalRecentlyAdded',
    'dbGetPlaybackPosition',
    'dbGetPlaylist',
    'dbGetRecentItems',
    'dbGetRecentPlaybackPositions',
    'dbGetRecentlyViewed',
    'dbGetSeriesPlaybackPositions',
    'dbGetXtreamDetailAnswers',
    'dbHasCategories',
    'dbHasContent',
    'dbIsFavorite',
    'dbKeepXtreamDetailAnswer',
    'dbMigrateAppPlaylists',
    'dbRemoveFavorite',
    'dbRemoveRecentItem',
    'dbRemoveRecentItemsBatch',
    'dbReorderGlobalFavorites',
    'dbReplaceAllPlaybackPositions',
    'dbRestoreXtreamFavorites',
    'dbRestoreXtreamUserData',
    'dbSaveCategories',
    'dbSaveContent',
    'dbSavePlaybackPosition',
    'dbSavePlaybackPositionsBatch',
    'dbSearchContent',
    'dbSetAppState',
    'dbSetContentMetadataIfMissing',
    'dbSetPlaylistServerTimezone',
    'dbTitlesToldApartByCountry',
    'dbUpdateCategoryVisibility',
    'dbUpdatePlaylist',
    'dbUpsertAppPlaylist',
    'dbUpsertAppPlaylists',
] as const satisfies readonly (keyof ElectronBridgeApi)[];
