import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * C335 c (Hugo, 3 Dec 2026 at 23:51: « Le but c'est que même si je supprime
 * et que c'est le même fournisseur, il reprend les titres déjà lus »). Run on
 * SQLite with the app's own tables, as the app runs it, like
 * `heard-french-store.spec.ts`.
 */

type Out = Record<string, unknown>;

function runOnSqlite<T>(body: string): T {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('connection.ts')});
        const store = await import(${url('heard-french-store.ts')});
        const kept = await import(${url('heard-french-kept.ts')});
        const outbox = await import(${url('backup-outbox.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const db = new Database(':memory:');
        db.pragma('foreign_keys = ON');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
            try { db.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        store.ensureHeardFrenchTable(db);
        kept.ensureHeardFrenchKept(db);
        outbox.ensureBackupOutbox(db);
        const account = db.prepare("INSERT INTO playlists (id, name, type, serverUrl, username, password) VALUES (?, ?, 'xtream', ?, ?, 'secret')");
        const read = (id) => store.readHeardFrench(db, id);
        const count = (id) => db.prepare('SELECT COUNT(*) AS n FROM heard_french WHERE playlist_id = ?').get(id).n;
        const keptCount = () => db.prepare('SELECT COUNT(*) AS n FROM heard_french_kept').get().n;
        const shownRow = (id) => db.prepare('SELECT value FROM app_state WHERE key = ?').get('aurora:heard-french:' + id)?.value ?? null;
        const shownKeys = (id) => Object.keys(JSON.parse(shownRow(id) ?? '{}'));
        const marks = (prefix) => db.prepare("SELECT COUNT(*) AS n FROM backup_outbox WHERE kind = 'heard' AND op = 'put' AND item_key LIKE ?").get(prefix + '%').n;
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

const FRENCH = { f: true, v: 'french', n: 'FR - Heat (1995)', t: 10 };
const OTHER = { f: false, v: 'other', n: 'EN - Alien (1979)', t: 20 };
const UNKNOWN = { f: false, v: 'unknown', n: 'EN - Breaking Bad', t: 0 };

const SAME_PROVIDER_BODY = `
    account.run('s', 's', 'http://Mon.Fournisseur.example/', 'hugo');
    account.run('o', 'autre', 'http://autre.example', 'hugo');
    store.writeHeardFrench(db, 's', [['movie:1', ${JSON.stringify(FRENCH)}], ['movie:2', ${JSON.stringify(OTHER)}], ['series:3', ${JSON.stringify(UNKNOWN)}]]);
    store.writeHeardFrench(db, 'o', [['movie:1', { ...${JSON.stringify(FRENCH)}, t: 5 }]]);
    const copiesOf = (id) => db.prepare('SELECT value FROM app_state WHERE key = ?').get('aurora:heard-french-copies:' + id)?.value ?? null;
    for (const id of ['s', 'o']) store.writeHeardFrenchCopies(db, id, { 'movie:1': { n: 'FR - Heat (1995)', c: [[9, 'Heat']] } });
    out.copiesBeforeDelete = [copiesOf('s') !== null, copiesOf('o') !== null];
    const before = read('s');
    out.shownBeforeDelete = shownKeys('s');
    db.prepare("DELETE FROM playlists WHERE id = 's'").run();
    out.afterDelete = { heard: count('s'), kept: keptCount(), shownRow: shownRow('s') };
    out.otherShownAfterDelete = shownKeys('o');
    out.copiesAfterDelete = [copiesOf('s') !== null, copiesOf('o') !== null];
    // Another provider: the same server with another user, then another server
    account.run('u', 'user', 'https://mon.fournisseur.example', 'marie');
    account.run('x', 'x', 'http://x.example', 'hugo');
    out.othersTook = count('u') + count('x');
    // The same provider, written another way, added again with a new id
    db.prepare("DELETE FROM backup_outbox").run();
    account.run('n', 'mon.fournisseur.example', ' https://mon.fournisseur.example ', ' hugo ');
    out.taken = read('n');
    out.sameAsBefore = JSON.stringify(read('n')) === JSON.stringify(before);
    out.keptAfterTake = keptCount();
    out.marksForNew = marks('n');
    out.otherAccount = read('o');
    // Its row of the titles shown is made by the worker's step, once
    out.shownBefore = shownKeys('n');
    out.refreshed = kept.refreshTakenBackHeardFrench(db).map(([key]) => key);
    out.shownAfter = shownKeys('n');
    out.refreshedAgain = kept.refreshTakenBackHeardFrench(db);
`;

const NEWEST_BODY = `
    account.run('s', 's', 'http://srv.example', 'hugo');
    store.writeHeardFrench(db, 's', [['movie:1', { ...${JSON.stringify(FRENCH)}, t: 100 }], ['movie:2', { ...${JSON.stringify(OTHER)}, t: 100 }]]);
    out.shownBeforeAll = shownKeys('s');
    // Every account at once (« tout supprimer »), as deleteAllPlaylists does
    db.prepare('DELETE FROM playlists').run();
    out.keptAfterAll = keptCount();
    out.shownAfterAll = shownRow('s');
    // An account with no server or no user name keeps nothing
    db.prepare("INSERT INTO playlists (id, name, type, url) VALUES ('m', 'm3u', 'm3u-url', 'http://list.example/a.m3u')").run();
    store.writeHeardFrench(db, 'm', [['movie:9', ${JSON.stringify(FRENCH)}]]);
    out.m3uShownBefore = shownKeys('m');
    db.prepare("DELETE FROM playlists WHERE id = 'm'").run();
    out.keptAfterM3u = keptCount();
    out.m3uShownAfter = shownRow('m');
    // Edited to the kept provider: it takes them back; its own newer reading wins
    account.run('e', 'e', 'http://other.example', 'hugo');
    store.writeHeardFrench(db, 'e', [['movie:1', { ...${JSON.stringify(OTHER)}, n: 'FR - Heat (1995)', t: 200 }], ['movie:2', { ...${JSON.stringify(FRENCH)}, n: 'EN - Alien (1979)', t: 50 }]]);
    db.prepare("UPDATE playlists SET serverUrl = 'http://SRV.example/' WHERE id = 'e'").run();
    out.edited = read('e');
    out.keptAfterEdit = keptCount();
    // Deleted again: the kept rows are its newest ones
    db.prepare("DELETE FROM playlists WHERE id = 'e'").run();
    out.keptAgain = db.prepare('SELECT type, xtream_id, v, t FROM heard_french_kept ORDER BY xtream_id').all();
`;

describe('heard-french kept by provider (C335 c)', () => {
    it('an account deleted then added again, same provider: every title read comes back, and is sent under the new account', () => {
        const out = runOnSqlite<Out>(SAME_PROVIDER_BODY);
        // 3R-HEARD-FRENCH-COMPTE-SUPPRIME: its row of the titles shown goes
        // with it; the other account's row stays
        expect(out['shownBeforeDelete']).toEqual(['movie:1']);
        expect(out['afterDelete']).toEqual({
            heard: 0,
            kept: 3,
            shownRow: null,
        });
        expect(out['otherShownAfterDelete']).toEqual(['movie:1']);
        // The French copies of its titles go the same way
        expect(out['copiesBeforeDelete']).toEqual([true, true]);
        expect(out['copiesAfterDelete']).toEqual([false, true]);
        expect(out['othersTook']).toBe(0);
        expect(out['taken']).toEqual({
            'movie:1': FRENCH,
            'movie:2': OTHER,
            'series:3': UNKNOWN,
        });
        expect(out['sameAsBefore']).toBe(true);
        expect(out['keptAfterTake']).toBe(0);
        expect(out['marksForNew']).toBe(3);
        expect(out['otherAccount']).toEqual({
            'movie:1': { ...FRENCH, t: 5 },
        });
        expect(out['shownBefore']).toEqual([]);
        expect(out['refreshed']).toEqual(['aurora:heard-french:n']);
        expect(out['shownAfter']).toEqual(['movie:1']);
        expect(out['refreshedAgain']).toEqual([]);
    });

    it('keeps them on « delete all », never for an account without a provider, and the newest reading wins both ways', () => {
        const out = runOnSqlite<Out>(NEWEST_BODY);
        expect(out['keptAfterAll']).toBe(2);
        expect(out['keptAfterM3u']).toBe(2);
        // 3R-HEARD-FRENCH-COMPTE-SUPPRIME: the rows of the titles shown go
        // with their accounts, on « delete all » and without a provider too
        expect(out['shownBeforeAll']).toEqual(['movie:1']);
        expect(out['shownAfterAll']).toBeNull();
        expect(out['m3uShownBefore']).toEqual(['movie:9']);
        expect(out['m3uShownAfter']).toBeNull();
        expect(out['edited']).toEqual({
            'movie:1': { ...OTHER, n: 'FR - Heat (1995)', t: 200 },
            'movie:2': { ...OTHER, t: 100 },
        });
        expect(out['keptAfterEdit']).toBe(0);
        expect(out['keptAgain']).toEqual([
            { type: 'movie', xtream_id: 1, v: 'other', t: 200 },
            { type: 'movie', xtream_id: 2, v: 'other', t: 100 },
        ]);
    });
});
