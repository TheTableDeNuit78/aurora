import type Database from 'better-sqlite3';
import { SEARCH_INDEX_LETTER_FOLDS } from '@iptvnator/shared/interfaces';

/**
 * 3R-RECHERCHE-PC-OE-I-SANS-POINT-F5 (Hugo, 9 Dec 2026: « si je mets pas
 * d'accent … il ne trouve pas »): the title index holds each title with the
 * letters the trigram tokenizer cannot fold already folded
 * (`SEARCH_INDEX_LETTER_FOLDS`: « Cœur » → « Coeur », « Białystok » →
 * « Bialystok », « TF1 ᴴᴰ » → « TF1 hd »), as `foldSearchIndexLetters` folds
 * the words searched: « coeur » and « cœur » find « Cœur ».
 *
 * Plain SQL, no function of the app: every connection that writes `content`
 * (the worker, the EPG's, the tests') keeps the index triggers working
 * without registering one. A title of printable ASCII — most of them — skips
 * the replacements.
 */
const sqlString = (value: string): string => `'${value.replace(/'/g, "''")}'`;

export function contentTitleFoldSql(column: string): string {
    const replaced = SEARCH_INDEX_LETTER_FOLDS.reduce(
        (expression, [letter, typed]) =>
            `replace(${expression}, ${sqlString(letter)}, ${sqlString(typed)})`,
        column
    );
    return `CASE WHEN ${column} GLOB '*[^ -~]*' THEN ${replaced} ELSE ${column} END`;
}

/**
 * The titles as the index reads them. The index is an external-content
 * table on this view (`content='content_title_folded'`): its 'rebuild' and
 * its integrity check read the titles back from here, so its triggers write
 * exactly what the view gives. The view adds nothing to the database file.
 */
export const CONTENT_TITLE_FOLDED_VIEW_SQL = `CREATE VIEW IF NOT EXISTS content_title_folded AS SELECT id, ${contentTitleFoldSql('title')} AS title FROM content`;

/** The index's content: the folded titles, or the raw ones before the fold. */
export const CONTENT_TITLE_FOLDED_SOURCE = `content='content_title_folded'`;

/**
 * The title a trigger writes into the index: folded when the index reads the
 * view; as it is when it still reads `content` — a database whose upgrade
 * could not run, whose index must keep receiving what it was built from (an
 * external-content 'delete' that does not match corrupts the index).
 */
const indexedTitle = (row: 'new' | 'old', folded: boolean): string =>
    folded ? contentTitleFoldSql(`${row}.title`) : `${row}.title`;

export function contentTitleFtsInsertTrigger(folded: boolean): string {
    return `CREATE TRIGGER IF NOT EXISTS content_title_fts_ai AFTER INSERT ON content BEGIN
      INSERT INTO content_title_fts(rowid, title)
      VALUES (new.id, ${indexedTitle('new', folded)});
  END`;
}

export function contentTitleFtsDeleteTrigger(folded: boolean): string {
    return `CREATE TRIGGER IF NOT EXISTS content_title_fts_ad AFTER DELETE ON content BEGIN
      INSERT INTO content_title_fts(content_title_fts, rowid, title)
      VALUES ('delete', old.id, ${indexedTitle('old', folded)});
  END`;
}

/**
 * The title index reads `id` (its rowid) and `title`, nothing else, so its
 * update trigger fires on those two columns alone. Fired on every UPDATE of
 * `content`, it deleted then re-inserted the row's title in the trigram index
 * whenever a backdrop, a TMDB id, a year or a category was written: up to
 * 21 ms for a single row of the series backdrop fill (window 4, 27 Nov 2026,
 * C158 a). An existing database keeps the trigger it was created with, so
 * `narrowContentTitleFtsUpdateTrigger` replaces it there.
 */
export function contentTitleFtsUpdateTrigger(folded: boolean): string {
    return `CREATE TRIGGER IF NOT EXISTS content_title_fts_au AFTER UPDATE OF id, title ON content BEGIN
      INSERT INTO content_title_fts(content_title_fts, rowid, title)
      VALUES ('delete', old.id, ${indexedTitle('old', folded)});
      INSERT INTO content_title_fts(rowid, title)
      VALUES (new.id, ${indexedTitle('new', folded)});
  END`;
}

function liveSql(sqliteDb: Database.Database): Map<string, string> {
    const rows = sqliteDb
        .prepare(
            `SELECT name, sql FROM sqlite_master WHERE name IN ('content_title_folded', 'content_title_fts', 'content_title_fts_ai', 'content_title_fts_ad', 'content_title_fts_au')`
        )
        .all() as { name?: unknown; sql?: unknown }[];
    return new Map(
        rows.flatMap(({ name, sql }) =>
            typeof name === 'string' && typeof sql === 'string'
                ? [[name, sql] as const]
                : []
        )
    );
}

/**
 * Whether the live index, its view and its three triggers fold the titles by
 * today's table — read from their stored SQL, not from a record: a table
 * that grows in a later version, or a piece recreated by `createTables`
 * beside older ones, would otherwise leave the index and its triggers apart.
 */
export function contentTitleIndexFoldIsCurrent(
    sqliteDb: Database.Database
): boolean {
    const live = liveSql(sqliteDb);
    const holds = (name: string, ...parts: string[]): boolean =>
        parts.every((part) => live.get(name)?.includes(part) === true);
    const oldTitle = contentTitleFoldSql('old.title');
    const newTitle = contentTitleFoldSql('new.title');

    return (
        holds('content_title_folded', contentTitleFoldSql('title')) &&
        holds('content_title_fts', CONTENT_TITLE_FOLDED_SOURCE) &&
        holds('content_title_fts_ai', newTitle) &&
        holds('content_title_fts_ad', oldTitle) &&
        holds('content_title_fts_au', oldTitle, newTitle)
    );
}

/**
 * 5-RECHERCHE-FILTRES-F3 (22 Dec 2026): whether the live index holds every
 * title folded as a search folds its words, for a search that reads the titles
 * it gives and no other. An open that could not upgrade it (a full disk)
 * leaves it empty, with « Noël » under its accent only, with « Cœur » under
 * its « œ » (it reads the raw titles), or behind the view of an older table of
 * letters. The index that folds accents and its view are created and filled in
 * one transaction (connection.ts, `upgradeContentTitleFtsTokenizer`).
 */
const WHOLE_INDEX_PARTS = ['remove_diacritics', CONTENT_TITLE_FOLDED_SOURCE]
    .map((part) => `instr(sql, ${sqlString(part)})`)
    .join(' AND ');
const WHOLE_VIEW_PART = `instr(sql, ${sqlString(contentTitleFoldSql('title'))})`;
export const CONTENT_TITLE_INDEX_IS_WHOLE_SQL = `SELECT count(*) = 2 AS whole FROM sqlite_master WHERE (name = 'content_title_fts' AND ${WHOLE_INDEX_PARTS}) OR (name = 'content_title_folded' AND ${WHOLE_VIEW_PART})`;

/** Whether the live index reads the folded titles (its triggers must too). */
export function contentTitleFtsReadsFoldedTitles(
    sqliteDb: Database.Database
): boolean {
    return (
        liveSql(sqliteDb)
            .get('content_title_fts')
            ?.includes(CONTENT_TITLE_FOLDED_SOURCE) === true
    );
}
