import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * 3R-FIREBASE: the base marks each change of what Hugo did (accounts,
 * favorites, history, positions), whoever writes it, so the backup never
 * misses one. Run on SQLite with the app's own tables, as the app runs it
 * (better-sqlite3 is built for Electron).
 */

/** A mark as the tests read it: kind, key parts joined by `|`, op, seq. */
type Mark = [string, string, string, number];

function runOnSqlite<T>(body: string): T {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('connection.ts')});
        const outbox = await import(${url('backup-outbox.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const open = () => {
            const sqlite = new Database(':memory:');
            sqlite.pragma('foreign_keys = ON');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
                try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            sqlite.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream'), ('p2', 'Compte 2', 'xtream')");
            sqlite.exec("INSERT INTO categories (id, playlist_id, name, type, xtream_id) VALUES (1, 'p1', 'Films', 'movies', 1), (2, 'p1', 'Séries', 'series', 2), (3, 'p2', 'Films', 'movies', 1)");
            const row = sqlite.prepare('INSERT INTO content (id, category_id, title, xtream_id, type, added) VALUES (?, ?, ?, ?, ?, ?)');
            row.run(1, 1, 'Alien', 101, 'movie', '1700000000');
            row.run(2, 2, 'Dark', 202, 'series', '1700000000');
            row.run(3, 3, 'Alien', 101, 'movie', '1700000000');
            return sqlite;
        };
        const marks = (sqlite) => outbox.readBackupMarks(sqlite).map((m) => [m.kind, outbox.backupKeyParts(m.key).join('|'), m.op, m.seq]);
        const find = (sqlite, kind, key) => marks(sqlite).find((m) => m[0] === kind && m[1] === key) ?? null;
        const favorite = (sqlite, playlist, xtreamId, type = 'movie', how = 'INSERT') =>
            sqlite.prepare(how + " INTO favorites (playlist_id, xtream_id, type, title) VALUES (?, ?, ?, 'Alien')").run(playlist, xtreamId, type);
        const position = (sqlite, playlist, xtreamId, seconds) =>
            sqlite.prepare("INSERT INTO playback_positions (playlist_id, content_xtream_id, content_type, position_seconds) VALUES (?, ?, 'vod', ?) ON CONFLICT(content_xtream_id, playlist_id, content_type) DO UPDATE SET position_seconds = excluded.position_seconds").run(playlist, xtreamId, seconds);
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

const kinds = (marks: Mark[]) =>
    marks.map(([kind, key, op]) => [kind, key, op]);

describe('the backup outbox (3R-FIREBASE)', () => {
    it('made once: what Hugo already did is marked, once, and the triggers are there once', () => {
        const out = runOnSqlite<{
            first: Mark[];
            again: Mark[];
            after: Mark[];
        }>(`
            const sqlite = open();
            favorite(sqlite, 'p1', 101);
            sqlite.exec("INSERT INTO recently_viewed (content_id, playlist_id) VALUES (1, 'p1')");
            position(sqlite, 'p1', 101, 300);
            outbox.ensureBackupOutbox(sqlite);
            out.first = marks(sqlite);
            outbox.ensureBackupOutbox(sqlite);
            out.again = marks(sqlite);
            position(sqlite, 'p1', 101, 301);
            out.after = marks(sqlite).filter((m) => m[0] === 'position');
        `);
        expect(kinds(out.first).sort()).toEqual(
            [
                ['account', 'p1', 'put'],
                ['account', 'p2', 'put'],
                ['favorite', 'p1|movie|101', 'put'],
                ['recent', 'p1|movie|101', 'put'],
                ['position', 'p1|vod|101', 'put'],
            ].sort()
        );
        expect(out.again).toEqual(out.first);
        // One trigger: one mark, under a new number.
        expect(out.after).toHaveLength(1);
        expect(out.after[0][3]).toBeGreaterThan(
            Math.max(...out.first.map((m) => m[3]))
        );
    });

    it("accounts: added, changed by Hugo, deleted — never for a refresh's counters", () => {
        const out = runOnSqlite<
            Record<'added' | 'counters' | 'password' | 'deleted', Mark | null>
        >(`
            const sqlite = open();
            outbox.ensureBackupOutbox(sqlite);
            sqlite.exec("INSERT INTO playlists (id, name, type) VALUES ('p3', 'Compte 3', 'xtream')");
            out.added = find(sqlite, 'account', 'p3');
            sqlite.exec("UPDATE playlists SET count = 12, last_usage = 'x', update_date = 5, import_date = 'y', detected_epg_urls = 'z' WHERE id = 'p3'");
            out.counters = find(sqlite, 'account', 'p3');
            sqlite.exec("UPDATE playlists SET password = 'neuf' WHERE id = 'p3'");
            out.password = find(sqlite, 'account', 'p3');
            sqlite.exec("DELETE FROM playlists WHERE id = 'p3'");
            out.deleted = find(sqlite, 'account', 'p3');
        `);
        expect(out.added?.[2]).toBe('put');
        expect(out.counters).toEqual(out.added);
        expect(out.password?.[2]).toBe('put');
        expect(out.password?.[3]).toBeGreaterThan(out.added?.[3] ?? Infinity);
        expect(out.deleted?.[2]).toBe('delete');
    });

    it('favorites: added, moved in the list, deleted; a new identity deletes the old one; images never mark', () => {
        const out = runOnSqlite<
            Record<
                'added' | 'images' | 'moved' | 'identity' | 'deleted',
                Mark | null | Mark[]
            >
        >(`
            const sqlite = open();
            outbox.ensureBackupOutbox(sqlite);
            favorite(sqlite, 'p1', 101);
            out.added = find(sqlite, 'favorite', 'p1|movie|101');
            sqlite.exec("UPDATE favorites SET poster_url = 'https://img.invalid/a', backdrop_url = 'b', tmdb_id = 9, content_id = 1");
            out.images = find(sqlite, 'favorite', 'p1|movie|101');
            sqlite.exec('UPDATE favorites SET position = 3');
            out.moved = find(sqlite, 'favorite', 'p1|movie|101');
            sqlite.exec('UPDATE favorites SET xtream_id = 102');
            out.identity = marks(sqlite).filter((m) => m[0] === 'favorite');
            sqlite.exec('DELETE FROM favorites');
            out.deleted = find(sqlite, 'favorite', 'p1|movie|102');
        `);
        expect((out.added as Mark)[2]).toBe('put');
        expect(out.images).toEqual(out.added);
        expect((out.moved as Mark)[3]).toBeGreaterThan((out.added as Mark)[3]);
        expect(kinds(out.identity as Mark[])).toEqual([
            ['favorite', 'p1|movie|101', 'delete'],
            ['favorite', 'p1|movie|102', 'put'],
        ]);
        expect((out.deleted as Mark)[2]).toBe('delete');
    });

    it('a statement fired with OR IGNORE still replaces the older mark: a favorite removed then added again is a put', () => {
        const out = runOnSqlite<
            Record<'removed' | 'again' | 'moved', Mark | null>
        >(`
            const sqlite = open();
            outbox.ensureBackupOutbox(sqlite);
            favorite(sqlite, 'p1', 101);
            sqlite.exec('DELETE FROM favorites');
            out.removed = find(sqlite, 'favorite', 'p1|movie|101');
            favorite(sqlite, 'p1', 101, 'movie', 'INSERT OR IGNORE');
            out.again = find(sqlite, 'favorite', 'p1|movie|101');
            sqlite.exec("UPDATE OR IGNORE favorites SET position = 7");
            out.moved = find(sqlite, 'favorite', 'p1|movie|101');
        `);
        expect(out.removed?.[2]).toBe('delete');
        expect(out.again?.[2]).toBe('put');
        expect(out.again?.[3]).toBeGreaterThan(out.removed?.[3] ?? Infinity);
        expect(out.moved?.[3]).toBeGreaterThan(out.again?.[3] ?? Infinity);
    });

    it('history: seen, seen again, removed by Hugo; a title gone from the catalog keeps it on the backup', () => {
        const out = runOnSqlite<
            Record<
                'seen' | 'series' | 'again' | 'removed' | 'gone',
                Mark | null
            >
        >(`
            const sqlite = open();
            outbox.ensureBackupOutbox(sqlite);
            sqlite.exec("INSERT INTO recently_viewed (content_id, playlist_id, viewed_at) VALUES (1, 'p1', '2026-12-01 01:00:00'), (2, 'p1', '2026-12-01 02:00:00')");
            out.seen = find(sqlite, 'recent', 'p1|movie|101');
            out.series = find(sqlite, 'recent', 'p1|series|202');
            sqlite.exec("UPDATE recently_viewed SET viewed_at = '2026-12-01 03:00:00' WHERE content_id = 1");
            out.again = find(sqlite, 'recent', 'p1|movie|101');
            sqlite.exec('DELETE FROM recently_viewed WHERE content_id = 1');
            out.removed = find(sqlite, 'recent', 'p1|movie|101');
            sqlite.exec('DELETE FROM content WHERE id = 2');
            out.gone = find(sqlite, 'recent', 'p1|series|202');
        `);
        expect(out.seen?.[2]).toBe('put');
        expect(out.again?.[3]).toBeGreaterThan(out.seen?.[3] ?? Infinity);
        expect(out.removed?.[2]).toBe('delete');
        // The cascade marked nothing: the put of before stays as it was.
        expect(out.gone).toEqual(out.series);
    });

    it('positions: one mark per film, the newest seq at each save; an account deleted marks only the account', () => {
        const out = runOnSqlite<
            Record<'first' | 'last' | 'left', Mark | null | Mark[]> & {
                count: number;
            }
        >(`
            const sqlite = open();
            outbox.ensureBackupOutbox(sqlite);
            position(sqlite, 'p2', 101, 10);
            out.first = find(sqlite, 'position', 'p2|vod|101');
            position(sqlite, 'p2', 101, 20);
            position(sqlite, 'p2', 101, 31);
            out.last = find(sqlite, 'position', 'p2|vod|101');
            out.count = marks(sqlite).filter((m) => m[0] === 'position').length;
            favorite(sqlite, 'p2', 101);
            sqlite.exec("INSERT INTO recently_viewed (content_id, playlist_id) VALUES (3, 'p2')");
            sqlite.exec("DELETE FROM playlists WHERE id = 'p2'");
            out.left = marks(sqlite).filter((m) => m[1].startsWith('p2'));
        `);
        expect(out.count).toBe(1);
        expect((out.last as Mark)[3]).toBeGreaterThan((out.first as Mark)[3]);
        expect(kinds(out.left as Mark[]).sort()).toEqual(
            [
                ['account', 'p2', 'delete'],
                ['favorite', 'p2|movie|101', 'put'],
                ['position', 'p2|vod|101', 'put'],
                ['recent', 'p2|movie|101', 'put'],
            ].sort()
        );
    });

    it('a mark sent is cleared only if nothing changed meanwhile, and a number is never given twice', () => {
        const out = runOnSqlite<Record<string, unknown>>(`
            const sqlite = open();
            outbox.ensureBackupOutbox(sqlite);
            sqlite.exec('DELETE FROM backup_outbox');
            position(sqlite, 'p1', 101, 10);
            const [sent] = outbox.readBackupMarks(sqlite);
            position(sqlite, 'p1', 101, 20);
            out.stale = outbox.clearBackupMarks(sqlite, [sent]);
            const [newer] = outbox.readBackupMarks(sqlite);
            out.kept = newer.seq > sent.seq;
            out.cleared = outbox.clearBackupMarks(sqlite, [newer]);
            out.empty = outbox.readBackupMarks(sqlite).length;
            position(sqlite, 'p1', 101, 30);
            out.next = outbox.readBackupMarks(sqlite)[0].seq > newer.seq;
        `);
        expect(out).toEqual({
            stale: 0,
            kept: true,
            cleared: 1,
            empty: 0,
            next: true,
        });
    });

    // One write each held the process that answers the clicks for 31 ms at 500
    // (5-SAUVEGARDE-ENVOI-UN-PAR-UN-F1).
    it('the marks of a batch go in one write, the one changed meanwhile stays', () => {
        const out = runOnSqlite<Record<string, unknown>>(`
            const sqlite = open();
            outbox.ensureBackupOutbox(sqlite);
            sqlite.exec('DELETE FROM backup_outbox');
            for (let id = 1; id <= 40; id += 1) position(sqlite, 'p1', id, 10);
            const sent = outbox.readBackupMarks(sqlite);
            position(sqlite, 'p1', 7, 20);
            const prepare = sqlite.prepare.bind(sqlite);
            const transaction = sqlite.transaction.bind(sqlite);
            out.prepared = 0;
            out.writes = 0;
            out.alone = 0;
            sqlite.prepare = (sql) => {
                out.prepared += 1;
                const statement = prepare(sql);
                const run = statement.run.bind(statement);
                statement.run = (...values) => {
                    if (!sqlite.inTransaction) out.alone += 1;
                    return run(...values);
                };
                return statement;
            };
            sqlite.transaction = (work) => {
                out.writes += 1;
                return transaction(work);
            };
            out.nothing = outbox.clearBackupMarks(sqlite, []);
            out.nothingWrites = out.writes;
            out.cleared = outbox.clearBackupMarks(sqlite, sent);
            sqlite.prepare = prepare;
            out.left = marks(sqlite).map((m) => m[1]);
        `);
        expect(out).toEqual({
            nothing: 0,
            nothingWrites: 0,
            prepared: 1,
            writes: 1,
            alone: 0,
            cleared: 39,
            left: ['p1|vod|7'],
        });
    });

    it("the app's migrations lay it down, last; each start puts back the app's own triggers, never marks twice", () => {
        const out = runOnSqlite<Record<string, unknown>>(`
            const sqlite = new Database(':memory:');
            sqlite.pragma('foreign_keys = ON');
            const triggers = () => sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'backup_outbox_%'").get().n;
            hooks.createTables(sqlite);
            hooks.runMigrations(sqlite);
            out.table = !!sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'backup_outbox'").get();
            out.triggers = triggers();
            sqlite.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream')");
            // An older app's definition, which marks nothing.
            sqlite.exec('DROP TRIGGER backup_outbox_favorites_ai; CREATE TRIGGER backup_outbox_favorites_ai AFTER INSERT ON favorites BEGIN SELECT 1; END');
            favorite(sqlite, 'p1', 101);
            out.old = find(sqlite, 'favorite', 'p1|movie|101');
            // Everything sent: the next start must not mark it all again.
            sqlite.exec('DELETE FROM backup_outbox');
            hooks.runMigrations(sqlite);
            favorite(sqlite, 'p1', 102);
            out.fresh = find(sqlite, 'favorite', 'p1|movie|102')?.slice(0, 3) ?? null;
            out.again = triggers();
            out.left = marks(sqlite).map((m) => m[0] + ' ' + m[1]);
        `);
        // 12 for the first four kinds, 3 for the settings, 8 for the hidden
        // categories, the pinned sources and the EPG links (3R-FIREBASE-TOUT-PETIT),
        // 3 for the titles the listening read (3R-ECOUTE-TOUT), 3 for the link
        // of each account deleted to its provider (C347 b), 3 for the lists of
        // an M3U or Stalker account (3R-FIREBASE-M3U-FAVORI-RENVOIE-LISTE-F4).
        expect(out).toEqual({
            table: true,
            triggers: 32,
            old: null,
            fresh: ['favorite', 'p1|movie|102', 'put'],
            again: 32,
            left: ['favorite p1|movie|102'],
        });
    });

    it('a start with the triggers already as the app writes them leaves the schema alone; a missing one comes back, one the app no longer has goes (3R-SAUVEGARDE-DECLENCHEURS-CHAQUE-LANCEMENT-F5)', () => {
        const out = runOnSqlite<Record<string, unknown>>(`
            const sqlite = new Database(':memory:');
            sqlite.pragma('foreign_keys = ON');
            const version = () => sqlite.pragma('schema_version', { simple: true });
            const names = () => sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'backup_outbox_%' ORDER BY name").all().map((row) => row.name);
            hooks.createTables(sqlite);
            hooks.runMigrations(sqlite);
            const laid = names();
            const first = version();
            // The next starts: before, every trigger dropped and made again (29 then: +58).
            hooks.runMigrations(sqlite);
            outbox.ensureBackupOutbox(sqlite);
            out.again = version() - first;
            // A migration that rebuilt a table dropped one; an older app left
            // one under a name the app no longer has.
            sqlite.exec('DROP TRIGGER backup_outbox_playlists_ad; CREATE TRIGGER backup_outbox_old_name AFTER INSERT ON favorites BEGIN SELECT 1; END');
            const broken = version();
            outbox.ensureBackupOutbox(sqlite);
            out.mended = version() - broken;
            out.same = JSON.stringify(names()) === JSON.stringify(laid);
            out.count = laid.length;
            sqlite.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream')");
            sqlite.exec('DELETE FROM backup_outbox');
            sqlite.exec("DELETE FROM playlists WHERE id = 'p1'");
            out.deleted = marks(sqlite).map((m) => m[0] + ' ' + m[1] + ' ' + m[2]);
        `);
        // Mended: the missing one made, the old one dropped — two changes, the
        // 31 others left alone.
        expect(out).toEqual({
            again: 0,
            mended: 2,
            same: true,
            count: 32,
            deleted: ['account p1 delete'],
        });
    });
});

describe('the check at each start: the keys it reads, the marks it adds (3R-FIREBASE)', () => {
    it('reads every item by the key its mark has — the seed gives the same — accounts first, a title seen in two categories once', () => {
        const out = runOnSqlite<{
            kinds: string[];
            keys: string[];
            seeded: string[];
        }>(`
            const sqlite = open();
            // Alien again, in another category of p1: two history rows, one key.
            sqlite.prepare('INSERT INTO content (id, category_id, title, xtream_id, type, added) VALUES (?, ?, ?, ?, ?, ?)').run(4, 2, 'Alien', 101, 'movie', '1700000000');
            outbox.ensureBackupOutbox(sqlite);
            favorite(sqlite, 'p1', 101);
            position(sqlite, 'p2', 101, 30);
            sqlite.exec("INSERT INTO recently_viewed (content_id, playlist_id, viewed_at) VALUES (1, 'p1', '2026-12-01 01:00:00'), (4, 'p1', '2026-12-01 02:00:00'), (2, 'p1', '2026-12-01 03:00:00')");
            const keys = outbox.readBackupKeys(sqlite);
            out.kinds = keys.map((item) => item.kind);
            out.keys = keys.map((item) => item.kind + ' ' + outbox.backupKeyParts(item.key).join('|')).sort();
            // An outbox made afresh: its seed marks the very same keys.
            sqlite.exec('DROP TABLE backup_outbox');
            outbox.ensureBackupOutbox(sqlite);
            out.seeded = marks(sqlite).map((m) => m[0] + ' ' + m[1]).sort();
        `);
        expect(out.kinds).toEqual([
            'account',
            'account',
            'favorite',
            'recent',
            'recent',
            'position',
        ]);
        expect(out.keys).toEqual([
            'account p1',
            'account p2',
            'favorite p1|movie|101',
            'position p2|vod|101',
            'recent p1|movie|101',
            'recent p1|series|202',
        ]);
        expect(out.seeded).toEqual(out.keys);
    });

    it('adds a put only where no mark waits: a waiting delete stays a delete, a waiting put keeps its seq', () => {
        const out = runOnSqlite<Record<string, unknown>>(`
            const sqlite = open();
            outbox.ensureBackupOutbox(sqlite);
            sqlite.exec("DELETE FROM backup_outbox");
            favorite(sqlite, 'p1', 101);
            favorite(sqlite, 'p1', 102);
            sqlite.exec('DELETE FROM favorites WHERE xtream_id = 102');
            const before = marks(sqlite);
            const key = (...parts) => parts.join(String.fromCharCode(31));
            out.added = outbox.addBackupMarks(sqlite, [
                { kind: 'favorite', key: key('p1', 'movie', '101') },
                { kind: 'favorite', key: key('p1', 'movie', '102') },
                { kind: 'account', key: 'p1' },
            ]);
            out.untouched = before.map((mark) => JSON.stringify(find(sqlite, mark[0], mark[1])) === JSON.stringify(mark));
            out.again = outbox.addBackupMarks(sqlite, [{ kind: 'account', key: 'p1' }]);
            out.none = outbox.addBackupMarks(sqlite, []);
            out.after = marks(sqlite).map((m) => m.slice(0, 3));
            const at = sqlite.prepare("SELECT changed_at AS at FROM backup_outbox WHERE kind = 'account'").get().at;
            out.now = Number.isInteger(at) && Math.abs(at - Date.now()) < 60000;
        `);
        expect(out).toEqual({
            added: 1,
            untouched: [true, true],
            again: 0,
            none: 0,
            after: [
                ['favorite', 'p1|movie|101', 'put'],
                ['favorite', 'p1|movie|102', 'delete'],
                ['account', 'p1', 'put'],
            ],
            now: true,
        });
    });
});
