/**
 * Far above SCHEMA_GENERATION (libs/shared/database/src/lib/schema-generation.ts;
 * not imported: its library's entry loads better-sqlite3), so a raise
 * of it never turns this base into one the app knows. The exact edge, one
 * above SCHEMA_GENERATION, is database-open-guard.spec.ts's.
 */
const FAR_NEWER_GENERATION = 1000;

/**
 * 4-24 b: an empty SQLite base whose header says it was written by a newer
 * Aurora — its generation in `user_version` (offset 60, big-endian), one page
 * of 4096 bytes holding an empty schema, a rollback journal (no `-wal`).
 * Written byte by byte: the Playwright runner has no better-sqlite3 build of
 * its own (the app's is built for Electron). The layout is SQLite's file
 * format, https://www.sqlite.org/fileformat2.html, « The Database Header ».
 */
export function newerGenerationBase(generation = FAR_NEWER_GENERATION): Buffer {
    const page = Buffer.alloc(4096);
    page.write('SQLite format 3\0', 0, 'latin1');
    page.writeUInt16BE(4096, 16); // page size
    page[18] = 1; // file format write version: rollback journal
    page[19] = 1; // file format read version
    page[20] = 0; // reserved bytes per page
    page[21] = 64; // maximum embedded payload fraction
    page[22] = 32; // minimum embedded payload fraction
    page[23] = 32; // leaf payload fraction
    page.writeUInt32BE(1, 24); // file change counter
    page.writeUInt32BE(1, 28); // database size, in pages
    page.writeUInt32BE(4, 44); // schema format
    page.writeUInt32BE(1, 56); // text encoding: UTF-8
    page.writeUInt32BE(generation, 60); // user_version
    page.writeUInt32BE(1, 92); // version-valid-for: the change counter
    page.writeUInt32BE(3045000, 96); // the SQLite that wrote it
    page[100] = 0x0d; // sqlite_schema: a leaf table page, no cell
    page.writeUInt16BE(4096, 105); // its cell content area: from the end
    return page;
}
