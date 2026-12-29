import type BetterSqlite3 from 'better-sqlite3';

/** How long one transaction may shut the other writers out. */
const LOCK_MS = 300;
/**
 * A writer that finds the base taken looks again every 100 ms at most
 * (SQLite's own `busy_timeout` steps): a longer pause always lets it in.
 */
const PAUSE_MS = 120;
const ROWS_PER_DELETE = 500;

/**
 * Runs `step` until it says that nothing is left, in short transactions with a
 * pause between two, so that a favourite or a resume point gets its turn. A
 * step writes first: a transaction that began by reading would give up at once
 * on a base another one has just written.
 */
export function inShortTransactions(
    db: BetterSqlite3.Database,
    step: () => boolean
): void {
    const some = db.transaction((end: number): boolean => {
        for (;;) {
            if (!step()) return false;
            if (performance.now() >= end) return true;
        }
    });
    const pause = new Int32Array(new SharedArrayBuffer(4));
    while (some(performance.now() + LOCK_MS))
        Atomics.wait(pause, 0, 0, PAUSE_MS);
}

/**
 * For a connection that empties the guide: SQLite drops a table at once only
 * when no trigger and no foreign key watches its rows, `epg_programs` has one,
 * and row by row 650,000 programmes shut the base for 11 s. Not inside a
 * transaction, where SQLite ignores it; the caller then deletes by itself what
 * the key would have cascaded to.
 */
export function withoutForeignKeys<T>(
    db: BetterSqlite3.Database,
    run: () => T
): T {
    db.pragma('foreign_keys = OFF');
    try {
        return run();
    } finally {
        db.pragma('foreign_keys = ON');
    }
}

/**
 * Every programme of every source, inside the caller's transaction, itself
 * `withoutForeignKeys`. Deleted one by one, each row also leaves the search
 * index through its trigger: 25 s for 650,000 programmes, the base shut to
 * every other write meanwhile (3R-GUIDE-SOURCE-OTEE-BLOQUE-LANCEMENT-F4).
 * Without the trigger SQLite drops the whole table at once, and the index has
 * its own command for the same.
 */
export function removeEveryProgramme(db: BetterSqlite3.Database): void {
    const trigger = db
        .prepare(
            "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'epg_programs_ad'"
        )
        .get() as { sql: string } | undefined;
    db.exec('DROP TRIGGER IF EXISTS epg_programs_ad');
    db.exec('DELETE FROM epg_programs');
    db.exec(
        "INSERT INTO epg_programs_fts(epg_programs_fts) VALUES ('delete-all')"
    );
    if (trigger) db.exec(trigger.sql);
}

/**
 * Before it, after it or without a source: three looks into the index of the
 * sources. `source_url IS NOT ?` walked every programme of a guide with one
 * source, the write lock held (5-BASE-INDEX-EN-DOUBLE-F6).
 */
export function hasProgrammesOfOtherSources(
    db: BetterSqlite3.Database,
    sourceUrl: string
): boolean {
    const some = (where: string) =>
        `EXISTS (SELECT 1 FROM epg_programs WHERE source_url ${where})`;
    return (
        db
            .prepare(
                `SELECT 1 WHERE ${some('< @sourceUrl')} OR ${some('> @sourceUrl')} OR ${some('IS NULL')}`
            )
            .get({ sourceUrl }) !== undefined
    );
}

/**
 * One source among others: row by row, in short transactions. Cut short, the
 * next start finds what is left and goes on (`reconcileEpgSources`).
 *
 * The ids first, read outside any lock, and in their order: the search index
 * writes itself to the disk each time an id comes below the last one, and the
 * index of the sources gives them by channel. 24 s instead of 35 for the
 * 569,000 programmes of Hugo's guide (5-BASE-INDEX-EN-DOUBLE-F6). `+id`: the
 * bare one lets SQLite read the whole table to spare the sort. Read again
 * once done, for the programmes an import published meanwhile.
 */
export function removeProgrammesOfSource(
    db: BetterSqlite3.Database,
    sourceUrl: string
): void {
    const programmes = db
        .prepare(
            'SELECT id FROM epg_programs WHERE source_url = ? ORDER BY +id'
        )
        .pluck();
    const remove = db.prepare(
        'DELETE FROM epg_programs WHERE id IN (SELECT value FROM json_each(?))'
    );
    for (;;) {
        const ids = programmes.all(sourceUrl) as number[];
        if (ids.length === 0) return;
        let next = 0;
        inShortTransactions(db, () => {
            const end = next + ROWS_PER_DELETE;
            remove.run(JSON.stringify(ids.slice(next, end)));
            next = end;
            return next < ids.length;
        });
    }
}
