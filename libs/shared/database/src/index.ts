/**
 * Shared Database module for IPTVnator
 * Provides Drizzle ORM schema and connection utilities for SQLite database
 * Used by both electron-backend (read-write) and agent-backend (read-only)
 */

export * from './lib/schema';
export * from './lib/connection';
export * from './lib/path-utils';
export * from './lib/connection-observer';
export * from './lib/database-file-guard';
export * from './lib/schema-generation';
export * from './lib/database-update-copy';
export * from './lib/database-recovery';
export * from './lib/database-check';
export * from './lib/app-playlist';
export * from './lib/backup-outbox';
export * from './lib/backup-items';
export * from './lib/backup-restore-items';
export * from './lib/backup-read-back';
export * from './lib/backup-settings';
export { CONTENT_TITLE_INDEX_IS_WHOLE_SQL } from './lib/content-title-fold';
export * from './lib/heard-french-store';
export * from './lib/heard-french-kept';
export * from './lib/heard-french-tracks';
export { heardStaysHere, readHeardTitles } from './lib/backup-kind-heard';
export * from './lib/backup-kind-heard-link';
export * from './lib/heard-read-back';
export * from './lib/backup-lists';
export * from './lib/playback-cuts-file';
export {
    DOWNLOAD_PLACE_PREFIX,
    giveBackAccountPlaces,
    markPlacesGivenBack,
} from './lib/download-places';
