import type BetterSqlite3 from 'better-sqlite3';
import { getIptvnatorDatabasePath } from '@iptvnator/shared/database/path-utils';
import type { ParsedChannel, ParsedProgram } from './epg-streaming-parser';
import {
    hasProgrammesOfOtherSources,
    removeEveryProgramme,
    removeProgrammesOfSource,
    withoutForeignKeys,
} from './epg-programme-removal';
import { restoreSurvivingChannelMetadata } from './epg-source-metadata';
import {
    EpgImportStaging,
    programmeRow,
    type ProgrammeRow,
} from './epg-import-staging';

/**
 * Database helper for worker-owned EPG operations.
 * Creates its own connection to avoid blocking the main thread.
 */
export class EpgDatabase {
    private readonly db: BetterSqlite3.Database;
    private readonly knownChannelIds = new Set<string>();
    private readonly insertChannelStmt: BetterSqlite3.Statement;
    private readonly addChannelStmt: BetterSqlite3.Statement;
    private readonly insertChannelSourceStmt: BetterSqlite3.Statement;
    private readonly deleteChannelSourcesStmt: BetterSqlite3.Statement;
    private readonly insertProgramStmt: BetterSqlite3.Statement;
    private readonly deleteOrphanChannelsForSourceStmt: BetterSqlite3.Statement;
    private readonly deleteTodayAndFutureStmt: BetterSqlite3.Statement;

    constructor(Database: typeof BetterSqlite3) {
        this.db = new Database(getIptvnatorDatabasePath());
        this.db.pragma('foreign_keys = ON');
        this.db.pragma('journal_mode = WAL');
        this.db.pragma('busy_timeout = 5000');

        this.insertChannelStmt = this.db.prepare(`
            INSERT INTO epg_channels (id, display_name, icon_url, url, source_url, updated_at)
            VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
            ON CONFLICT(id) DO UPDATE SET
                display_name = excluded.display_name,
                icon_url = excluded.icon_url,
                url = excluded.url,
                updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        `);

        this.addChannelStmt = this.db.prepare(`
            INSERT INTO epg_channels (id, display_name, icon_url, url, source_url, updated_at)
            VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
            ON CONFLICT(id) DO NOTHING
        `);

        // Allocated under the same SQLite write transaction as the channel
        // upsert: ties and clock rollbacks cannot reorder surviving writers.
        this.insertChannelSourceStmt = this.db.prepare(`
            INSERT INTO epg_channel_sources
                (channel_id, display_name, icon_url, url, source_url, updated_at, write_order)
            VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
                (SELECT COALESCE(MAX(write_order), 0) + 1
                 FROM epg_channel_sources WHERE channel_id = ?))
            ON CONFLICT(channel_id, source_url) DO UPDATE SET
                display_name = excluded.display_name,
                icon_url = excluded.icon_url,
                url = excluded.url,
                updated_at = excluded.updated_at,
                write_order = excluded.write_order
        `);
        this.deleteChannelSourcesStmt = this.db.prepare(
            'DELETE FROM epg_channel_sources WHERE source_url = ?'
        );

        // Guard against duplicate entries when the clearFirst logic misses old
        // rows. The same channel + start + title + source is treated as the
        // same programme — a later import with a corrected stop time simply
        // updates the earlier row. `source_url` is part of the key so that
        // programmes imported from different EPG sources that happen to share
        // channel_id/start/title stay isolated: the query layer scopes by
        // source_url, and source-scoped deletes must not clobber another
        // source's rows.
        // The upsert (instead of INSERT OR REPLACE) keeps the epg_programs_fts
        // triggers consistent: REPLACE deletes rows without firing the delete
        // trigger unless recursive_triggers is enabled, leaving ghost FTS rows.
        const dedupIndexReady = this.ensureProgramDedupIndex();

        this.insertProgramStmt = this.db.prepare(
            dedupIndexReady
                ? `INSERT INTO epg_programs (channel_id, start, stop, title, description, category, icon_url, rating, episode_num, source_url)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(channel_id, start, title, source_url) DO UPDATE SET
                       stop = excluded.stop,
                       description = excluded.description,
                       category = excluded.category,
                       icon_url = excluded.icon_url,
                       rating = excluded.rating,
                       episode_num = excluded.episode_num`
                : `INSERT INTO epg_programs (channel_id, start, stop, title, description, category, icon_url, rating, episode_num, source_url)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );

        this.deleteOrphanChannelsForSourceStmt = this.db.prepare(`
            DELETE FROM epg_channels
            WHERE source_url = ?
              AND NOT EXISTS (
                  SELECT 1
                  FROM epg_programs
                  WHERE epg_programs.channel_id = epg_channels.id
              )
              AND NOT EXISTS (
                  SELECT 1 FROM epg_channel_sources
                  WHERE epg_channel_sources.channel_id = epg_channels.id
              )
        `);

        this.deleteTodayAndFutureStmt = this.db.prepare(`
            DELETE FROM epg_programs
            WHERE source_url = ?
              AND (start >= date('now') OR start < date('now', '-7 days'))
        `);
    }

    /**
     * Insert a batch of channels. With `clear`, the source's old channels go
     * inside the same transaction as this batch, and so do its programmes to
     * replace (today+future and older-than-7-days). A streaming import
     * (createImport) has already replaced those: it gives instead the query
     * that selects the channels it took some from.
     */
    insertChannels(
        channels: ParsedChannel[],
        sourceUrl: string,
        clear: boolean | string = false
    ): void {
        const insertMany = this.db.transaction((channels: ParsedChannel[]) => {
            if (clear) {
                if (clear === true) {
                    restoreSurvivingChannelMetadata(this.db, sourceUrl);
                    this.deleteTodayAndFutureStmt.run(sourceUrl);
                } else {
                    restoreSurvivingChannelMetadata(this.db, sourceUrl, clear);
                }
                this.deleteChannelSourcesStmt.run(sourceUrl);
                this.deleteOrphanChannelsForSourceStmt.run(sourceUrl);
                this.knownChannelIds.clear();
            }

            for (const channel of channels) {
                const values = this.channelValues(channel, sourceUrl);
                this.insertChannelStmt.run(...values);
                this.insertChannelSourceStmt.run(...values, channel.id);
                this.knownChannelIds.add(channel.id);
            }
        });

        insertMany(channels);
    }

    /** A programme needs its channel's row: a new one, before the others. */
    private addChannel(channel: ParsedChannel, sourceUrl: string): void {
        this.addChannelStmt.run(...this.channelValues(channel, sourceUrl));
        this.knownChannelIds.add(channel.id);
    }

    private channelValues(channel: ParsedChannel, sourceUrl: string) {
        return [
            channel.id,
            channel.displayName?.[0]?.value || channel.id,
            channel.icon?.[0]?.src || null,
            channel.url?.[0] || null,
            sourceUrl,
        ];
    }

    /**
     * Insert programs for channels already seen during the current parse.
     */
    insertPrograms(programs: ParsedProgram[], sourceUrl: string): number {
        return this.insertRows(programs.map(programmeRow), sourceUrl, false);
    }

    private insertRows(
        rows: ProgrammeRow[],
        sourceUrl: string,
        strict: boolean
    ): number {
        let insertedCount = 0;

        const insertMany = this.db.transaction((rows: ProgrammeRow[]) => {
            for (const row of rows) {
                if (!this.knownChannelIds.has(row.channel_id)) continue;

                try {
                    this.insertProgramStmt.run(
                        row.channel_id,
                        row.start,
                        row.stop,
                        row.title,
                        row.description,
                        row.category,
                        row.icon_url,
                        row.rating,
                        row.episode_num,
                        sourceUrl
                    );
                    insertedCount++;
                } catch (error) {
                    if (strict) throw error;
                    // Skip individual failures such as FK constraint errors.
                }
            }
        });

        insertMany(rows);
        return insertedCount;
    }

    createImport(sourceUrl: string): EpgImportStaging {
        return new EpgImportStaging(this.db, sourceUrl, {
            addChannel: (channel) => this.addChannel(channel, sourceUrl),
            replaceChannels: (channels, emptied) =>
                this.insertChannels(channels, sourceUrl, emptied),
            insertChannels: (channels) =>
                this.insertChannels(channels, sourceUrl),
            insertProgrammes: (rows) => {
                this.insertRows(rows, sourceUrl, true);
            },
        });
    }

    close(): void {
        this.db.close();
    }

    /**
     * Create the unique (channel_id, start, title, source_url) dedup index.
     *
     * Databases that predate the index may already contain duplicate rows —
     * exactly the situation the index is meant to prevent — so those are
     * removed first; a plain `CREATE UNIQUE INDEX` would otherwise throw in
     * this constructor and permanently break EPG imports for upgrading users.
     *
     * The `_v2` name migrates users off the earlier source-blind index
     * (`idx_epg_programs_dedup` on `channel_id, start, title`), which
     * collapsed programmes imported from different EPG sources that shared
     * those three columns. The old index is dropped so it can no longer
     * enforce the source-blind uniqueness.
     *
     * Returns false when the index could not be created, in which case the
     * insert statement falls back to the previous plain-INSERT behaviour.
     */
    private ensureProgramDedupIndex(): boolean {
        try {
            const exists = this.db
                .prepare(
                    `SELECT 1 FROM sqlite_master
                     WHERE type = 'index' AND name = 'idx_epg_programs_dedup_v2'`
                )
                .get();
            if (!exists) {
                this.db
                    .prepare(`DROP INDEX IF EXISTS idx_epg_programs_dedup`)
                    .run();
                this.db
                    .prepare(
                        `DELETE FROM epg_programs
                         WHERE id NOT IN (
                             SELECT MIN(id) FROM epg_programs
                             GROUP BY channel_id, start, title, source_url
                         )`
                    )
                    .run();
                this.db
                    .prepare(
                        `CREATE UNIQUE INDEX idx_epg_programs_dedup_v2
                         ON epg_programs(channel_id, start, title, source_url)`
                    )
                    .run();
            }
            return true;
        } catch {
            return false;
        }
    }
}

export class EpgDatabaseClearOperation {
    private readonly db: BetterSqlite3.Database;

    constructor(Database: typeof BetterSqlite3) {
        this.db = new Database(getIptvnatorDatabasePath());
        this.db.pragma('busy_timeout = 5000');
    }

    run(): void {
        withoutForeignKeys(this.db, () => {
            this.db.exec('BEGIN');
            try {
                removeEveryProgramme(this.db);
                this.db.exec('DELETE FROM epg_channel_sources');
                this.db.exec('DELETE FROM epg_channels');
                this.db.exec('COMMIT');
            } catch (error) {
                this.db.exec('ROLLBACK');
                throw error;
            }
        });
    }

    close(): void {
        this.db.close();
    }
}

export class EpgDatabaseSourceClearOperation {
    private readonly db: BetterSqlite3.Database;
    private readonly deleteOrphanChannelsForSourceStmt: BetterSqlite3.Statement;

    constructor(Database: typeof BetterSqlite3) {
        this.db = new Database(getIptvnatorDatabasePath());
        this.db.pragma('busy_timeout = 5000');

        this.deleteOrphanChannelsForSourceStmt = this.db.prepare(`
            DELETE FROM epg_channels
            WHERE source_url = ?
              AND NOT EXISTS (
                  SELECT 1
                  FROM epg_programs
                  WHERE epg_programs.channel_id = epg_channels.id
              )
              AND NOT EXISTS (
                  SELECT 1 FROM epg_channel_sources
                  WHERE epg_channel_sources.channel_id = epg_channels.id
              )
        `);
    }

    run(sourceUrl: string): void {
        const normalizedSourceUrl = sourceUrl.trim();
        if (!normalizedSourceUrl) {
            return;
        }

        const forgetSource = this.db.transaction((url: string) => {
            this.db
                .prepare('DELETE FROM epg_channel_sources WHERE source_url = ?')
                .run(url);
            this.deleteOrphanChannelsForSourceStmt.run(url);
        });
        const clearOnlySource = this.db.transaction((url: string): boolean => {
            // Capture affected IDs while removed-source provenance still exists.
            restoreSurvivingChannelMetadata(this.db, url);
            // Asked once the write lock is held: no other import can publish.
            if (hasProgrammesOfOtherSources(this.db, url)) return false;
            removeEveryProgramme(this.db);
            forgetSource(url);
            return true;
        });

        const cleared = withoutForeignKeys(this.db, () =>
            clearOnlySource(normalizedSourceUrl)
        );
        if (cleared) return;
        removeProgrammesOfSource(this.db, normalizedSourceUrl);
        forgetSource(normalizedSourceUrl);
    }

    close(): void {
        this.db.close();
    }
}
