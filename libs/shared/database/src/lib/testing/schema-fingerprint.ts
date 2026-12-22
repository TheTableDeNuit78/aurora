import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';

interface SchemaObject {
    type: string;
    name: string;
    tbl_name: string;
    sql: string | null;
}

/**
 * 4-24 b: the schema a base holds, as one hash — each object's type, name,
 * table and SQL (`sqlite_schema`, SQLite's own objects left out), then the
 * keys the data migrations mark in `app_state`. SQLite keeps each statement's
 * text as written, so its runs of spaces and line breaks are folded into one
 * space: a comment in the code, prettier, or a statement split on other lines
 * does not change the hash (no false red); a table, a column, an index, a
 * trigger or a new data migration does. The shadow tables a virtual table
 * keeps (FTS5's `_data`, `_idx`…) are left out: SQLite writes them, a new
 * SQLite may write them otherwise, and their virtual table's own statement
 * is in.
 */
export function schemaFingerprint(connection: Database.Database): string {
    const shadows = new Set(
        (connection.pragma('table_list') as { name: string; type: string }[])
            .filter((table) => table.type === 'shadow')
            .map((table) => table.name)
    );
    const objects = (
        connection
            .prepare(
                `SELECT type, name, tbl_name, sql FROM sqlite_schema
                 WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
                 ORDER BY type, name`
            )
            .all() as SchemaObject[]
    )
        .filter((object) => !shadows.has(object.tbl_name))
        .map((object) => ({
            ...object,
            sql:
                object.sql === null
                    ? null
                    : object.sql.replace(/\s+/g, ' ').trim(),
        }));
    const marks = connection
        .prepare(`SELECT key FROM app_state ORDER BY key`)
        .all();
    return createHash('sha256')
        .update(JSON.stringify({ objects, marks }))
        .digest('hex');
}
