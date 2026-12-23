import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { heardFrenchRef } from './heard-french-store';

/**
 * 3R-ECOUTE-TOUT / C289 a: the titles heard in French, one row each. Run on
 * SQLite with the app's own tables, as the app runs it (better-sqlite3 is
 * built for Electron), like `backup-kind-catalog.spec.ts`.
 */

type Out = Record<string, unknown>;

function runOnSqlite<T>(body: string): T {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('connection.ts')});
        const store = await import(${url('heard-french-store.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const open = () => {
            const sqlite = new Database(':memory:');
            sqlite.pragma('foreign_keys = ON');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
                try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            sqlite.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream'), ('p2', 'Compte 2', 'xtream')");
            return sqlite;
        };
        const row = (sqlite, id) => sqlite.prepare('SELECT value, updated_at FROM app_state WHERE key = ?').get('aurora:heard-french:' + id) ?? null;
        const shownKeys = (sqlite, id) => Object.keys(JSON.parse(row(sqlite, id)?.value ?? '{}'));
        const count = (sqlite, id) => sqlite.prepare('SELECT COUNT(*) AS n FROM heard_french WHERE playlist_id = ?').get(id).n;
        const changes = (sqlite) => sqlite.prepare('SELECT total_changes() AS n').get().n;
        const out = {};
        ${body}
        process.stdout.write(JSON.stringify(out));
    `;
    return JSON.parse(
        execFileSync(
            createRequire(__filename)('electron') as string,
            ['--import', 'tsx', '--eval', script],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        )
    );
}

/** An older app's row: every verdict of the account, shown or not. */
const OLD_ROW = JSON.stringify({
    'movie:1': {
        f: true,
        v: 'french',
        n: 'EN - Heat (1995)',
        t: 1764705600000,
    },
    'movie:2': {
        f: false,
        v: 'other',
        n: 'EN - Alien (1979)',
        t: 1764705600001,
    },
    'series:3': { f: false, v: 'unknown', n: 'EN - Breaking Bad', t: 0 },
    'movie:4': {
        f: true,
        v: 'unknown',
        n: 'EN - Minimum Security (MULTI) (2026) (FR)',
        t: 0,
    },
    'live:5': { f: true, v: 'french', n: 'TF1', t: 0 },
});

/** An older app's row, every key readable: a title not shown in it. */
const OLD_READABLE_ROW = JSON.stringify({
    'movie:1': { f: true, v: 'french', n: 'EN - Heat (1995)', t: 1 },
    'movie:2': { f: false, v: 'other', n: 'EN - Alien (1979)', t: 2 },
});

/** An older app's row, every title French, with a key this app never writes. */
const OLD_LIVE_ROW = JSON.stringify({
    'movie:1': { f: true, v: 'french', n: 'EN - Heat (1995)', t: 1 },
    'live:5': { f: true, v: 'french', n: 'TF1', t: 0 },
});

/** A row as this app writes it: the titles shown only. */
const SHOWN_ROW = JSON.stringify({
    'movie:1': { f: true, v: 'french', n: 'EN - Heat (1995)', t: 1 },
    'movie:4': {
        f: true,
        v: 'unknown',
        n: 'EN - Minimum Security (MULTI) (2026) (FR)',
        t: 2,
    },
});

const MIGRATION_BODY = `
    const db = open();
    const put = db.prepare('INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)');
    put.run('aurora:heard-french:p1', ${JSON.stringify(OLD_ROW)}, '2026-12-01T00:00:00.000Z');
    put.run('aurora:heard-french:gone', ${JSON.stringify(OLD_ROW)}, '2026-12-01T00:00:00.000Z');
    put.run('aurora:heard-french:gone-old', ${JSON.stringify(OLD_READABLE_ROW)}, '2026-12-01T00:00:00.000Z');
    put.run('aurora:heard-french:gone-live', ${JSON.stringify(OLD_LIVE_ROW)}, '2026-12-01T00:00:00.000Z');
    put.run('aurora:heard-french:gone-shown', ${JSON.stringify(SHOWN_ROW)}, '2026-12-03T00:00:00.000Z');
    put.run('aurora:heard-french:gone-empty', '{}', '2026-12-03T00:00:00.000Z');
    put.run('aurora:heard-french:gone-broken', 'not json', '2026-12-03T00:00:00.000Z');
    store.ensureHeardFrenchTable(db);
    out.goneOldRow = row(db, 'gone-old')?.value ?? null;
    out.goneLiveRow = row(db, 'gone-live')?.value ?? null;
    out.goneShownRow = row(db, 'gone-shown')?.value ?? null;
    out.goneEmptyRow = row(db, 'gone-empty')?.value ?? null;
    out.goneBrokenRow = row(db, 'gone-broken')?.value ?? null;
    out.p1Rows = count(db, 'p1');
    out.p1Read = store.readHeardFrench(db, 'p1');
    out.p1Shown = shownKeys(db, 'p1');
    out.goneRow = row(db, 'gone')?.value ?? null;
    out.goneRows = count(db, 'gone');
    const before = row(db, 'p1');
    const changesBefore = changes(db);
    store.ensureHeardFrenchTable(db);
    out.secondStartMoved = store.migrateHeardFrenchRows(db);
    out.secondStartChanges = changes(db) - changesBefore;
    out.secondStartRowSame = JSON.stringify(row(db, 'p1')) === JSON.stringify(before);
`;

const WRITE_BODY = `
    const db = open();
    store.ensureHeardFrenchTable(db);
    const french = { f: true, v: 'french', n: 'EN - Heat (1995)', t: 10 };
    const other = { f: false, v: 'other', n: 'EN - Alien (1979)', t: 20 };
    out.first = store.writeHeardFrench(db, 'p2', [['movie:1', french], ['movie:2', other]]);
    out.firstRows = count(db, 'p2');
    let at = changes(db);
    out.same = store.writeHeardFrench(db, 'p2', [['movie:1', french], ['movie:2', other]]);
    out.sameChanges = changes(db) - at;
    at = changes(db);
    out.otherRelistened = store.writeHeardFrench(db, 'p2', [['movie:2', { ...other, t: 30 }]]);
    out.otherRelistenedChanges = changes(db) - at;
    out.otherT = store.readHeardFrench(db, 'p2')['movie:2'].t;
    out.nowFrench = store.writeHeardFrench(db, 'p2', [['movie:2', { ...other, v: 'french', t: 40 }]]);
    out.nowFrenchShown = shownKeys(db, 'p2');
    out.junk = store.writeHeardFrench(db, 'p2', [['live:9', french], ['movie:x', french], ['movie:7', { v: 'french' }], ['movie:8', { ...french, v: 'maybe' }], ['movie:9', { ...french, n: 'EN - Ronin (1998)' }]]);
    out.junkRows = count(db, 'p2');
    db.exec("DELETE FROM playlists WHERE id = 'p2'");
    out.afterDeleteRows = count(db, 'p2');
    out.writeOnDeleted = store.writeHeardFrench(db, 'p2', [['movie:1', french]]);
    out.writeOnDeletedRows = count(db, 'p2');
`;

const READS_BODY = `
    const db = open();
    store.ensureHeardFrenchTable(db);
    let reads = 0;
    const prepare = db.prepare.bind(db);
    db.prepare = (sql) => {
        if (/FROM heard_french WHERE playlist_id = \\? AND v <> 'other'/.test(sql)) reads += 1;
        return prepare(sql);
    };
    const other = (id, t) => ['movie:' + id, { f: false, v: 'other', n: 'EN - Synthetic ' + id, t }];
    const french = (id, t) => ['movie:' + id, { f: true, v: 'french', n: 'EN - Synthetic ' + id, t }];
    const write = (id, ...batch) => {
        const at = reads;
        const value = store.writeHeardFrench(db, id, batch);
        return [reads - at, value === null ? null : Object.keys(JSON.parse(value))];
    };
    // A row an older rule made: the first batch puts it right, whatever it holds.
    db.exec("INSERT INTO app_state (key, value) VALUES ('aurora:heard-french:p1', '{\\"movie:9\\":{}}')");
    out.first = write('p1', other(1, 1));
    out.none = write('p1', other(1, 2), other(2, 2));
    out.shown = write('p1', other(3, 3), french(4, 3));
    out.renamed = write('p1', ['movie:4', { ...french(4, 4)[1], n: 'EN - Synthetic Four' }]);
    out.noMore = write('p1', other(4, 5));
    out.after = write('p1', other(4, 6));
    out.otherAccount = write('p2', other(1, 1));
    out.gone = write('p3', other(1, 1));
    db.exec("INSERT INTO playlists (id, name, type) VALUES ('p3', 'Compte 3', 'xtream')");
    out.back = write('p3', other(1, 1));
    out.row = row(db, 'p1').value === store.shownHeardFrenchValue(db, 'p1');
`;

const COPIES_BODY = `
    const db = open();
    const copies = { 'movie:1': { n: 'NL - Heat (1995)', c: [[9, 'FR - Heat (1995)']] } };
    const copiesRow = () => db.prepare('SELECT value FROM app_state WHERE key = ?').get('aurora:heard-french-copies:p1')?.value ?? null;
    out.none = store.writeHeardFrenchCopies(db, 'p1', {});
    out.noneRow = copiesRow();
    out.first = store.writeHeardFrenchCopies(db, 'p1', copies);
    out.firstRow = copiesRow();
    const at = changes(db);
    out.same = store.writeHeardFrenchCopies(db, 'p1', copies);
    out.sameChanges = changes(db) - at;
    out.gone = store.writeHeardFrenchCopies(db, 'p1', {});
    out.goneRow = copiesRow();
    out.goneAgain = store.writeHeardFrenchCopies(db, 'p1', {});
`;

describe('heard-french store (3R-ECOUTE-TOUT)', () => {
    it('reads a key as its type and id, and nothing else', () => {
        expect(heardFrenchRef('movie:12')).toEqual({
            type: 'movie',
            xtreamId: 12,
        });
        expect(heardFrenchRef('series:0')).toEqual({
            type: 'series',
            xtreamId: 0,
        });
        for (const key of ['live:1', 'movie:', 'movie:1a', 'movie:-1', '']) {
            expect(heardFrenchRef(key)).toBeNull();
        }
    });

    it('moves an older row into the table once, keeping only the shown titles in the row', () => {
        const out = runOnSqlite<Out>(MIGRATION_BODY);
        // Every readable title moves, the live one is dropped
        expect(out['p1Rows']).toBe(4);
        expect(Object.keys(out['p1Read'] as object).sort()).toEqual([
            'movie:1',
            'movie:2',
            'movie:4',
            'series:3',
        ]);
        expect((out['p1Read'] as Out)['movie:2']).toEqual({
            f: false,
            v: 'other',
            n: 'EN - Alien (1979)',
            t: 1764705600001,
        });
        // The row keeps what the screens show: the French one, and the
        // unknown one whose name says French
        expect(out['p1Shown']).toEqual(['movie:1', 'movie:4']);
        // An account no longer on this PC: an older app's row (every verdict)
        // is left untouched
        expect(out['goneRow']).toBe(OLD_ROW);
        expect(out['goneOldRow']).toBe(OLD_READABLE_ROW);
        expect(out['goneLiveRow']).toBe(OLD_LIVE_ROW);
        expect(out['goneRows']).toBe(0);
        // 3R-HEARD-FRENCH-COMPTE-SUPPRIME: a row of the titles shown left by
        // an account deleted goes (even empty); an unreadable one stays
        expect(out['goneShownRow']).toBeNull();
        expect(out['goneEmptyRow']).toBeNull();
        expect(out['goneBrokenRow']).toBe('not json');
        // A second start changes nothing
        expect(out['secondStartMoved']).toBe(0);
        expect(out['secondStartChanges']).toBe(0);
        expect(out['secondStartRowSame']).toBe(true);
    });

    // 5-ECOUTE-LOT-RELIT-TOUT-F3: in the worker the clicks wait for, every
    // 14 s of a pass; most batches hold no French title.
    it('reads the whole account again only when a title shown is in the batch, or was', () => {
        expect(runOnSqlite<Out>(READS_BODY)).toEqual({
            first: [1, []],
            none: [0, null],
            shown: [1, ['movie:4']],
            renamed: [1, ['movie:4']],
            noMore: [1, []],
            after: [0, null],
            otherAccount: [1, []],
            gone: [0, null],
            back: [1, []],
            row: true,
        });
    });

    // Hugo, 20 Dec 2026 at 01:25: which French copies a title heard has.
    it('writes the French copies only when they change, and no row for an account without one', () => {
        const out = runOnSqlite<Out>(COPIES_BODY);
        const value = JSON.stringify({
            'movie:1': { n: 'NL - Heat (1995)', c: [[9, 'FR - Heat (1995)']] },
        });
        expect(out).toEqual({
            none: null,
            noneRow: null,
            first: value,
            firstRow: value,
            same: null,
            sameChanges: 0,
            // The last copy gone is said once: the title comes back.
            gone: '{}',
            goneRow: '{}',
            goneAgain: null,
        });
    });

    it('writes a batch by title, the row only when the titles shown change', () => {
        const out = runOnSqlite<Out>(WRITE_BODY);
        expect(JSON.parse(out['first'] as string)).toEqual({
            'movie:1': { f: true, v: 'french', n: 'EN - Heat (1995)', t: 10 },
        });
        expect(out['firstRows']).toBe(2);
        // The same verdicts again: not one row written
        expect(out['same']).toBeNull();
        expect(out['sameChanges']).toBe(0);
        // A title not shown, listened to again: its row only
        expect(out['otherRelistened']).toBeNull();
        expect(out['otherRelistenedChanges']).toBe(1);
        expect(out['otherT']).toBe(30);
        // It now says French: the row is written again with it
        expect(typeof out['nowFrench']).toBe('string');
        expect(out['nowFrenchShown']).toEqual(['movie:1', 'movie:2']);
        // Unreadable keys and entries are dropped; the good one of the
        // batch is still written
        expect(Object.keys(JSON.parse(out['junk'] as string))).toEqual([
            'movie:1',
            'movie:2',
            'movie:9',
        ]);
        expect(out['junkRows']).toBe(3);
        // The account deleted: its titles go with it, and nothing comes back
        expect(out['afterDeleteRows']).toBe(0);
        expect(out['writeOnDeleted']).toBeNull();
        expect(out['writeOnDeletedRows']).toBe(0);
    });
});
