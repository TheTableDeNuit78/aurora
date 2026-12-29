import type BetterSqlite3 from 'better-sqlite3';
import {
    hasProgrammesOfOtherSources,
    inShortTransactions,
} from './epg-programme-removal';
import type { ParsedChannel, ParsedProgram } from './epg-streaming-parser';

type StagedChannel = { sequence: number; payload: string };
type StagedProgramme = { place: number } & ProgrammeRow;
/** Its last row in `epg_import_changed`, none when it only loses some. */
type ChannelToWrite = { id: string; last: number | null };

/** The channels the import took programmes from (3R-GUIDE-PUBLICATION-…-F4). */
const EMPTIED = 'SELECT channel_id FROM temp.epg_import_gone';

/** A programme as `epg_programs` stores it, without its source. */
export interface ProgrammeRow {
    channel_id: string;
    start: string;
    stop: string;
    title: string;
    description: string | null;
    category: string | null;
    icon_url: string | null;
    rating: string | null;
    episode_num: string | null;
}

/** With the source, a channel, a start and a title name one programme. */
const IDENTITY = ['channel_id', 'start', 'title'] as const;
const DETAILS = [
    'stop',
    'description',
    'category',
    'icon_url',
    'rating',
    'episode_num',
] as const;
const COLUMNS = [...IDENTITY, ...DETAILS];

export function programmeRow(program: ParsedProgram): ProgrammeRow {
    return {
        channel_id: program.channel,
        start: program.start,
        stop: program.stop,
        title: program.title?.[0]?.value || 'Unknown',
        description: program.desc?.[0]?.value || null,
        category: program.category?.[0]?.value || null,
        icon_url: program.icon?.[0]?.src || null,
        rating: program.rating?.[0]?.value || null,
        episode_num: program.episodeNum?.[0]?.value || null,
    };
}

export interface EpgImportTarget {
    /** One the guide may not know yet: what it knows of another stays. */
    addChannel(row: ParsedChannel): void;
    /** `emptied` selects the channels that lost programmes to this import. */
    replaceChannels(rows: ParsedChannel[], emptied: string): void;
    insertChannels(rows: ParsedChannel[]): void;
    insertProgrammes(rows: ProgrammeRow[]): void;
}

/**
 * Keeps streamed batches off the live guide until the XML is read to its end,
 * then publishes them.
 *
 * A write shuts every other writer out (a favourite, a resume point: they give
 * up after their 5 s `busy_timeout`), and a refreshed guide mostly repeats what
 * the live one holds: 650,000 programmes, of which a day or two are new. So the
 * two are compared first, while anyone can still write, and only the rows that
 * differ are written, in short transactions: a channel's old and new programmes
 * change places in one go, and a reader finds each channel whole. The channels'
 * own rows come last, with the date that calls the source fresh: cut short
 * before, the next refresh writes what is left
 * (3R-GUIDE-PUBLICATION-TIENT-LA-BASE-F4).
 */
export class EpgImportStaging {
    private committed = false;
    /** The live programmes of the source, once the differences are written. */
    private expectedRows = 0;
    private readonly stageChannels: (rows: ParsedChannel[]) => void;
    private readonly stageProgrammes: (rows: ParsedProgram[]) => void;

    constructor(
        private readonly db: BetterSqlite3.Database,
        private readonly sourceUrl: string,
        private readonly target: EpgImportTarget
    ) {
        // Connection-private, file-backed tables keep JS memory bounded and
        // hold no live-database write lock while the source is downloading.
        db.pragma('temp_store = FILE');
        db.pragma('temp.cache_size = -16384');
        db.exec(`
            CREATE TEMP TABLE epg_import_channels (
                sequence INTEGER PRIMARY KEY, id TEXT NOT NULL, payload TEXT NOT NULL
            );
            CREATE INDEX temp.epg_import_channels_id ON epg_import_channels (id);
            CREATE TEMP TABLE epg_import_programmes (
                sequence INTEGER PRIMARY KEY, ${COLUMNS.join(', ')},
                UNIQUE (${IDENTITY.join(', ')})
            );
            CREATE TEMP TABLE epg_import_known (
                sequence INTEGER PRIMARY KEY, id INTEGER NOT NULL, same INTEGER NOT NULL
            );
            CREATE TEMP TABLE epg_import_changed (
                place INTEGER PRIMARY KEY, sequence INTEGER NOT NULL, channel_id TEXT NOT NULL
            );
            CREATE TEMP TABLE epg_import_gone (
                channel_id TEXT NOT NULL, id INTEGER NOT NULL, PRIMARY KEY (channel_id, id)
            ) WITHOUT ROWID;
        `);
        const insertChannel = db.prepare(
            'INSERT INTO epg_import_channels (id, payload) VALUES (?, ?)'
        );
        this.stageChannels = db.transaction((rows: ParsedChannel[]) => {
            for (const row of rows)
                insertChannel.run(row.id, JSON.stringify(row));
        });
        // A feed that gives a programme twice: its last details win.
        const insertProgramme = db.prepare(`
            INSERT INTO epg_import_programmes (${COLUMNS.join(', ')})
            VALUES (${COLUMNS.map((column) => `@${column}`).join(', ')})
            ON CONFLICT(${IDENTITY.join(', ')}) DO UPDATE SET
                ${DETAILS.map((column) => `${column} = excluded.${column}`).join(', ')}
        `);
        this.stageProgrammes = db.transaction((rows: ParsedProgram[]) => {
            for (const row of rows) insertProgramme.run(programmeRow(row));
        });
    }

    insertChannels(rows: ParsedChannel[]): void {
        this.assertPending();
        this.stageChannels(rows);
    }

    insertPrograms(rows: ParsedProgram[]): void {
        this.assertPending();
        this.stageProgrammes(rows);
    }

    commit(): void {
        this.assertPending();
        // A feed without a channel leaves the guide as it is.
        if (this.db.prepare('SELECT 1 FROM temp.epg_import_channels').get()) {
            this.compare();
            inShortTransactions(this.db, this.channelByChannel());
            this.db.transaction(() => this.publishChannels()).immediate();
        }
        this.committed = true;
        // Closing the owning connection discards all temporary rows, including
        // after a parse error, failed commit or worker termination.
    }

    private publishChannels(): void {
        // The write lock is held from here on. A guide emptied since the
        // comparison must come back whole, not only its differences.
        if (this.countLiveProgrammes() < this.expectedRows) {
            this.compare();
            const publishNext = this.channelByChannel();
            while (publishNext());
        }
        const select = this.db.prepare(
            'SELECT sequence, payload FROM temp.epg_import_channels WHERE sequence > ? ORDER BY sequence LIMIT 100'
        );
        for (let sequence = 0; ;) {
            const batch = select.all(sequence) as StagedChannel[];
            if (batch.length === 0) return;
            const rows = batch.map(
                (row) => JSON.parse(row.payload) as ParsedChannel
            );
            if (sequence === 0) this.target.replaceChannels(rows, EMPTIED);
            else this.target.insertChannels(rows);
            sequence = batch[batch.length - 1].sequence;
        }
    }

    /** Publishes the next channel at each call; false once none is left. */
    private channelByChannel(): () => boolean {
        const { db, target } = this;
        const channels = db
            .prepare(
                `SELECT channel_id AS id, max(last) AS last FROM (
                     SELECT channel_id, max(place) AS last
                     FROM temp.epg_import_changed GROUP BY channel_id
                     UNION ALL
                     SELECT DISTINCT channel_id, NULL FROM temp.epg_import_gone
                 ) GROUP BY channel_id ORDER BY channel_id`
            )
            .all() as ChannelToWrite[];
        const declared = db.prepare(
            'SELECT payload FROM temp.epg_import_channels WHERE id = ? ORDER BY sequence DESC'
        );
        const removeGone = db.prepare(
            'DELETE FROM main.epg_programs WHERE id IN (SELECT id FROM temp.epg_import_gone WHERE channel_id = ?)'
        );
        const changed = db.prepare(
            `SELECT changed.place, staged.* FROM temp.epg_import_changed AS changed
             CROSS JOIN temp.epg_import_programmes AS staged USING (sequence)
             WHERE changed.place > ? AND changed.place <= ?
             ORDER BY changed.place LIMIT 1000`
        );
        let next = 0;
        let place = 0;
        return () => {
            const channel = channels[next++];
            if (!channel) return false;
            removeGone.run(channel.id);
            if (channel.last !== null) {
                const { payload } = declared.get(channel.id) as StagedChannel;
                target.addChannel(JSON.parse(payload) as ParsedChannel);
                while (place < channel.last) {
                    const rows = changed.all(
                        place,
                        channel.last
                    ) as StagedProgramme[];
                    target.insertProgrammes(rows);
                    place = rows[rows.length - 1].place;
                }
            }
            return next < channels.length;
        };
    }

    /**
     * What the publication has to write: the staged programmes that are new or
     * whose details changed, and the live ones a refresh drops — today's, the
     * coming ones and those past the 7-day archive — that the feed no longer
     * gives. Programmes of a channel the feed does not declare do not count.
     */
    private compare(): void {
        const { db, sourceUrl } = this;
        const live = this.countLiveProgrammes();
        db.transaction(() => {
            db.exec(`
                DELETE FROM temp.epg_import_known;
                DELETE FROM temp.epg_import_changed;
                DELETE FROM temp.epg_import_gone;
                DELETE FROM temp.epg_import_programmes WHERE channel_id NOT IN
                    (SELECT id FROM temp.epg_import_channels);
            `);
            db.prepare(
                `INSERT OR IGNORE INTO temp.epg_import_known (sequence, id, same)
                 SELECT staged.sequence, live.id,
                     ${DETAILS.map((column) => `staged.${column} IS live.${column}`).join(' AND ')}
                 FROM temp.epg_import_programmes AS staged
                 CROSS JOIN main.epg_programs AS live
                 WHERE ${IDENTITY.map((column) => `live.${column} = staged.${column}`).join(' AND ')}
                   AND live.source_url = ?`
            ).run(sourceUrl);
            db.exec(`
                INSERT INTO temp.epg_import_changed (sequence, channel_id)
                SELECT sequence, channel_id FROM temp.epg_import_programmes
                WHERE sequence NOT IN
                    (SELECT sequence FROM temp.epg_import_known WHERE same)
                ORDER BY channel_id, sequence
            `);
            db.prepare(
                `INSERT INTO temp.epg_import_gone (channel_id, id)
                 SELECT channel_id, id FROM main.epg_programs
                 WHERE source_url = ?
                   AND (start >= date('now') OR start < date('now', '-7 days'))
                   AND id NOT IN (SELECT id FROM temp.epg_import_known)`
            ).run(sourceUrl);
        })();
        const { gone, added } = db
            .prepare(
                `SELECT (SELECT count(*) FROM temp.epg_import_gone) AS gone,
                     (SELECT count(*) FROM temp.epg_import_programmes)
                     - (SELECT count(*) FROM temp.epg_import_known) AS added`
            )
            .get() as { gone: number; added: number };
        this.expectedRows = live - gone + added;
    }

    /**
     * Alone in the guide, the source has every programme: SQLite counts a
     * whole table by the pages of its smallest index, no row read.
     */
    private countLiveProgrammes(): number {
        const { db, sourceUrl } = this;
        const count = 'SELECT count(*) AS live FROM epg_programs';
        const { live } = (
            hasProgrammesOfOtherSources(db, sourceUrl)
                ? db.prepare(`${count} WHERE source_url = ?`).get(sourceUrl)
                : db.prepare(count).get()
        ) as { live: number };
        return live;
    }

    private assertPending(): void {
        if (this.committed) throw new Error('EPG import has already committed');
    }
}
