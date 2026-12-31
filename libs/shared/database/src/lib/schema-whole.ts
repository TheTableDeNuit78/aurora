import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { SCHEMA_FINGERPRINTS, SCHEMA_GENERATION } from './schema-generation';

/**
 * 5-LANCEMENT-SCHEMA-REJOUE-F4: a base whose schema is whole says so in its
 * own header, and the next start leaves it alone. The tables and the
 * migrations were run again at every start — 124 statements for nothing on a
 * base already up to date, and the page's first request waited behind them.
 *
 * The mark is a hash of what the base holds (each object's type, name, table
 * and SQL), of this app's generation and its schema's fingerprint, and of the
 * SQLite that reads it (a newer one may fold what an older could not:
 * `upgradeContentTitleFtsTokenizer`). Anything that changes one of them — an
 * Aurora with a new schema or a new data migration (its mark in `app_state`
 * is in the fingerprint), a table or a trigger gone, a table the app adds
 * later — makes the mark wrong, and the whole setup runs again.
 *
 * It lives in `application_id`, 32 free bits of the file's header beside
 * `user_version`: a row of `app_state` would be a new mark of the schema (its
 * fingerprint counts them), and would travel with a copy of his tables.
 */
type SchemaReader = Pick<Database.Database, 'pragma' | 'prepare'>;

function schemaMark(connection: SchemaReader): number {
    const hash = createHash('sha256').update(
        JSON.stringify([
            SCHEMA_GENERATION,
            SCHEMA_FINGERPRINTS[SCHEMA_GENERATION],
            connection.prepare('SELECT sqlite_version() AS version').get(),
        ])
    );
    const objects = connection
        .prepare(
            'SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name'
        )
        .all();
    // 0 is a base without a mark.
    return hash.update(JSON.stringify(objects)).digest().readInt32BE(0) || 1;
}

function isSchemaWhole(connection: SchemaReader): boolean {
    const read = (name: string) =>
        connection.pragma(name, { simple: true }) as number;
    const mark = read('application_id');
    return (
        mark !== 0 &&
        read('user_version') === SCHEMA_GENERATION &&
        mark === schemaMark(connection)
    );
}

let failedSteps = 0;

/**
 * A step of the setup failed and the app runs on without it (each one warns
 * where it is): the base is not marked, so the next start tries it again.
 */
export function noteSchemaStepFailed(): void {
    failedSteps += 1;
}

/** Runs `setUp`: true when each of its steps passed. */
export function everyStepPasses(setUp: () => void): boolean {
    failedSteps = 0;
    setUp();
    return failedSteps === 0;
}

/**
 * Runs `setUp` unless the base already says its schema is whole. True when it
 * ran.
 */
export function setUpSchemaUnlessWhole(
    connection: SchemaReader,
    setUp: () => void
): boolean {
    if (isSchemaWhole(connection)) return false;
    // No mark until this setup ends well: the old one would fit again if the
    // base went back to the objects it had, a failed step never tried again.
    forgetWholeSchema(connection);
    if (everyStepPasses(setUp)) {
        connection.pragma(`application_id = ${schemaMark(connection)}`);
    }
    return true;
}

/**
 * Rows of another base were put into this one (`restoreFromUpdateCopy`): the
 * next start runs the data migrations on them.
 */
export function forgetWholeSchema(connection: SchemaReader): void {
    connection.pragma('application_id = 0');
}
