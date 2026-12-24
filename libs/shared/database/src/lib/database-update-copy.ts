import Database from 'better-sqlite3';
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { BACKUP_OUTBOX_TABLE } from './backup-outbox';
import { setAsideFolderName } from './database-file-guard';
import {
    SCHEMA_GENERATION,
    type RestorableUpdateCopy,
} from './schema-generation';
import { forgetWholeSchema } from './schema-whole';

/**
 * 4-24 d (idea 32, Hugo, 9 Dec 2026 at 20:32: « 32 oui » — « la base est
 * copiée avant chaque mise à jour pour pouvoir revenir en arrière »).
 *
 * What re-downloads on its own — the provider's catalogue, the guide, TMDB —
 * is 97.89 % of the bytes of a real base (938 MB; measure 4 c, 16 Dec 2026 at
 * 00:51). The copy leaves it out: 16 MB in 102 ms instead of 938 MB in 484 ms
 * for a copy of the whole file (the old Aurora's way, two kept: ~1.9 GB).
 *
 * Every other table is copied, a new one included: a table nobody classified
 * costs bytes, never data. `database-update-copy.spec.ts` keeps the list
 * honest — each table of a fresh base is classified, here or in OWN_TABLES.
 */
export const CATALOGUE_TABLES: ReadonlySet<string> = new Set([
    'categories',
    'content',
    'content_title_fts',
    'epg_channel_mappings',
    'epg_channel_sources',
    'epg_channels',
    'epg_programs',
    'epg_programs_fts',
    'tmdb_metadata',
    'xtream_detail_answers',
]);

/**
 * His own: what no refresh brings back. Not read by the copy (it takes all
 * that is not catalogue); the spec checks that each table is in one list.
 */
export const OWN_TABLES: ReadonlySet<string> = new Set([
    'activity_local_records',
    'activity_server_receipts',
    'activity_server_states',
    'app_state',
    'backup_outbox',
    'download_archive_finalizations',
    'downloads',
    'favorite_local_records',
    'favorite_server_receipts',
    'favorite_server_states',
    'favorites',
    'heard_french',
    'heard_french_kept',
    'heard_french_link',
    'heard_french_taken',
    'heard_french_tracks',
    'history_local_records',
    'history_server_clocks',
    'history_server_receipts',
    'history_server_states',
    'playback_positions',
    'playlists',
    'recently_viewed',
    'recordings',
    'vod_source_pins',
]);

const OUTBOX = BACKUP_OUTBOX_TABLE;
const APP_STATE = 'app_state';
/** « This catalog was imported » (`xtream-import-status:<account>:<type>`). */
const IMPORT_STATUS = 'xtream-import-status:%';

/** FTS5 keeps its index in shadow tables: rebuilt, never copied. */
const FTS_SHADOW = /^(content_title_fts|epg_programs_fts)_/;

export function isCatalogueTable(name: string): boolean {
    return (
        CATALOGUE_TABLES.has(name) ||
        FTS_SHADOW.test(name) ||
        name.startsWith('sqlite_')
    );
}

export const UPDATE_COPY_PREFIX = 'avant-mise-a-jour';
export const UPDATE_COPIES_KEPT = 2;
const UPDATE_COPY_NAME = /^avant-mise-a-jour-[\d_-]+\.db$/;

interface SchemaTable {
    name: string;
    sql: string;
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** `CREATE TABLE x (…)` of the source, made in the copy's own schema. */
function createIn(
    target: Database.Database,
    schema: string,
    table: SchemaTable
): void {
    target.exec(
        table.sql.replace(
            /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"(?:[^"]|"")+"|\[[^\]]+\]|`[^`]+`|[^\s(]+)/i,
            `CREATE TABLE ${schema}.${quote(table.name)}`
        )
    );
}

/**
 * His tables, and the catalogue rows they point at (a favourite, a « recently
 * viewed », a source pin name `content.id`): without them a favourite taken
 * back would point at nothing until the next refresh.
 */
function copyOwnTables(copy: Database.Database): number {
    const tables = copy
        .prepare(
            "SELECT name, sql FROM source.sqlite_schema WHERE type = 'table' AND sql IS NOT NULL"
        )
        .all() as SchemaTable[];
    const own = tables.filter(
        (table) =>
            !isCatalogueTable(table.name) &&
            !/^CREATE\s+VIRTUAL/i.test(table.sql)
    );
    const byName = new Map(tables.map((table) => [table.name, table]));
    // His rows, not tables: a base with nothing of his would make a copy
    // that pushes a real one out of the two kept. Not his: the marks each
    // migration leaves in `app_state` (`migration:…`, a fresh base has them
    // all) and the outbox alone (a queue of changes kept in the other tables).
    let rows = 0;
    copy.transaction(() => {
        for (const table of own) {
            createIn(copy, 'main', table);
            const copied = copy
                .prepare(
                    `INSERT INTO main.${quote(table.name)} SELECT * FROM source.${quote(table.name)}`
                )
                .run().changes;
            if (table.name === APP_STATE) {
                rows += Number(
                    copy
                        .prepare(
                            `SELECT count(*) FROM main.${APP_STATE} WHERE key NOT LIKE 'migration:%'`
                        )
                        .pluck()
                        .get()
                );
            } else if (table.name !== OUTBOX) {
                rows += copied;
            }
        }
        const pointing = own.filter((table) =>
            (
                copy.pragma(`source.table_info(${quote(table.name)})`) as {
                    name: string;
                }[]
            ).some((column) => column.name === 'content_id')
        );
        const content = byName.get('content');
        const categories = byName.get('categories');
        if (!pointing.length || !content || !categories) return;
        createIn(copy, 'main', categories);
        createIn(copy, 'main', content);
        const ids = pointing
            .map(
                (table) => `SELECT content_id FROM source.${quote(table.name)}`
            )
            .join(' UNION ');
        copy.exec(
            `INSERT INTO main.content SELECT * FROM source.content WHERE id IN (${ids})`
        );
        copy.exec(
            'INSERT INTO main.categories SELECT * FROM source.categories WHERE id IN (SELECT category_id FROM main.content)'
        );
    })();
    return rows;
}

/**
 * Before an update writes to the base (its generation below
 * SCHEMA_GENERATION), his tables go into
 * `databases/avant-mise-a-jour-<date>.db`, the file's generation in its
 * `user_version`; the two newest are kept. Written under a `.partielle` name,
 * renamed once whole: a cut-off copy is never kept, nor counted among the
 * two. Never stops the update: no room, or any error → said in the log, no
 * copy, the update goes on (the old Aurora did the same).
 * Returns the copy, or `null`.
 */
export function copyBeforeUpdate(
    filePath: string,
    generation: number,
    when = new Date()
): string | null {
    const folder = dirname(filePath);
    const first = join(folder, setAsideFolderName(UPDATE_COPY_PREFIX, when));
    let target = `${first}.db`;
    for (let n = 2; fs.existsSync(target); n++) target = `${first}-${n}.db`;
    const partial = `${target}.partielle`;
    let copy: Database.Database | undefined;
    try {
        fs.rmSync(partial, { force: true });
        copy = new Database(partial);
        // His tables come without their catalogue parents (keys off: the
        // copy is never written to again).
        copy.pragma('foreign_keys = OFF');
        copy.prepare('ATTACH DATABASE ? AS source').run(filePath);
        const copied = copyOwnTables(copy);
        copy.exec('DETACH DATABASE source');
        if (!copied) {
            // Nothing of his yet (a base that never set up): no copy, and
            // never one that pushes a real copy out of the two kept.
            copy.close();
            copy = undefined;
            fs.rmSync(partial, { force: true });
            return null;
        }
        copy.pragma(`user_version = ${Math.trunc(generation)}`);
        copy.close();
        copy = undefined;
        fs.renameSync(partial, target);
    } catch (error) {
        try {
            copy?.close();
        } catch {
            /* already closed */
        }
        try {
            fs.rmSync(partial, { force: true });
        } catch {
            /* a later start clears it */
        }
        console.error('[DB] No copy before the update; it goes on:', error);
        return null;
    }
    pruneUpdateCopies(folder);
    return target;
}

/**
 * The two newest copies stay (their names sort by date); a `.partielle` an
 * earlier start left cut off goes (one copy runs at a time, at the start).
 */
export function pruneUpdateCopies(folder: string): void {
    const names = fs.readdirSync(folder);
    const copies = names
        .filter((name) => UPDATE_COPY_NAME.test(name))
        .sort()
        .reverse();
    const cutOff = names.filter(
        (name) =>
            UPDATE_COPY_NAME.test(name.replace(/\.partielle$/, '')) &&
            name.endsWith('.partielle')
    );
    for (const name of [...copies.slice(UPDATE_COPIES_KEPT), ...cutOff]) {
        try {
            fs.rmSync(join(folder, name), { force: true });
        } catch (error) {
            console.error('[DB] An old copy stays:', name, error);
        }
    }
}

export interface UpdateCopy {
    path: string;
    /** The generation of the base it was taken from. */
    generation: number;
}

/** The copies, newest first, with the generation each was taken from. */
export function listUpdateCopies(filePath: string): UpdateCopy[] {
    const folder = dirname(filePath);
    const found: UpdateCopy[] = [];
    for (const name of fs
        .readdirSync(folder)
        .filter((entry) => UPDATE_COPY_NAME.test(entry))
        .sort()
        .reverse()) {
        const path = join(folder, name);
        let reader: Database.Database | undefined;
        try {
            reader = new Database(path, {
                readonly: true,
                fileMustExist: true,
            });
            found.push({
                path,
                generation: reader.pragma('user_version', {
                    simple: true,
                }) as number,
            });
        } catch (error) {
            console.error('[DB] A copy cannot be read:', name, error);
        } finally {
            reader?.close();
        }
    }
    return found;
}

const TAKEN_AT =
    /(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})(?:-\d+)?\.db$/;

/**
 * The newest copy of a generation this version knows (a newer Aurora made
 * it before its own update): what « Reprendre tes données du … » takes back
 * when the base is of a newer Aurora. `null`: none.
 */
export function restorableUpdateCopy(
    filePath: string
): RestorableUpdateCopy | null {
    let copies: UpdateCopy[];
    try {
        copies = listUpdateCopies(filePath);
    } catch (error) {
        console.error('[DB] The copies cannot be listed:', error);
        return null;
    }
    for (const copy of copies) {
        if (copy.generation > SCHEMA_GENERATION) continue;
        const parts = TAKEN_AT.exec(copy.path);
        if (!parts) continue;
        const [year, month, day, hours, minutes, seconds] = parts
            .slice(1, 7)
            .map(Number);
        return {
            path: copy.path,
            takenAt: new Date(year, month - 1, day, hours, minutes, seconds),
        };
    }
    return null;
}

/** The outbox's last number: its counter is never lowered. */
function outboxSeq(connection: Database.Database): number {
    try {
        return Number(
            connection
                .prepare(`SELECT coalesce(max(seq), 0) FROM main.${OUTBOX}`)
                .pluck()
                .get() ?? 0
        );
    } catch {
        return 0;
    }
}

/**
 * « Reprendre tes données du … »: his tables back into a fresh base, column
 * by column as both know them (the copy may be of an older generation).
 *
 * The catalogue stays out of the copy, so the marks that say it was imported
 * stay out of the base (3R-REPRENDRE-DONNEES-CATALOGUE-F5): with them, Films
 * showed the one film a favourite named, and nothing loaded the others. Without
 * them each account is a new one: its catalogue is prepared at once
 * (`xtream-first-import-runtime.ts`), or imported when the account is opened.
 */
export function restoreFromUpdateCopy(
    connection: Database.Database,
    copyPath: string
): void {
    const keys = connection.pragma('foreign_keys', { simple: true }) as number;
    connection.pragma('foreign_keys = OFF');
    let attached = false;
    try {
        connection.prepare('ATTACH DATABASE ? AS copy').run(copyPath);
        attached = true;
        const columnsOf = (schema: string, table: string) =>
            (
                connection.pragma(`${schema}.table_info(${quote(table)})`) as {
                    name: string;
                }[]
            ).map((column) => column.name);
        const tables = (
            connection
                .prepare(
                    "SELECT name FROM copy.sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
                )
                .all() as { name: string }[]
        ).map(({ name }) => name);
        const putBack = (table: string) => {
            const here = new Set(columnsOf('main', table));
            // A table this schema dropped since: nothing to put back.
            if (!here.size) return;
            const both = columnsOf('copy', table)
                .filter((column) => here.has(column))
                .map(quote)
                .join(', ');
            if (!both) return;
            const kept =
                table === APP_STATE
                    ? ` WHERE key NOT LIKE '${IMPORT_STATUS}'`
                    : '';
            connection.exec(
                `INSERT OR REPLACE INTO main.${quote(table)} (${both}) SELECT ${both} FROM copy.${quote(table)}${kept}`
            );
        };
        connection.transaction(() => {
            // As the read-back from Firebase does (backup-restore-items.ts:
            // 431-432): the marks the triggers post while rows come back are
            // taken back — else all would leave again, dated today, over
            // what the newer version already sent. The copy's own marks
            // (changes not sent yet when it was taken) come back as they were.
            const before = outboxSeq(connection);
            for (const table of tables) {
                if (table !== OUTBOX) putBack(table);
            }
            connection
                .prepare(`DELETE FROM main.${OUTBOX} WHERE seq > ?`)
                .run(before);
            if (tables.includes(OUTBOX)) putBack(OUTBOX);
            forgetWholeSchema(connection);
        })();
    } finally {
        // A copy that is no base fails to attach: the keys come back on too.
        if (attached) connection.exec('DETACH DATABASE copy');
        connection.pragma(`foreign_keys = ${keys ? 'ON' : 'OFF'}`);
    }
}
