import type Database from 'better-sqlite3';

/** Each base's statements, by their text; gone with the base. */
const prepared = new WeakMap<object, Map<string, Database.Statement>>();

/**
 * The statement of this text on this base, prepared at its first use. For a
 * text used title after title (a read-back brings 100,000): preparing it
 * again each time took longer than running it, its triggers compiled each
 * time (17 s of the 25 s a new PC took, 5-RELECTURE-TITRES-ECOUTES-F3).
 */
export function preparedOnce(
    db: Pick<Database.Database, 'prepare'>,
    sql: string
): Database.Statement {
    let mine = prepared.get(db);
    if (mine === undefined) {
        mine = new Map<string, Database.Statement>();
        prepared.set(db, mine);
    }
    let found = mine.get(sql);
    if (found === undefined) {
        found = db.prepare(sql);
        mine.set(sql, found);
    }
    return found;
}
