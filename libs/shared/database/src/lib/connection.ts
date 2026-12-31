import {
    DOWNLOADS_TABLE_SQL,
    DOWNLOADS_INDEX_STATEMENTS,
    ensureDownloadsCatchupSchema,
} from './download-schema';
import {
    ensurePlaylistsPayloadLast,
    playlistsTableSql,
} from './playlists-table';
import {
    ensureDurableFavorites,
    favoritesTableSql,
    FAVORITES_RECEIPT_CLEANUP_TRIGGER,
} from './favorites-table';
import { xtreamCacheUniqueIndexesExist } from './xtream-cache-unique-indexes';
import { ensureBackupOutbox } from './backup-outbox';
import {
    ensureHeardFrenchTable,
    HEARD_FRENCH_TABLE_SQL,
    tidyHeardFrenchRows,
} from './heard-french-store';
import {
    ensureHeardFrenchKept,
    HEARD_FRENCH_LINK_TABLE_SQL,
    refreshTakenBackHeardFrench,
} from './heard-french-kept';
import { HEARD_FRENCH_TRACKS_TABLE_SQL } from './heard-french-tracks';
import {
    CONTENT_TITLE_FOLDED_SOURCE,
    CONTENT_TITLE_FOLDED_VIEW_SQL,
    contentTitleFtsDeleteTrigger,
    contentTitleFtsInsertTrigger,
    contentTitleFtsReadsFoldedTitles,
    contentTitleFtsUpdateTrigger,
    contentTitleIndexFoldIsCurrent,
} from './content-title-fold';
/**
 * Database connection and initialization for IPTVnator
 * Uses Drizzle ORM with better-sqlite3
 * Stores database file under ~/.iptvnator/databases/ by default.
 * E2E tests can override the root with IPTVNATOR_E2E_DATA_DIR.
 *
 * Provides two connection modes:
 * - Full access (for electron-backend): creates tables, read-write
 * - Read-only access (for agent-backend): no table creation, read-only queries
 */

import Database from 'better-sqlite3';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import {
    redactSensitiveData,
    summarizeSqlStatementForTrace,
} from '@iptvnator/shared/logging';
import * as schema from './schema';
import { getIptvnatorDatabasePath } from './path-utils';
import { notifyDatabaseConnectionOpened } from './connection-observer';
import type { DatabaseSetAside } from './database-file-guard';
import { databaseCheckBeforeOpen } from './database-check';
import {
    openGuardedDatabase,
    type GuardedDatabase,
} from './database-open-guard';
import {
    copyBeforeUpdate,
    restorableUpdateCopy,
    restoreFromUpdateCopy,
} from './database-update-copy';
import {
    DatabaseTooRecentError,
    markSchemaGeneration,
    tooRecentDatabaseHandler,
} from './schema-generation';
import {
    everyStepPasses,
    noteSchemaStepFailed,
    setUpSchemaUnlessWhole,
} from './schema-whole';

export type DatabaseInstance = BetterSQLite3Database<typeof schema>;

const TRACE_ENV_TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);

let db: DatabaseInstance | null = null;
let sqlite: Database.Database | null = null;
let initPromise: Promise<DatabaseInstance> | null = null;
let setAsideAtOpen: DatabaseSetAside | null = null;

/**
 * 4-24: where this run's open set the base aside (unreadable, or its schema
 * would not set up) before starting a fresh one, or `null`.
 */
export function databaseSetAsideAtOpen(): DatabaseSetAside | null {
    return setAsideAtOpen;
}

const XTREAM_ADDED_EPOCH_MILLISECONDS_THRESHOLD = 10_000_000_000;
const XTREAM_ADDED_EPOCH_SECONDS_MIGRATION_KEY =
    'migration:xtream-content-added-epoch-seconds:v1';
const CONTENT_TITLE_FTS_MIGRATION_KEY =
    'migration:content-title-fts-trigram:v1';
const CONTENT_TITLE_FTS_DIACRITICS_MIGRATION_KEY =
    'migration:content-title-fts-remove-diacritics:v1';
const EPG_PROGRAM_SOURCE_URL_BACKFILL_MIGRATION_KEY =
    'migration:epg-program-source-url-backfill:v1';
const TMDB_SEARCH_LOOKUP_V2_CACHE_CLEANUP_MIGRATION_KEY =
    'migration:tmdb-search-lookup-v2-cache-cleanup:v1';
const TMDB_SEARCH_LOOKUP_V3_CACHE_CLEANUP_MIGRATION_KEY =
    'migration:tmdb-search-lookup-v3-cache-cleanup:v1';
const TMDB_SEARCH_LOOKUP_V4_CACHE_CLEANUP_MIGRATION_KEY =
    'migration:tmdb-search-lookup-v4-cache-cleanup:v1';
const EPG_PROGRAM_SOURCE_URL_BACKFILL_BATCH_SIZE = 50_000;

function readTraceFlag(name: string): boolean {
    const value = process.env[name]?.trim().toLowerCase();
    return value ? TRACE_ENV_TRUE_VALUES.has(value) : false;
}

function isSqlTraceEnabled(): boolean {
    return (
        readTraceFlag('IPTVNATOR_TRACE_STARTUP') ||
        readTraceFlag('IPTVNATOR_TRACE_DB') ||
        readTraceFlag('IPTVNATOR_TRACE_SQL')
    );
}

function traceSql(scope: string, message: string, payload?: unknown): void {
    if (payload === undefined) {
        console.log(`[IPTVnator Trace][${scope}] ${message}`);
        return;
    }

    console.log(
        `[IPTVnator Trace][${scope}] ${message} ${JSON.stringify(
            redactSensitiveData(payload)
        )}`
    );
}

function traceSqlStatement(sql: unknown): void {
    traceSql('sql-main', 'query', summarizeSqlStatementForTrace(sql));
}

/**
 * 4-24 a2: whether this process opened the base (`initDatabase` resolved, and
 * no `closeDatabase` since) — known without waiting, so a caller that must
 * not run before the open can still start at once once it happened.
 */
export function isDatabaseOpen(): boolean {
    return db !== null;
}

/**
 * Get the database file path
 */
export function getDatabasePath(): string {
    return getIptvnatorDatabasePath();
}

/**
 * SQL statements for creating all tables
 */
const TMDB_METADATA_TABLE_SQL = `CREATE TABLE IF NOT EXISTS tmdb_metadata (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv', 'person')),
      lookup_key TEXT NOT NULL,
      language TEXT NOT NULL,
      tmdb_id INTEGER,
      payload TEXT,
      fetched_at TEXT DEFAULT (datetime('now'))
  )`;
const TMDB_METADATA_INDEX_STATEMENTS = [
    `CREATE UNIQUE INDEX IF NOT EXISTS tmdb_metadata_lookup_unique ON tmdb_metadata(media_type, lookup_key, language)`,
    // 5-LANCEMENT-F4: the cards' names alone, for the first read of every start
    // (`getTmdbCardTitles`, which Home waits behind). It walked the whole table,
    // 155,022 rows for 12,076 names on Hugo's base: 82 to 117 ms on a copy of
    // it, 13 to 20 with this index (22 Dec 2026; 1 MB, made once in 80 ms).
    `CREATE INDEX IF NOT EXISTS tmdb_metadata_card_titles ON tmdb_metadata(language, media_type DESC, lookup_key, payload) WHERE lookup_key >= 'cardTitle:' AND lookup_key < 'cardTitle;' AND payload IS NOT NULL`,
];
// No unique index: re-recording the same channel is a normal workflow, and
// playlist_id carries no FK so recordings survive source deletion.
const RECORDINGS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS recordings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT,
      owner_pid INTEGER,
      status TEXT NOT NULL DEFAULT 'recording' CHECK (status IN ('recording', 'completed', 'interrupted', 'failed')),
      file_path TEXT NOT NULL,
      file_size_bytes INTEGER,
      channel_name TEXT NOT NULL,
      channel_logo_url TEXT,
      playlist_id TEXT,
      playlist_name TEXT,
      source_type TEXT CHECK (source_type IN ('m3u', 'xtream', 'stalker')),
      epg_channel_id TEXT,
      program_title TEXT,
      program_description TEXT,
      program_start TEXT,
      program_stop TEXT,
      programs_json TEXT,
      error_message TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
  )`;
const RECORDINGS_INDEX_STATEMENTS = [
    `CREATE INDEX IF NOT EXISTS recordings_status_idx ON recordings(status)`,
    `CREATE INDEX IF NOT EXISTS recordings_file_path_idx ON recordings(file_path)`,
    `CREATE INDEX IF NOT EXISTS recordings_playlist_idx ON recordings(playlist_id)`,
];

/** The update trigger that fires on `id` and `title` only (C158 a). */
const CONTENT_TITLE_FTS_UPDATE_COLUMNS =
    /\bAFTER\s+UPDATE\s+OF\s+id\s*,\s*title\s+ON\s+content\b/i;

/**
 * The guide index reads `id` (its rowid), `title`, `description` and
 * `category`. Its update trigger fired on every UPDATE of `epg_programs`, and
 * each refresh of a guide writes one per programme it already holds: the
 * import's upsert (epg-database.ts) sets `stop`, `description`, `category`,
 * `icon_url`, `rating` and `episode_num` on the past days a feed repeats, so
 * each was deleted then re-inserted in the index with the same words; the
 * source_url backfill did the same, row by row (window 4, 12 Dec 2026, 4-17).
 * The column list alone would not do — the upsert names `description` and
 * `category` in its SET —, so the trigger also asks whether an indexed value
 * really changed (`IS NOT` counts NULL as a value). An existing database keeps
 * the trigger it was created with: `narrowEpgProgramsFtsUpdateTrigger`
 * replaces it there.
 */
const EPG_PROGRAMS_FTS_UPDATE_TRIGGER = `CREATE TRIGGER IF NOT EXISTS epg_programs_au AFTER UPDATE OF id, title, description, category ON epg_programs
      WHEN old.id IS NOT new.id
        OR old.title IS NOT new.title
        OR old.description IS NOT new.description
        OR old.category IS NOT new.category
  BEGIN
      INSERT INTO epg_programs_fts(epg_programs_fts, rowid, title, description, category)
      VALUES ('delete', old.id, old.title, old.description, old.category);
      INSERT INTO epg_programs_fts(rowid, title, description, category)
      VALUES (new.id, new.title, new.description, new.category);
  END`;
const EPG_PROGRAMS_FTS_UPDATE_COLUMNS =
    /\bAFTER\s+UPDATE\s+OF\s+id\s*,\s*title\s*,\s*description\s*,\s*category\s+ON\s+epg_programs\s+WHEN\b/i;

const CREATE_TABLE_STATEMENTS = [
    playlistsTableSql('playlists'),
    `CREATE TABLE IF NOT EXISTS app_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT DEFAULT (datetime('now'))
  )`,
    `CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      playlist_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('live', 'movies', 'series')),
      xtream_id INTEGER NOT NULL,
      hidden INTEGER DEFAULT 0,
      locked INTEGER DEFAULT 0,
      UNIQUE(playlist_id, type, xtream_id),
      FOREIGN KEY (playlist_id) REFERENCES playlists (id) ON DELETE CASCADE
  )`,
    `CREATE TABLE IF NOT EXISTS content (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      rating TEXT,
      added TEXT,
      poster_url TEXT,
      backdrop_url TEXT,
      tmdb_id INTEGER,
      release_year INTEGER,
      original_title TEXT,
      epg_channel_id TEXT,
      tv_archive INTEGER,
      tv_archive_duration INTEGER,
      direct_source TEXT,
      xtream_id INTEGER NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('live', 'movie', 'series')),
      UNIQUE(category_id, type, xtream_id),
      FOREIGN KEY (category_id) REFERENCES categories (id) ON DELETE CASCADE
  )`,
    `CREATE TABLE IF NOT EXISTS recently_viewed (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      content_id INTEGER NOT NULL,
      playlist_id TEXT NOT NULL,
      viewed_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (content_id) REFERENCES content (id) ON DELETE CASCADE,
      FOREIGN KEY (playlist_id) REFERENCES playlists (id) ON DELETE CASCADE
  )`,
    favoritesTableSql(),
    FAVORITES_RECEIPT_CLEANUP_TRIGGER,
    // Its rows come in the order of their ids: `ORDER BY id` on one type sorts
    // nothing, which `idx_content_type_added` cannot give (C717).
    `CREATE INDEX IF NOT EXISTS idx_content_type ON content(type)`,
    `CREATE INDEX IF NOT EXISTS idx_categories_playlist ON categories(playlist_id)`,
    `CREATE INDEX IF NOT EXISTS idx_content_title ON content(title)`,
    `CREATE INDEX IF NOT EXISTS idx_content_xtream ON content(xtream_id)`,
    `CREATE INDEX IF NOT EXISTS idx_content_type_added ON content(type, added)`,
    `CREATE INDEX IF NOT EXISTS idx_categories_type ON categories(type)`,
    // Partial covering index for visible categories — supports the dashboard's
    // getGlobalRecentlyAdded plus searchContent when excludeHidden
    // is set. SQLite can satisfy the join (category_id PK lookup) plus the
    // hidden = 0 filter directly from this index without touching the
    // categories row, and hidden categories are absent so they're skipped
    // before any row lookup.
    `CREATE INDEX IF NOT EXISTS idx_categories_visible ON categories(id, playlist_id, type) WHERE hidden = 0`,
    // Trigram FTS index for global Xtream title search. It supports fast
    // contains matches such as "max" -> "beIN MAX" and "Cinemax" without
    // scanning the full content table. It reads the titles folded
    // (`content-title-fold`: « Cœur » as « Coeur »).
    CONTENT_TITLE_FOLDED_VIEW_SQL,
    `CREATE VIRTUAL TABLE IF NOT EXISTS content_title_fts USING fts5(
      title,
      ${CONTENT_TITLE_FOLDED_SOURCE},
      content_rowid='id',
      tokenize='trigram'
  )`,
    contentTitleFtsInsertTrigger(true),
    contentTitleFtsDeleteTrigger(true),
    contentTitleFtsUpdateTrigger(true),
    `CREATE UNIQUE INDEX IF NOT EXISTS favorites_content_playlist_unique ON favorites(content_id, playlist_id)`,
    `CREATE INDEX IF NOT EXISTS favorites_playlist_idx ON favorites(playlist_id)`,
    `CREATE INDEX IF NOT EXISTS favorites_content_idx ON favorites(content_id)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS recently_viewed_content_playlist_unique ON recently_viewed(content_id, playlist_id)`,
    `CREATE INDEX IF NOT EXISTS recently_viewed_playlist_idx ON recently_viewed(playlist_id)`,
    `CREATE INDEX IF NOT EXISTS recently_viewed_viewed_at_idx ON recently_viewed(viewed_at)`,
    `CREATE INDEX IF NOT EXISTS recently_viewed_playlist_viewed_idx ON recently_viewed(playlist_id, viewed_at DESC)`,
    // EPG tables
    `CREATE TABLE IF NOT EXISTS epg_channels (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      icon_url TEXT,
      url TEXT,
      source_url TEXT NOT NULL,
      updated_at TEXT DEFAULT (datetime('now'))
  )`,
    `CREATE TABLE IF NOT EXISTS epg_channel_sources (
      channel_id TEXT NOT NULL,
      source_url TEXT NOT NULL,
      display_name TEXT NOT NULL,
      icon_url TEXT,
      url TEXT,
      updated_at TEXT DEFAULT (datetime('now')),
      write_order INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (channel_id, source_url),
      FOREIGN KEY (channel_id) REFERENCES epg_channels(id) ON DELETE CASCADE
  )`,
    `CREATE INDEX IF NOT EXISTS idx_epg_channel_sources_source ON epg_channel_sources(source_url)`,
    `CREATE TABLE IF NOT EXISTS epg_programs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT NOT NULL,
      start TEXT NOT NULL,
      stop TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      category TEXT,
      icon_url TEXT,
      rating TEXT,
      episode_num TEXT,
      source_url TEXT,
      FOREIGN KEY (channel_id) REFERENCES epg_channels(id) ON DELETE CASCADE
  )`,
    // EPG indexes
    `CREATE INDEX IF NOT EXISTS idx_epg_channels_source ON epg_channels(source_url)`,
    `CREATE INDEX IF NOT EXISTS idx_epg_channels_name ON epg_channels(display_name)`,
    `CREATE INDEX IF NOT EXISTS idx_epg_programs_start ON epg_programs(start)`,
    `CREATE INDEX IF NOT EXISTS idx_epg_programs_stop ON epg_programs(stop)`,
    `CREATE INDEX IF NOT EXISTS idx_epg_programs_time_range ON epg_programs(channel_id, start, stop)`,
    // FTS5 virtual table for full-text search on EPG programs
    `CREATE VIRTUAL TABLE IF NOT EXISTS epg_programs_fts USING fts5(
      title,
      description,
      category,
      content='epg_programs',
      content_rowid='id'
  )`,
    // Triggers to keep FTS index in sync with epg_programs table
    `CREATE TRIGGER IF NOT EXISTS epg_programs_ai AFTER INSERT ON epg_programs BEGIN
      INSERT INTO epg_programs_fts(rowid, title, description, category)
      VALUES (new.id, new.title, new.description, new.category);
  END`,
    `CREATE TRIGGER IF NOT EXISTS epg_programs_ad AFTER DELETE ON epg_programs BEGIN
      INSERT INTO epg_programs_fts(epg_programs_fts, rowid, title, description, category)
      VALUES ('delete', old.id, old.title, old.description, old.category);
  END`,
    EPG_PROGRAMS_FTS_UPDATE_TRIGGER,
    // EPG channel mappings (manual user overrides)
    `CREATE TABLE IF NOT EXISTS epg_channel_mappings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_key TEXT NOT NULL UNIQUE,
      epg_channel_id TEXT NOT NULL,
      playlist_id TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
  )`,
    `CREATE INDEX IF NOT EXISTS idx_epg_channel_mappings_playlist ON epg_channel_mappings(playlist_id)`,
    // VOD multi-source pins — the per-movie preferred playlist. Keyed by a
    // portal-agnostic match key, since the same film has a different provider
    // id in every portal.
    `CREATE TABLE IF NOT EXISTS vod_source_pins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_key TEXT NOT NULL UNIQUE,
      playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      content_id INTEGER NOT NULL,
      portal_type TEXT NOT NULL CHECK (portal_type IN ('xtream', 'stalker', 'm3u')),
      updated_at TEXT DEFAULT (datetime('now'))
  )`,
    `CREATE INDEX IF NOT EXISTS idx_vod_source_pins_playlist ON vod_source_pins(playlist_id)`,
    // C145 d1: the recently opened Xtream sheets, drawn whole after a restart.
    `CREATE TABLE IF NOT EXISTS xtream_detail_answers (
      playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('vod', 'series')),
      item_id TEXT NOT NULL,
      answer TEXT NOT NULL,
      merge TEXT,
      opened_at INTEGER NOT NULL,
      PRIMARY KEY (playlist_id, kind, item_id)
  )`,
    `CREATE INDEX IF NOT EXISTS idx_xtream_detail_answers_opened ON xtream_detail_answers(playlist_id, opened_at)`,
    // Playback Positions table
    `CREATE TABLE IF NOT EXISTS playback_positions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      playlist_id TEXT NOT NULL,
      content_xtream_id INTEGER NOT NULL,
      content_type TEXT NOT NULL CHECK (content_type IN ('vod', 'episode')),
      series_xtream_id INTEGER,
      season_number INTEGER,
      episode_number INTEGER,
      position_seconds INTEGER NOT NULL DEFAULT 0,
      duration_seconds INTEGER,
      audio_codec TEXT,
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (playlist_id) REFERENCES playlists (id) ON DELETE CASCADE
  )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS playback_positions_content_playlist_unique ON playback_positions(content_xtream_id, playlist_id, content_type)`,
    `CREATE INDEX IF NOT EXISTS playback_positions_playlist_idx ON playback_positions(playlist_id)`,
    `CREATE INDEX IF NOT EXISTS playback_positions_series_idx ON playback_positions(series_xtream_id)`,
    `CREATE INDEX IF NOT EXISTS playback_positions_updated_idx ON playback_positions(updated_at)`,
    `CREATE INDEX IF NOT EXISTS playback_positions_playlist_updated_idx ON playback_positions(playlist_id, updated_at DESC)`,
    // Downloads table
    DOWNLOADS_TABLE_SQL,
    ...DOWNLOADS_INDEX_STATEMENTS,
    // Live-TV recordings table
    RECORDINGS_TABLE_SQL,
    ...RECORDINGS_INDEX_STATEMENTS,
    // TMDB metadata cache (details payloads + search match resolutions)
    TMDB_METADATA_TABLE_SQL,
    ...TMDB_METADATA_INDEX_STATEMENTS,
    // The listening's titles, one row each (3R-ECOUTE-TOUT): made with the
    // others, so the backup's triggers on it never miss their table.
    HEARD_FRENCH_TABLE_SQL,
    // The provider of each account deleted (C347 b), the same way.
    HEARD_FRENCH_LINK_TABLE_SQL,
    // The titles whose own sound tracks were read (Hugo, 20 Dec 2026).
    HEARD_FRENCH_TRACKS_TABLE_SQL,
];

/**
 * Migration statements that may fail if already applied
 * These are run with try-catch to handle existing columns
 */
const COLUMN_MIGRATION_STATEMENTS = [
    // v1.0.0 -> v1.1.0: Add hidden column to categories for category management
    `ALTER TABLE categories ADD COLUMN hidden INTEGER DEFAULT 0`,
    // Parental lock: per-category lock index (issue #285)
    `ALTER TABLE categories ADD COLUMN locked INTEGER DEFAULT 0`,
    // v1.1.0 -> v1.2.0: Add playlist metadata/payload columns for M3U + unified playlist persistence
    `ALTER TABLE playlists ADD COLUMN portal_url TEXT`,
    `ALTER TABLE playlists ADD COLUMN count INTEGER`,
    `ALTER TABLE playlists ADD COLUMN import_date TEXT`,
    `ALTER TABLE playlists ADD COLUMN update_date INTEGER`,
    `ALTER TABLE playlists ADD COLUMN position INTEGER`,
    `ALTER TABLE playlists ADD COLUMN favorites TEXT`,
    `ALTER TABLE playlists ADD COLUMN recently_viewed TEXT`,
    `ALTER TABLE playlists ADD COLUMN payload TEXT`,
    // v1.2.1: Keep M3U-detected EPG URLs available in lightweight playlist metadata
    `ALTER TABLE playlists ADD COLUMN epg_urls TEXT`,
    `ALTER TABLE playlists ADD COLUMN detected_epg_urls TEXT`,
    `ALTER TABLE playlists ADD COLUMN manual_epg_urls TEXT`,
    `ALTER TABLE playlists ADD COLUMN disabled_epg_urls TEXT`,
    // Nullable: older sources keep default-on without rewriting their data.
    `ALTER TABLE playlists ADD COLUMN auto_import_epg INTEGER`,
    // v1.2.0 -> v1.3.0: Add position column to favorites for global favorites ordering
    `ALTER TABLE favorites ADD COLUMN position INTEGER DEFAULT 0`,
    `ALTER TABLE favorites ADD COLUMN identity_conflict INTEGER NOT NULL DEFAULT 0`,
    // v1.4.0 -> v1.5.0: Preserve Xtream live metadata required for EPG/catch-up
    `ALTER TABLE content ADD COLUMN epg_channel_id TEXT`,
    `ALTER TABLE content ADD COLUMN tv_archive INTEGER`,
    `ALTER TABLE content ADD COLUMN tv_archive_duration INTEGER`,
    `ALTER TABLE content ADD COLUMN direct_source TEXT`,
    // v1.5.0 -> v1.6.0: Cinematic backdrop persisted on first detail fetch
    `ALTER TABLE content ADD COLUMN backdrop_url TEXT`,
    // Identity resolved by a detail view, so activity rows can repeat that
    // lookup instead of rebuilding a weaker one from the display title
    `ALTER TABLE content ADD COLUMN tmdb_id INTEGER`,
    `ALTER TABLE content ADD COLUMN release_year INTEGER`,
    `ALTER TABLE content ADD COLUMN original_title TEXT`,
    // v1.7.1: Scope XMLTV programs to their source URL for playlist-local EPG lookup
    `ALTER TABLE epg_programs ADD COLUMN source_url TEXT`,
    // Preserve writer order independently of wall-clock precision or changes.
    `ALTER TABLE epg_channel_sources ADD COLUMN write_order INTEGER NOT NULL DEFAULT 0`,
    // Pause/resume: entity validator (ETag/Last-Modified) sent as If-Range on resume
    `ALTER TABLE downloads ADD COLUMN resume_validator TEXT`,
    // Offline details: provider-neutral display metadata captured at download time
    `ALTER TABLE downloads ADD COLUMN metadata_snapshot TEXT`,
    // 4-14: a film's subtitles, asked for with it, then written beside it
    `ALTER TABLE downloads ADD COLUMN subtitles TEXT`,
    // Series queue: scope coordinate compatibility across provider series modes
    `ALTER TABLE downloads ADD COLUMN episode_identity_scope TEXT`,
    // 4-22: the queue's order, kept across a restart
    `ALTER TABLE downloads ADD COLUMN queue_position INTEGER`,
    // 5-FILM-SON-RETENU: the sound the relay read in a film already started
    `ALTER TABLE playback_positions ADD COLUMN audio_codec TEXT`,
];

const INDEX_MIGRATION_STATEMENTS = [
    // Existing v0.19 content tables gain this column above, after CREATE TABLE.
    `CREATE INDEX IF NOT EXISTS idx_content_epg_channel ON content(epg_channel_id)`,
    // v1.3.0 -> v1.4.0: Prevent duplicate Xtream categories/content rows
    `CREATE UNIQUE INDEX IF NOT EXISTS categories_playlist_type_xtream_unique ON categories(playlist_id, type, xtream_id)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS content_category_type_xtream_unique ON content(category_id, type, xtream_id)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS favorites_playlist_type_xtream_unique ON favorites(playlist_id, type, xtream_id)`,
    // v1.6.0 -> v1.7.0: Query global favorites in stable display order
    `CREATE INDEX IF NOT EXISTS favorites_playlist_position_idx ON favorites(playlist_id, position, added_at DESC)`,
    // v1.7.1 -> v1.7.2: Query playlist-scoped EPG by source URL and channel/time
    `CREATE INDEX IF NOT EXISTS idx_epg_programs_source_time_range ON epg_programs(source_url, channel_id, start, stop)`,
];

/**
 * 5-BASE-INDEX-EN-DOUBLE-F6 (C717, Hugo, 27 Dec 2026): three indexes whose
 * columns another one starts with. SQLite reads through the wider one as well,
 * and each of the three was written again with every row: on a copy of Hugo's
 * base, a refreshed guide is published in 14.9 s without them, 17.7 with
 * (27 Dec 2026).
 */
const COVERED_INDEXES: ReadonlyArray<{ name: string; coveredBy: string }> = [
    {
        name: 'idx_epg_programs_channel',
        coveredBy: 'idx_epg_programs_time_range',
    },
    {
        name: 'idx_epg_programs_source',
        coveredBy: 'idx_epg_programs_source_time_range',
    },
    {
        name: 'idx_content_category',
        coveredBy: 'content_category_type_xtream_unique',
    },
];

export const __databaseConnectionTestHooks = {
    createTables,
    createTableStatements: CREATE_TABLE_STATEMENTS,
    columnMigrationStatements: COLUMN_MIGRATION_STATEMENTS,
    indexMigrationStatements: INDEX_MIGRATION_STATEMENTS,
    ensureDownloadsPauseResumeSchema,
    deduplicateXtreamCache,
    normalizeXtreamContentAddedEpochs,
    ensureContentTitleFts,
    upgradeContentTitleFtsTokenizer,
    narrowContentTitleFtsUpdateTrigger,
    narrowEpgProgramsFtsUpdateTrigger,
    contentTitleFtsStatement,
    backfillEpgProgramSourceUrls,
    cleanupLegacyTmdbSearchCache,
    runMigrations,
    traceSqlStatement,
} as const;

/**
 * Create tables if they don't exist
 */
function createTables(sqliteDb: Database.Database): void {
    for (const stmt of CREATE_TABLE_STATEMENTS) {
        sqliteDb.exec(stmt);
    }
}

function isDuplicateColumnError(error: unknown): boolean {
    const message =
        typeof error === 'object' && error !== null && 'message' in error
            ? String((error as { message?: unknown }).message ?? '')
            : '';

    return message.toLowerCase().includes('duplicate column name');
}

type XtreamCategoryDuplicateGroup = {
    playlistId: string;
    type: 'live' | 'movies' | 'series';
    xtreamId: number;
};

type XtreamCategoryCandidate = {
    id: number;
    hidden: number;
    contentCount: number;
};

type XtreamContentDuplicateGroup = {
    categoryId: number;
    type: 'live' | 'movie' | 'series';
    xtreamId: number;
};

type XtreamContentCandidate = {
    id: number;
};

function deduplicateXtreamCache(sqliteDb: Database.Database): void {
    // With both unique indexes in place the cache cannot hold duplicates,
    // and the two GROUP BY scans below would only cost a full pass over the
    // content table on every launch (7.8 s on a 3.9M-title library).
    if (xtreamCacheUniqueIndexesExist(sqliteDb)) {
        return;
    }
    const executeCleanup = sqliteDb.transaction(() => {
        const duplicateCategoryGroups = sqliteDb
            .prepare(
                `SELECT
                    playlist_id AS playlistId,
                    type,
                    xtream_id AS xtreamId
                 FROM categories
                 GROUP BY playlist_id, type, xtream_id
                 HAVING COUNT(*) > 1`
            )
            .all() as XtreamCategoryDuplicateGroup[];

        const selectCategoryCandidates = sqliteDb.prepare(
            `SELECT
                categories.id AS id,
                COALESCE(categories.hidden, 0) AS hidden,
                COUNT(content.id) AS contentCount
             FROM categories
             LEFT JOIN content ON content.category_id = categories.id
             WHERE categories.playlist_id = ?
               AND categories.type = ?
               AND categories.xtream_id = ?
             GROUP BY categories.id, categories.hidden
             ORDER BY COUNT(content.id) DESC, COALESCE(categories.hidden, 0) ASC, categories.id ASC`
        );
        const updateContentCategory = sqliteDb.prepare(
            `UPDATE content SET category_id = ? WHERE category_id = ?`
        );
        const deleteCategory = sqliteDb.prepare(
            `DELETE FROM categories WHERE id = ?`
        );

        for (const group of duplicateCategoryGroups) {
            const candidates = selectCategoryCandidates.all(
                group.playlistId,
                group.type,
                group.xtreamId
            ) as XtreamCategoryCandidate[];
            const canonicalCategoryId = candidates[0]?.id;

            if (!canonicalCategoryId) {
                continue;
            }

            for (const candidate of candidates.slice(1)) {
                updateContentCategory.run(canonicalCategoryId, candidate.id);
                deleteCategory.run(candidate.id);
            }
        }

        const duplicateContentGroups = sqliteDb
            .prepare(
                `SELECT
                    category_id AS categoryId,
                    type,
                    xtream_id AS xtreamId
                 FROM content
                 GROUP BY category_id, type, xtream_id
                 HAVING COUNT(*) > 1`
            )
            .all() as XtreamContentDuplicateGroup[];

        const selectContentCandidates = sqliteDb.prepare(
            `SELECT id
             FROM content
             WHERE category_id = ?
               AND type = ?
               AND xtream_id = ?
             ORDER BY id ASC`
        );
        const moveFavorites = sqliteDb.prepare(
            `UPDATE OR IGNORE favorites SET content_id = ? WHERE content_id = ?`
        );
        const deleteFavorites = sqliteDb.prepare(
            `DELETE FROM favorites WHERE content_id = ?`
        );
        const moveRecentlyViewed = sqliteDb.prepare(
            `INSERT INTO recently_viewed (content_id, playlist_id, viewed_at)
             SELECT ?, playlist_id, viewed_at
             FROM recently_viewed
             WHERE content_id = ?
             ON CONFLICT(content_id, playlist_id) DO UPDATE SET
                viewed_at = CASE
                    WHEN excluded.viewed_at > recently_viewed.viewed_at
                        THEN excluded.viewed_at
                    ELSE recently_viewed.viewed_at
                END`
        );
        const deleteRecentlyViewed = sqliteDb.prepare(
            `DELETE FROM recently_viewed WHERE content_id = ?`
        );
        const deleteContent = sqliteDb.prepare(
            `DELETE FROM content WHERE id = ?`
        );

        for (const group of duplicateContentGroups) {
            const candidates = selectContentCandidates.all(
                group.categoryId,
                group.type,
                group.xtreamId
            ) as XtreamContentCandidate[];
            const canonicalContentId = candidates[0]?.id;

            if (!canonicalContentId) {
                continue;
            }

            for (const candidate of candidates.slice(1)) {
                moveFavorites.run(canonicalContentId, candidate.id);
                deleteFavorites.run(candidate.id);
                moveRecentlyViewed.run(canonicalContentId, candidate.id);
                deleteRecentlyViewed.run(candidate.id);
                deleteContent.run(candidate.id);
            }
        }
    });

    executeCleanup();
}

function normalizeXtreamContentAddedEpochs(sqliteDb: Database.Database): void {
    try {
        const migrationState = sqliteDb
            .prepare(`SELECT value FROM app_state WHERE key = ?`)
            .get(XTREAM_ADDED_EPOCH_SECONDS_MIGRATION_KEY) as
            { value?: unknown } | undefined;

        if (migrationState?.value === 'done') {
            return;
        }

        const executeMigration = sqliteDb.transaction(() => {
            sqliteDb
                .prepare(
                    `UPDATE content
                     SET added = CAST(CAST(added AS INTEGER) / 1000 AS TEXT)
                     WHERE added IS NOT NULL
                       AND added <> ''
                       AND added NOT GLOB '*[^0-9]*'
                       AND CAST(added AS INTEGER) >= ?
                       AND CAST(added AS INTEGER) / 1000 < ?`
                )
                .run(
                    XTREAM_ADDED_EPOCH_MILLISECONDS_THRESHOLD,
                    XTREAM_ADDED_EPOCH_MILLISECONDS_THRESHOLD
                );

            sqliteDb
                .prepare(
                    `INSERT INTO app_state (key, value, updated_at)
                     VALUES (?, 'done', datetime('now'))
                     ON CONFLICT(key) DO UPDATE SET
                        value = excluded.value,
                        updated_at = excluded.updated_at`
                )
                .run(XTREAM_ADDED_EPOCH_SECONDS_MIGRATION_KEY);
        });

        executeMigration();
    } catch (error) {
        const message =
            typeof error === 'object' && error !== null && 'message' in error
                ? String((error as { message?: unknown }).message ?? error)
                : String(error);

        noteSchemaStepFailed();
        console.warn(
            `Xtream added timestamp normalization failed (continuing): ${message}`
        );
    }
}

/**
 * The title index, folding diacritics when the runtime can.
 *
 * Cross-playlist matching compares NORMALIZED titles ("Amélie" -> "amelie"),
 * but the index holds the raw title, and the trigram tokenizer does not fold
 * diacritics by default. Every accented title was therefore invisible to it:
 * two identical `Amélie` entries produced no candidates at all.
 *
 * `remove_diacritics` needs SQLite 3.45+, so an older runtime keeps the plain
 * tokenizer rather than losing the index — accented titles stay unmatched
 * there, which is exactly the behaviour it had before.
 */
function contentTitleFtsStatement(removeDiacritics: boolean): string {
    const tokenize = removeDiacritics
        ? `'trigram remove_diacritics 1'`
        : `'trigram'`;
    return `CREATE VIRTUAL TABLE IF NOT EXISTS content_title_fts USING fts5(
      title,
      ${CONTENT_TITLE_FOLDED_SOURCE},
      content_rowid='id',
      tokenize=${tokenize}
  )`;
}

/** Whether this SQLite accepts the folding tokenizer, asked without risk. */
/**
 * Whether the title index that actually exists folds diacritics, read from its
 * own stored DDL rather than from the migration record.
 *
 * A missing table answers `false`, which is the useful answer: there is nothing
 * folded to keep, so the caller rebuilds.
 */
function contentTitleFtsFoldsDiacritics(sqliteDb: Database.Database): boolean {
    const row = sqliteDb
        .prepare(
            `SELECT sql FROM sqlite_master
             WHERE type = 'table' AND name = 'content_title_fts'`
        )
        .get() as { sql?: unknown } | undefined;

    return (
        typeof row?.sql === 'string' && row.sql.includes('remove_diacritics')
    );
}

function supportsTrigramDiacriticFolding(sqliteDb: Database.Database): boolean {
    try {
        sqliteDb.exec(
            `CREATE VIRTUAL TABLE temp.content_title_fts_probe USING fts5(
                title, tokenize='trigram remove_diacritics 1'
            )`
        );
        sqliteDb.exec(`DROP TABLE temp.content_title_fts_probe`);
        return true;
    } catch {
        return false;
    }
}

/**
 * Rebuild the title index with diacritic folding, reading the folded titles
 * (`content-title-fold`, 3R-RECHERCHE-PC-OE-I-SANS-POINT-F5).
 *
 * The tokenizer is fixed at CREATE time, so an existing database keeps the
 * old one until the table is recreated; its view and its triggers go and
 * come back with it, as they must write what it reads. Wrapped in a
 * transaction: if a CREATE is rejected the drops roll back and the working
 * index survives, with the triggers it was built with.
 */
function upgradeContentTitleFtsTokenizer(sqliteDb: Database.Database): boolean {
    try {
        const migrationState = sqliteDb
            .prepare(`SELECT value FROM app_state WHERE key = ?`)
            .get(CONTENT_TITLE_FTS_DIACRITICS_MIGRATION_KEY) as
            { value?: unknown } | undefined;

        // The marker alone is not evidence. `createTables` declares this table
        // too, with the plain tokenizer, so a table recreated by that path
        // after the marker was written would be silently unfolded — and a
        // degraded index is invisible: discovery just stops finding "Pokémon"
        // for "pokemon". Ask the live table instead of trusting the record.
        const foldsLetters = contentTitleIndexFoldIsCurrent(sqliteDb);
        if (
            migrationState?.value === 'done' &&
            foldsLetters &&
            contentTitleFtsFoldsDiacritics(sqliteDb)
        ) {
            return false;
        }

        const removeDiacritics = supportsTrigramDiacriticFolding(sqliteDb);
        if (!removeDiacritics && foldsLetters) {
            // Not marked done: a later app version ships a newer SQLite, and
            // this should upgrade itself then rather than stay degraded.
            return false;
        }

        const executeMigration = sqliteDb.transaction(() => {
            for (const trigger of ['ai', 'ad', 'au']) {
                sqliteDb.exec(
                    `DROP TRIGGER IF EXISTS content_title_fts_${trigger}`
                );
            }
            sqliteDb.exec(`DROP TABLE IF EXISTS content_title_fts`);
            sqliteDb.exec(`DROP VIEW IF EXISTS content_title_folded`);
            sqliteDb.exec(CONTENT_TITLE_FOLDED_VIEW_SQL);
            sqliteDb.exec(contentTitleFtsStatement(removeDiacritics));
            sqliteDb.exec(contentTitleFtsInsertTrigger(true));
            sqliteDb.exec(contentTitleFtsDeleteTrigger(true));
            sqliteDb.exec(contentTitleFtsUpdateTrigger(true));
            sqliteDb
                .prepare(
                    `INSERT INTO content_title_fts(content_title_fts)
                     VALUES ('rebuild')`
                )
                .run();

            // The rebuild is also all that `ensureContentTitleFts` does, so
            // its record is written too. Without it the next launch rebuilds
            // the whole index again, on the main thread, on the first launch
            // after a fresh install has imported its catalog.
            const markDone = sqliteDb.prepare(
                `INSERT INTO app_state (key, value, updated_at)
                 VALUES (?, 'done', datetime('now'))
                 ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    updated_at = excluded.updated_at`
            );
            if (removeDiacritics) {
                markDone.run(CONTENT_TITLE_FTS_DIACRITICS_MIGRATION_KEY);
            }
            markDone.run(CONTENT_TITLE_FTS_MIGRATION_KEY);
        });

        executeMigration();
        return true;
    } catch (error) {
        const message =
            typeof error === 'object' && error !== null && 'message' in error
                ? String((error as { message?: unknown }).message ?? error)
                : String(error);

        noteSchemaStepFailed();
        console.warn(
            `Content title FTS tokenizer upgrade failed (continuing): ${message}`
        );
        return false;
    }
}

function ensureContentTitleFts(sqliteDb: Database.Database): void {
    try {
        const migrationState = sqliteDb
            .prepare(`SELECT value FROM app_state WHERE key = ?`)
            .get(CONTENT_TITLE_FTS_MIGRATION_KEY) as
            { value?: unknown } | undefined;

        if (migrationState?.value === 'done') {
            return;
        }

        const executeMigration = sqliteDb.transaction(() => {
            sqliteDb
                .prepare(
                    `INSERT INTO content_title_fts(content_title_fts)
                     VALUES ('rebuild')`
                )
                .run();

            sqliteDb
                .prepare(
                    `INSERT INTO app_state (key, value, updated_at)
                     VALUES (?, 'done', datetime('now'))
                     ON CONFLICT(key) DO UPDATE SET
                        value = excluded.value,
                        updated_at = excluded.updated_at`
                )
                .run(CONTENT_TITLE_FTS_MIGRATION_KEY);
        });

        executeMigration();
    } catch (error) {
        const message =
            typeof error === 'object' && error !== null && 'message' in error
                ? String((error as { message?: unknown }).message ?? error)
                : String(error);

        noteSchemaStepFailed();
        console.warn(
            `Content title FTS rebuild failed (continuing): ${message}`
        );
    }
}

interface NarrowedUpdateTrigger {
    /** The trigger's name in `sqlite_master`. */
    readonly name: string;
    /**
     * The narrowed `CREATE TRIGGER` statement, written for the live database
     * (the title index's writes the titles as its index reads them).
     */
    readonly sql: (sqliteDb: Database.Database) => string;
    /** Matches the narrowed trigger's SQL, and nothing older. */
    readonly narrowed: RegExp;
    /** Names the index in the warning a failure prints. */
    readonly label: string;
}

/**
 * Replace an index update trigger that fires on every column with its
 * narrowed statement.
 *
 * Like the tokenizer upgrade, it asks the live trigger rather than a record,
 * so it does its work once: the narrowed trigger matches from then on. The
 * drop and the create share a transaction — a rejected create keeps the
 * trigger that keeps the index right.
 */
function narrowUpdateTrigger(
    sqliteDb: Database.Database,
    trigger: NarrowedUpdateTrigger
): void {
    try {
        // The name written out, as the DROP below: a constant of this file.
        const row = sqliteDb
            .prepare(
                `SELECT sql FROM sqlite_master
                 WHERE type = 'trigger' AND name = '${trigger.name}'`
            )
            .get() as { sql?: unknown } | undefined;

        if (typeof row?.sql === 'string' && trigger.narrowed.test(row.sql)) {
            return;
        }

        const statement = trigger.sql(sqliteDb);
        sqliteDb.transaction(() => {
            sqliteDb.exec(`DROP TRIGGER IF EXISTS ${trigger.name}`);
            sqliteDb.exec(statement);
        })();
    } catch (error) {
        const message =
            typeof error === 'object' && error !== null && 'message' in error
                ? String((error as { message?: unknown }).message ?? error)
                : String(error);

        noteSchemaStepFailed();
        console.warn(
            `${trigger.label} update trigger upgrade failed (continuing): ${message}`
        );
    }
}

/**
 * The title index fires on `id` and `title` only
 * (`contentTitleFtsUpdateTrigger`), writing the titles as the live index
 * reads them, folded or not.
 */
function narrowContentTitleFtsUpdateTrigger(sqliteDb: Database.Database): void {
    narrowUpdateTrigger(sqliteDb, {
        name: 'content_title_fts_au',
        sql: (db) =>
            contentTitleFtsUpdateTrigger(contentTitleFtsReadsFoldedTitles(db)),
        narrowed: CONTENT_TITLE_FTS_UPDATE_COLUMNS,
        label: 'Content title FTS',
    });
}

/**
 * The guide index fires when one of the values it reads changes
 * (`EPG_PROGRAMS_FTS_UPDATE_TRIGGER`).
 */
function narrowEpgProgramsFtsUpdateTrigger(sqliteDb: Database.Database): void {
    narrowUpdateTrigger(sqliteDb, {
        name: 'epg_programs_au',
        sql: () => EPG_PROGRAMS_FTS_UPDATE_TRIGGER,
        narrowed: EPG_PROGRAMS_FTS_UPDATE_COLUMNS,
        label: 'EPG programs FTS',
    });
}

function backfillEpgProgramSourceUrls(sqliteDb: Database.Database): void {
    try {
        const migrationState = sqliteDb
            .prepare(`SELECT value FROM app_state WHERE key = ?`)
            .get(EPG_PROGRAM_SOURCE_URL_BACKFILL_MIGRATION_KEY) as
            { value?: unknown } | undefined;

        if (migrationState?.value === 'done') {
            return;
        }

        const backfillStatement = sqliteDb.prepare(
            `UPDATE epg_programs
             SET source_url = (
                 SELECT epg_channels.source_url
                 FROM epg_channels
                 WHERE epg_channels.id = epg_programs.channel_id
                 LIMIT 1
             )
             WHERE id IN (
                 SELECT pending_programs.id
                 FROM epg_programs AS pending_programs
                 JOIN epg_channels
                   ON epg_channels.id = pending_programs.channel_id
                 WHERE pending_programs.source_url IS NULL
                   AND epg_channels.source_url IS NOT NULL
                   AND epg_channels.source_url <> ''
                 LIMIT ${EPG_PROGRAM_SOURCE_URL_BACKFILL_BATCH_SIZE}
             )`
        );
        const markMigrationDoneStatement = sqliteDb.prepare(
            `INSERT INTO app_state (key, value, updated_at)
             VALUES (?, 'done', datetime('now'))
             ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                updated_at = excluded.updated_at`
        );

        const executeBackfillBatch = sqliteDb.transaction((): number => {
            const result = backfillStatement.run();
            return typeof result === 'object' &&
                result !== null &&
                'changes' in result &&
                typeof result.changes === 'number'
                ? result.changes
                : 0;
        });
        const markMigrationDone = sqliteDb.transaction(() => {
            markMigrationDoneStatement.run(
                EPG_PROGRAM_SOURCE_URL_BACKFILL_MIGRATION_KEY
            );
        });

        let updatedRows = 0;
        do {
            updatedRows = executeBackfillBatch();
        } while (updatedRows === EPG_PROGRAM_SOURCE_URL_BACKFILL_BATCH_SIZE);

        markMigrationDone();
    } catch (error) {
        const message =
            typeof error === 'object' && error !== null && 'message' in error
                ? String((error as { message?: unknown }).message ?? error)
                : String(error);

        noteSchemaStepFailed();
        console.warn(
            `EPG program source URL backfill failed (continuing): ${message}`
        );
    }
}

function runMigrationStatements(
    sqliteDb: Database.Database,
    statements: string[]
): void {
    for (const stmt of statements) {
        try {
            sqliteDb.exec(stmt);
        } catch (error) {
            // Ignore idempotent ALTER TABLE errors on existing columns.
            if (isDuplicateColumnError(error)) {
                continue;
            }

            const compactStmt = stmt.replace(/\s+/g, ' ').trim();
            const message =
                typeof error === 'object' &&
                error !== null &&
                'message' in error
                    ? String((error as { message?: unknown }).message ?? error)
                    : String(error);

            noteSchemaStepFailed();
            console.warn(
                `Migration failed (continuing): ${compactStmt} :: ${message}`
            );
        }
    }
}

/**
 * Drops the indexes another one covers (`COVERED_INDEXES`), after the steps
 * that make those: one whose cover could not be made stays, or deleting a
 * category or a channel would walk its whole child table. That failed step
 * keeps the base unmarked, so the next start comes back here.
 */
function dropCoveredIndexes(sqliteDb: Database.Database): void {
    const index = sqliteDb.prepare(
        `SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?`
    );
    runMigrationStatements(
        sqliteDb,
        COVERED_INDEXES.filter(({ coveredBy }) => index.get(coveredBy)).map(
            ({ name }) => `DROP INDEX IF EXISTS ${name}`
        )
    );
}

/**
 * Pre-release installs created tmdb_metadata with a CHECK that only
 * allowed 'movie'/'tv'; person rows need 'person'. The table is a pure
 * cache, so the cheapest "migration" is a drop-and-recreate with the
 * widened constraint. Self-healing via sqlite_master — no app_state key.
 */
function widenTmdbMetadataMediaTypeCheck(sqliteDb: Database.Database): void {
    try {
        const row = sqliteDb
            .prepare(
                `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tmdb_metadata'`
            )
            .get() as { sql?: string } | undefined;
        if (!row?.sql || row.sql.includes(`'person'`)) {
            return;
        }
        const rebuild = sqliteDb.transaction(() => {
            sqliteDb.prepare(`DROP TABLE IF EXISTS tmdb_metadata`).run();
            sqliteDb.prepare(TMDB_METADATA_TABLE_SQL).run();
            for (const statement of TMDB_METADATA_INDEX_STATEMENTS) {
                sqliteDb.prepare(statement).run();
            }
        });
        rebuild();
        console.log(
            '[DB] Rebuilt tmdb_metadata cache with widened media_type CHECK'
        );
    } catch (error) {
        noteSchemaStepFailed();
        console.warn('[DB] tmdb_metadata CHECK widening failed:', error);
    }
}

/**
 * Every search-match cache key generation that has been retired, oldest
 * first, each with the predicate selecting exactly the rows written under
 * it. A retired generation's rows are unreachable — the resolver only ever
 * reads the current key — so they would otherwise sit in long-lived
 * installations forever, negative resolutions included.
 *
 * - unversioned → v2: title normalization learned to strip appended
 *   language/quality tags.
 * - v2 → v3: the search query stopped being the folded comparison key. Under
 *   v2 every title with a Cyrillic "й"/"ё" was searched folded — the fold
 *   spells them "и" and "е", as in the illustrative "леика" for "Лейка" —
 *   got no answer, and was cached as missing for 7 days.
 * - v3 → v4: year evidence became tiered. Under v3 a series admitted only by
 *   the "premiered earlier" tolerance competed with an exact-year match on
 *   popularity alone, so a new series resolved to its older, better-known
 *   namesake — and that positive row stays fresh for 30 days.
 */
const LEGACY_TMDB_SEARCH_CACHE_CLEANUPS: ReadonlyArray<{
    migrationKey: string;
    rowPredicate: string;
}> = [
    {
        migrationKey: TMDB_SEARCH_LOOKUP_V2_CACHE_CLEANUP_MIGRATION_KEY,
        rowPredicate: `lookup_key LIKE 'title:%|year:%'
                       AND lookup_key NOT LIKE 'title:%|year:%|v%'`,
    },
    {
        migrationKey: TMDB_SEARCH_LOOKUP_V3_CACHE_CLEANUP_MIGRATION_KEY,
        rowPredicate: `lookup_key LIKE 'title:%|year:%|v2'`,
    },
    {
        migrationKey: TMDB_SEARCH_LOOKUP_V4_CACHE_CLEANUP_MIGRATION_KEY,
        rowPredicate: `lookup_key LIKE 'title:%|year:%|v3'`,
    },
];

/**
 * Remove search-match rows written under a retired key generation, once per
 * generation, recorded in `app_state`. Each generation is its own marker so
 * an installation that skipped a release still runs every cleanup it missed,
 * in order.
 */
function cleanupLegacyTmdbSearchCache(sqliteDb: Database.Database): void {
    for (const cleanup of LEGACY_TMDB_SEARCH_CACHE_CLEANUPS) {
        try {
            const migrationState = sqliteDb
                .prepare(`SELECT value FROM app_state WHERE key = ?`)
                .get(cleanup.migrationKey) as { value?: unknown } | undefined;

            if (migrationState?.value === 'done') {
                continue;
            }

            const executeCleanup = sqliteDb.transaction(() => {
                sqliteDb
                    .prepare(
                        `DELETE FROM tmdb_metadata
                         WHERE ${cleanup.rowPredicate}`
                    )
                    .run();
                sqliteDb
                    .prepare(
                        `INSERT INTO app_state (key, value, updated_at)
                         VALUES (?, 'done', datetime('now'))
                         ON CONFLICT(key) DO UPDATE SET
                            value = excluded.value,
                            updated_at = excluded.updated_at`
                    )
                    .run(cleanup.migrationKey);
            });

            executeCleanup();
        } catch (error) {
            const message =
                typeof error === 'object' &&
                error !== null &&
                'message' in error
                    ? String((error as { message?: unknown }).message ?? error)
                    : String(error);

            noteSchemaStepFailed();
            console.warn(
                `Legacy TMDB search cache cleanup failed (continuing): ${message}`
            );
        }
    }
}

/**
 * Downloads remain locally owned after their source playlist is removed.
 * SQLite cannot alter CHECK or foreign-key constraints in place, so rebuild
 * when the table still has the old pause/header contract or source cascade.
 */
function ensureDownloadsPauseResumeSchema(sqliteDb: Database.Database): void {
    try {
        const row = sqliteDb
            .prepare(
                `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'downloads'`
            )
            .get() as { sql?: string } | undefined;
        if (!row?.sql) {
            return;
        }

        const hasPausedStatus = row.sql.includes(`'paused'`);
        const hasRequestHeaders = row.sql.includes('request_headers');
        const hasPlaylistForeignKey = /\bREFERENCES\s+["`[]?playlists\b/i.test(
            row.sql
        );
        if (hasPausedStatus && hasRequestHeaders && !hasPlaylistForeignKey) {
            return;
        }

        const legacyHeadersSelect = hasRequestHeaders
            ? 'request_headers'
            : 'NULL AS request_headers';
        const hasMetadataSnapshot = row.sql.includes('metadata_snapshot');
        const legacyMetadataSnapshotSelect = hasMetadataSnapshot
            ? 'metadata_snapshot'
            : 'NULL AS metadata_snapshot';
        const hasResumeValidator = row.sql.includes('resume_validator');
        const legacyResumeValidatorSelect = hasResumeValidator
            ? 'resume_validator'
            : 'NULL AS resume_validator';
        const hasEpisodeIdentityScope = row.sql.includes(
            'episode_identity_scope'
        );
        const legacyEpisodeIdentityScopeSelect = hasEpisodeIdentityScope
            ? 'episode_identity_scope'
            : 'NULL AS episode_identity_scope';
        const rebuild = sqliteDb.transaction(() => {
            for (const statement of DOWNLOADS_INDEX_STATEMENTS) {
                const match = statement.match(
                    /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([^\s]+)\s+/i
                );
                if (match?.[1]) {
                    sqliteDb.prepare(`DROP INDEX IF EXISTS ${match[1]}`).run();
                }
            }

            sqliteDb
                .prepare(
                    `ALTER TABLE downloads RENAME TO downloads_pause_resume_legacy`
                )
                .run();
            sqliteDb.prepare(DOWNLOADS_TABLE_SQL).run();
            sqliteDb
                .prepare(
                    `INSERT INTO downloads (
                        id,
                        playlist_id,
                        xtream_id,
                        content_type,
                        series_xtream_id,
                        season_number,
                        episode_number,
                        episode_identity_scope,
                        title,
                        url,
                        file_name,
                        file_path,
                        poster_url,
                        request_headers,
                        resume_validator,
                        metadata_snapshot,
                        status,
                        bytes_downloaded,
                        total_bytes,
                        error_message,
                        created_at,
                        updated_at
                    )
                    SELECT
                        id,
                        playlist_id,
                        xtream_id,
                        content_type,
                        series_xtream_id,
                        season_number,
                        episode_number,
                        ${legacyEpisodeIdentityScopeSelect},
                        title,
                        url,
                        file_name,
                        file_path,
                        poster_url,
                        ${legacyHeadersSelect},
                        ${legacyResumeValidatorSelect},
                        ${legacyMetadataSnapshotSelect},
                        status,
                        bytes_downloaded,
                        total_bytes,
                        error_message,
                        created_at,
                        updated_at
                    FROM downloads_pause_resume_legacy`
                )
                .run();
            sqliteDb.prepare(`DROP TABLE downloads_pause_resume_legacy`).run();
            for (const statement of DOWNLOADS_INDEX_STATEMENTS) {
                sqliteDb.prepare(statement).run();
            }
        });

        rebuild();
        console.log('[DB] Rebuilt downloads table with local ownership schema');
    } catch (error) {
        noteSchemaStepFailed();
        console.warn('[DB] downloads ownership migration failed:', error);
    }
}

/**
 * What the setup does that is no change of the schema, done on each start,
 * the setup run or not: the listening's rows of an account back or gone. One
 * that fails leaves the rows as they were and the other still runs.
 */
function tidyHeardFrench(sqliteDb: Database.Database): void {
    for (const tidy of [tidyHeardFrenchRows, refreshTakenBackHeardFrench]) {
        try {
            tidy(sqliteDb);
        } catch (error) {
            console.warn('[DB] heard_french tidying failed:', error);
        }
    }
}

/**
 * Run migrations that may fail if already applied
 */
function runMigrations(sqliteDb: Database.Database): void {
    widenTmdbMetadataMediaTypeCheck(sqliteDb);
    cleanupLegacyTmdbSearchCache(sqliteDb);
    ensureDownloadsPauseResumeSchema(sqliteDb);
    runMigrationStatements(sqliteDb, COLUMN_MIGRATION_STATEMENTS);
    ensurePlaylistsPayloadLast(sqliteDb);
    ensureDownloadsCatchupSchema(sqliteDb);
    // The tokenizer upgrade recreates and rebuilds the index itself, so the
    // plain rebuild below would only repeat work it just did.
    if (!upgradeContentTitleFtsTokenizer(sqliteDb)) {
        ensureContentTitleFts(sqliteDb);
    }
    // Before the migrations below rewrite content's category and added columns,
    // which the old trigger would re-index title by title.
    narrowContentTitleFtsUpdateTrigger(sqliteDb);
    // Before the source_url backfill below, which writes every programme the
    // old trigger would re-index.
    narrowEpgProgramsFtsUpdateTrigger(sqliteDb);
    // Capture the favorited row's metadata before duplicate cache rows disappear.
    ensureDurableFavorites(sqliteDb);
    deduplicateXtreamCache(sqliteDb);
    normalizeXtreamContentAddedEpochs(sqliteDb);
    runMigrationStatements(sqliteDb, INDEX_MIGRATION_STATEMENTS);
    // Before the backfill below, which would write them once more.
    dropCoveredIndexes(sqliteDb);
    backfillEpgProgramSourceUrls(sqliteDb);
    // The listening's older rows moved into its table (3R-ECOUTE-TOUT):
    // before the backup's outbox, whose first marks then see them. A failure
    // leaves the rows as they were (the table, empty, made by createTables):
    // the next start moves them.
    try {
        ensureHeardFrenchTable(sqliteDb);
    } catch (error) {
        noteSchemaStepFailed();
        console.warn('[DB] heard_french setup failed:', error);
    }
    // C335 c: a deleted account's titles kept under its provider, taken back
    // by an account of the same provider; a take-back the app stopped before
    // showing is shown now. A failure: the titles go with their account, as
    // before.
    try {
        ensureHeardFrenchKept(sqliteDb);
        refreshTakenBackHeardFrench(sqliteDb);
    } catch (error) {
        noteSchemaStepFailed();
        console.warn('[DB] heard_french_kept setup failed:', error);
    }
    // Last: the first marks see the tables as the migrations above left them
    // (3R-FIREBASE); a failure leaves the base as it was, the app runs on.
    try {
        ensureBackupOutbox(sqliteDb);
    } catch (error) {
        noteSchemaStepFailed();
        console.warn('[DB] backup outbox setup failed:', error);
    }
}

/**
 * The tables and their migrations, on an open and writable connection: by the
 * PC's app unless its base says its schema is whole (schema-whole.ts).
 */
export function setUpDatabaseSchema(connection: Database.Database): void {
    createTables(connection);
    runMigrations(connection);
    // 4-24 b: last, once the schema is whole.
    markSchemaGeneration(connection);
}

/**
 * The same by the phone's worker, when its base is not of this generation
 * (phone-worker-connection.ts). False when a step failed: the base keeps its
 * old generation, and the worker says what becomes of it (4.17).
 */
export function setUpWholeDatabaseSchema(
    connection: Database.Database
): boolean {
    const whole = everyStepPasses(() => {
        createTables(connection);
        runMigrations(connection);
    });
    if (whole) markSchemaGeneration(connection);
    return whole;
}

export interface DatabaseOptions {
    /** Open database in read-only mode (for agent-backend) */
    readonly?: boolean;
    /** Skip table creation (useful for read-only connections) */
    skipTableCreation?: boolean;
    /** 4-24 b: set aside a base of a newer Aurora; a fresh one starts. */
    replaceTooRecent?: boolean;
}

/**
 * Initialize the database connection with full access (read-write)
 * Creates tables if they don't exist
 * Used by electron-backend
 */
export async function initDatabase(
    options: DatabaseOptions = {}
): Promise<DatabaseInstance> {
    const {
        readonly = false,
        skipTableCreation = false,
        replaceTooRecent = false,
    } = options;

    if (db) return db;
    if (initPromise) return initPromise;

    initPromise = (async () => {
        const filePath = getDatabasePath();
        const connect = (
            asReadonly: boolean,
            fileMustExist = false
        ): Database.Database => {
            const connection = new Database(filePath, {
                readonly: asReadonly,
                fileMustExist,
                verbose: isSqlTraceEnabled()
                    ? (message?: unknown) => traceSqlStatement(message)
                    : undefined,
            });
            notifyDatabaseConnectionOpened(connection);
            if (isSqlTraceEnabled()) {
                traceSql('sql-main', 'open', {
                    filePath,
                    readonly: asReadonly,
                });
            }
            // Before any read: another connection's lock is waited for.
            connection.pragma('busy_timeout = 5000');
            return connection;
        };
        const open = (): Database.Database => connect(readonly);
        // 4-24 b: the header read before any write. Observed and traced like
        // `open`: its statements are main-process SQL, and they were counted
        // on the read-write connection before.
        const peek = (): Database.Database => connect(true, true);
        const configure = (connection: Database.Database): void => {
            connection.pragma('foreign_keys = ON');
            if (!readonly) {
                connection.pragma('journal_mode = WAL');
                connection.pragma('synchronous = NORMAL');
            }
            connection.pragma('cache_size = -64000');
            connection.pragma('temp_store = MEMORY');
            connection.pragma('mmap_size = 268435456');
        };

        // 4-24: read-write, an unreadable base, or one whose schema will not
        // set up, is set aside — never lost (database-open-guard.ts).
        // Tables only for read-write connections.
        setAsideAtOpen = null;
        if (readonly) {
            sqlite = open();
            configure(sqlite);
        } else {
            const openGuarded = (replace: boolean): GuardedDatabase =>
                openGuardedDatabase({
                    filePath,
                    open,
                    peek,
                    configure,
                    setUpSchema: skipTableCreation
                        ? null
                        : (connection) => {
                              const ran = setUpSchemaUnlessWhole(
                                  connection,
                                  () => setUpDatabaseSchema(connection)
                              );
                              if (!ran) tidyHeardFrench(connection);
                          },
                    replaceTooRecent: replace,
                    // 4-24 d: his tables copied before an update writes.
                    copyBeforeUpdate: (generation) => {
                        copyBeforeUpdate(filePath, generation);
                    },
                });
            // 4-24 c: a base marked damaged is checked, and rebuilt if it
            // must, before anything opens it (the hook never throws).
            await databaseCheckBeforeOpen()?.(filePath);
            let opened: GuardedDatabase;
            let restoredFrom: Date | undefined;
            try {
                opened = openGuarded(replaceTooRecent);
            } catch (error) {
                // 4-24 b: a base of a newer Aurora, nothing written to it.
                // The app asks; this one promise waits for the choice.
                const handler = tooRecentDatabaseHandler();
                if (!(error instanceof DatabaseTooRecentError) || !handler) {
                    throw error;
                }
                // 4-24 d: a copy a newer Aurora took before its update.
                error.restorableCopy = restorableUpdateCopy(filePath);
                const choice = await handler(error);
                if (choice === 'quit') throw error;
                opened = openGuarded(true);
                if (choice === 'restore-copy' && error.restorableCopy) {
                    // Before `db` is set: every call still waits.
                    try {
                        restoreFromUpdateCopy(
                            opened.connection,
                            error.restorableCopy.path
                        );
                        restoredFrom = error.restorableCopy.takenAt;
                    } catch (restoreError) {
                        // One transaction: the fresh base stays whole, and
                        // the copy stays on disk.
                        console.error(
                            '[DB] The copy could not be taken back; a fresh base:',
                            restoreError
                        );
                    }
                }
            }
            sqlite = opened.connection;
            setAsideAtOpen = opened.setAside && {
                ...opened.setAside,
                ...(restoredFrom ? { restoredFrom } : {}),
            };
        }

        const database = drizzle(sqlite, { schema });
        db = database;
        return database;
    })();
    // A refused open can be tried again (4-24 b: a base of a newer Aurora,
    // with no handler to ask, then `replaceTooRecent`); a promise rejected
    // for good would refuse every later call.
    const opening = initPromise;
    opening.catch(() => {
        if (initPromise === opening) initPromise = null;
    });

    return initPromise;
}

/**
 * Get the database instance
 * Initializes the database if not already initialized (with defaults for full access)
 * Used by electron-backend
 */
export async function getDatabase(
    options?: DatabaseOptions
): Promise<DatabaseInstance> {
    if (db) return db;
    return initDatabase(options);
}

/**
 * Close the database connection.
 *
 * Without `PRAGMA optimize`, here and in the worker (23 Dec 2026): the
 * statistics it writes make SQLite read Home's newest titles another way. On
 * a copy of Hugo's base, 154,898 titles: 11 → 188 ms for the films, 8 → 68
 * for the series.
 */
export function closeDatabase(): void {
    if (sqlite) {
        sqlite.close();

        if (isSqlTraceEnabled()) {
            traceSql('sql-main', 'close');
        }

        sqlite = null;
        db = null;
        initPromise = null;
    }
}
