import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * 3R-FIREBASE: the backup read back at start-up, applied to a real base
 * with the app's own tables and the outbox's triggers (better-sqlite3 is
 * built for Electron), like `backup-items.spec.ts`. Each case proves the
 * rows read back at the end AND what is left in `backup_outbox`.
 */

type Out = Record<string, unknown>;

const NONE = {
    applied: 0,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
};

function runOnSqlite(body: string): Out {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('connection.ts')});
        const outbox = await import(${url('backup-outbox.ts')});
        const items = await import(${url('backup-items.ts')});
        const restore = await import(${url('backup-restore-items.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const open = () => {
            const sqlite = new Database(':memory:');
            sqlite.pragma('foreign_keys = ON');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
                try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            outbox.ensureBackupOutbox(sqlite);
            return sqlite;
        };
        const key = (...parts) => parts.join(outbox.BACKUP_KEY_SEPARATOR);
        const K = {
            account: 'p1',
            favorite: key('p1', 'movie', '101'),
            recent: key('p1', 'movie', '101'),
            position: key('p1', 'vod', '101'),
        };
        const read = (sqlite, kind, itemKey) => items.readBackupItem(sqlite, { kind, key: itemKey });
        const rows = (sqlite) => ({
            account: read(sqlite, 'account', K.account),
            favorite: read(sqlite, 'favorite', K.favorite),
            recent: read(sqlite, 'recent', K.recent),
            position: read(sqlite, 'position', K.position),
        });
        const marks = (sqlite) =>
            outbox.readBackupMarks(sqlite, 100000).map((m) => ({ kind: m.kind, key: m.key, op: m.op, seq: m.seq }));
        const totalChanges = (sqlite) => sqlite.prepare('SELECT total_changes() AS n').get().n;
        // Firebase drops every null field.
        const drop = (value) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null));
        const remoteOf = (sqlite, kind, itemKey, at, change = {}) => {
            const value = { ...drop(read(sqlite, kind, itemKey)), ...change };
            if (kind === 'account') value.id = itemKey;
            return { kind, key: itemKey, at, value };
        };
        const gone = (kind, itemKey, at) => ({ kind, key: itemKey, at, deleted: true });
        const catalogue = (sqlite) => {
            sqlite.exec("INSERT INTO categories (id, playlist_id, name, type, xtream_id) VALUES (1, 'p1', 'Films', 'movies', 1), (2, 'p1', 'Séries', 'series', 2)");
            const content = sqlite.prepare('INSERT INTO content (id, category_id, title, xtream_id, type, added, tmdb_id, release_year, original_title) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
            content.run(1, 1, 'Alien', 101, 'movie', '2026-01-01', 348, 1979, 'Alien');
            content.run(2, 2, 'Dark', 202, 'series', '2026-01-01', null, 2017, 'Dark');
        };
        const seed = (sqlite) => {
            sqlite.exec("INSERT INTO playlists (id, name, type, serverUrl, username, password) VALUES ('p1', 'Compte 1', 'xtream', 'http://srv.example', 'hugo', 'secret')");
            catalogue(sqlite);
            sqlite.exec("INSERT INTO favorites (content_id, playlist_id, xtream_id, type, title, poster_url, tmdb_id, release_year, original_title, identity_conflict, added_at, position) VALUES (1, 'p1', 101, 'movie', 'Alien', NULL, 348, 1979, 'Alien', 0, '2026-11-01 10:00:00', 0)");
            sqlite.exec("INSERT INTO recently_viewed (content_id, playlist_id, viewed_at) VALUES (1, 'p1', '2026-11-30 20:00:00')");
            sqlite.exec("INSERT INTO playback_positions (playlist_id, content_xtream_id, content_type, series_xtream_id, season_number, episode_number, position_seconds, duration_seconds, updated_at) VALUES ('p1', 101, 'vod', NULL, NULL, NULL, 1200, 7000, '2026-11-30 20:30:00')");
            // Everything already sent: the outbox is empty.
            sqlite.exec('DELETE FROM backup_outbox');
        };
        const later = Date.now() + 3600000;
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
    ) as Out;
}

describe('applyBackupItems (3R-FIREBASE, the restore at start-up)', () => {
    it('a new PC takes the account and the position, waits for its titles, then takes them once imported', () => {
        const out = runOnSqlite(`
            const src = open();
            seed(src);
            const remote = [
                remoteOf(src, 'favorite', K.favorite, 1000),
                remoteOf(src, 'recent', K.recent, 1000),
                remoteOf(src, 'position', K.position, 1000),
                remoteOf(src, 'account', K.account, 1000),
            ];
            out.src = rows(src);
            const pc = open();
            out.first = restore.applyBackupItems(pc, remote);
            out.firstRows = rows(pc);
            out.firstMarks = marks(pc);
            catalogue(pc);
            out.second = restore.applyBackupItems(pc, remote);
            out.secondRows = rows(pc);
            out.secondMarks = marks(pc);
            const before = totalChanges(pc);
            out.third = restore.applyBackupItems(pc, remote);
            out.thirdWrites = totalChanges(pc) - before;
            out.thirdMarks = marks(pc);
        `);
        const src = out['src'] as Record<string, Record<string, unknown>>;
        expect(src['account']['password']).toBe('secret');

        expect(out['first']).toEqual({ ...NONE, applied: 2, waiting: 2 });
        expect(out['firstRows']).toEqual({
            account: src['account'],
            favorite: null,
            recent: null,
            position: src['position'],
        });
        expect(out['firstMarks']).toEqual([]);

        expect(out['second']).toEqual({ ...NONE, applied: 2, unchanged: 2 });
        expect(out['secondRows']).toEqual(src);
        expect(out['secondMarks']).toEqual([]);

        expect(out['third']).toEqual({ ...NONE, unchanged: 4 });
        expect(out['thirdWrites']).toBe(0);
        expect(out['thirdMarks']).toEqual([]);
    });

    it('the same PC (what it sent, nulls dropped by Firebase) writes nothing, twice', () => {
        const out = runOnSqlite(`
            const pc = open();
            seed(pc);
            const remote = ['account', 'favorite', 'recent', 'position'].map((kind) => remoteOf(pc, kind, K[kind], 1000));
            out.nullDropped = !('poster_url' in remote[1].value) && !('series_xtream_id' in remote[3].value);
            out.before = rows(pc);
            let changes = totalChanges(pc);
            out.result = restore.applyBackupItems(pc, remote);
            out.writes = totalChanges(pc) - changes;
            out.after = rows(pc);
            out.marks = marks(pc);
            changes = totalChanges(pc);
            out.again = restore.applyBackupItems(pc, remote);
            out.writesAgain = totalChanges(pc) - changes;
            out.marksAgain = marks(pc);
        `);
        expect(out['nullDropped']).toBe(true);
        expect(out['result']).toEqual({ ...NONE, unchanged: 4 });
        expect(out['writes']).toBe(0);
        expect(out['after']).toEqual(out['before']);
        expect(out['marks']).toEqual([]);
        expect(out['again']).toEqual({ ...NONE, unchanged: 4 });
        expect(out['writesAgain']).toBe(0);
        expect(out['marksAgain']).toEqual([]);
    });

    it('a newer change on the PC, not sent yet, wins, and its mark stays as it was', () => {
        const out = runOnSqlite(`
            const pc = open();
            seed(pc);
            const remote = [
                remoteOf(pc, 'account', K.account, 1000, { name: 'Remote' }),
                remoteOf(pc, 'position', K.position, 1000, { position_seconds: 999 }),
                gone('favorite', K.favorite, 1000),
            ];
            pc.exec("UPDATE playlists SET name = 'Local' WHERE id = 'p1'");
            pc.exec('UPDATE playback_positions SET position_seconds = 500');
            pc.exec("UPDATE favorites SET title = 'Alien (local)'");
            out.marksBefore = marks(pc);
            out.result = restore.applyBackupItems(pc, remote);
            out.rows = rows(pc);
            out.marksAfter = marks(pc);
        `);
        const rows = out['rows'] as Record<string, Record<string, unknown>>;
        expect(out['result']).toEqual({ ...NONE, kept: 3 });
        expect(rows['account']['name']).toBe('Local');
        expect(rows['position']['position_seconds']).toBe(500);
        expect(rows['favorite']['title']).toBe('Alien (local)');
        expect((out['marksBefore'] as unknown[]).length).toBe(3);
        expect(out['marksAfter']).toEqual(out['marksBefore']);
    });

    it('an older change on the PC loses to a newer remote one; any other mark stays', () => {
        const out = runOnSqlite(`
            const pc = open();
            seed(pc);
            const remote = [
                remoteOf(pc, 'account', K.account, later, { name: 'Renamed', password: 'new-secret' }),
                remoteOf(pc, 'position', K.position, later, { position_seconds: 999 }),
            ];
            pc.exec('UPDATE playback_positions SET position_seconds = 500');
            pc.exec("UPDATE recently_viewed SET viewed_at = '2026-12-01 09:00:00'");
            out.marksBefore = marks(pc);
            out.result = restore.applyBackupItems(pc, remote);
            out.rows = rows(pc);
            out.marksAfter = marks(pc);
        `);
        const rows = out['rows'] as Record<string, Record<string, unknown>>;
        const before = out['marksBefore'] as { kind: string }[];
        expect(out['result']).toEqual({ ...NONE, applied: 2 });
        expect(rows['account']['name']).toBe('Renamed');
        expect(rows['account']['password']).toBe('new-secret');
        expect(rows['position']['position_seconds']).toBe(999);
        expect(rows['recent']['viewed_at']).toBe('2026-12-01 09:00:00');
        expect(before.map((mark) => mark.kind)).toEqual(['position', 'recent']);
        // The position's old mark is gone (it would resend 500 over 999);
        // the history's mark, untouched by the restore, keeps its seq.
        expect(out['marksAfter']).toEqual([before[1]]);
    });

    it("a mark's date read by Firebase's clock (3R-FIREBASE-HORLOGE): late, the PC keeps its change; ahead, it loses", () => {
        const out = runOnSqlite(`
            const run = (offset, remoteAt) => {
                const pc = open();
                seed(pc);
                pc.exec('UPDATE playback_positions SET position_seconds = 500');
                pc.exec('UPDATE backup_outbox SET changed_at = 1000000');
                const remote = [remoteOf(pc, 'position', K.position, remoteAt, { position_seconds: 999 })];
                const result = offset === undefined
                    ? restore.applyBackupItems(pc, remote)
                    : restore.applyBackupItems(pc, remote, undefined, offset);
                return { result, seconds: rows(pc).position.position_seconds, marks: marks(pc).length };
            };
            // 5 s behind Firebase: its change at 1 000 000 was at 1 005 000.
            out.late = run(5000, 1003000);
            out.lateTie = run(5000, 1005000);
            out.lateOlder = run(5000, 1006000);
            // 5 s ahead: its change at 1 000 000 was at 995 000.
            out.ahead = run(-5000, 997000);
            // No gap given: the dates as they are (before this task).
            out.none = run(undefined, 1003000);
        `);
        const kept = { result: { ...NONE, kept: 1 }, seconds: 500, marks: 1 };
        const applied = {
            result: { ...NONE, applied: 1 },
            seconds: 999,
            marks: 0,
        };
        expect(out['late']).toEqual(kept);
        expect(out['lateTie']).toEqual(kept);
        expect(out['lateOlder']).toEqual(applied);
        expect(out['ahead']).toEqual(applied);
        expect(out['none']).toEqual(applied);
    });

    it('a remote deletion removes the row; one for a row the PC lacks changes nothing', () => {
        const out = runOnSqlite(`
            const pc = open();
            seed(pc);
            const remote = [
                gone('favorite', K.favorite, later),
                gone('recent', K.recent, later),
                gone('position', K.position, later),
                gone('favorite', key('p1', 'movie', '999'), later),
            ];
            out.result = restore.applyBackupItems(pc, remote);
            out.rows = rows(pc);
            out.marks = marks(pc);
        `);
        const rows = out['rows'] as Record<string, unknown>;
        expect(out['result']).toEqual({ ...NONE, applied: 3, unchanged: 1 });
        expect(rows['favorite']).toBeNull();
        expect(rows['recent']).toBeNull();
        expect(rows['position']).toBeNull();
        expect(rows['account']).not.toBeNull();
        expect(out['marks']).toEqual([]);
    });

    it('an account deleted remotely takes its rows; its older children do not come back; a downloaded title keeps its place, and gives it back with the account', () => {
        const out = runOnSqlite(`
            const pc = open();
            seed(pc);
            const other = key('p1', 'vod', '102');
            const removed = key('p1', 'vod', '103');
            pc.exec("INSERT INTO playback_positions (playlist_id, content_xtream_id, content_type, position_seconds, updated_at) VALUES ('p1', 102, 'vod', 900, '2026-11-30 21:00:00'), ('p1', 103, 'vod', 700, '2026-11-30 21:00:00')");
            // « Aliens » twice.
            pc.exec("INSERT INTO downloads (id, playlist_id, xtream_id, content_type, title, url) VALUES (6, 'p1', 103, 'vod', 'Alien 3', 'http://srv.example/103'), (7, 'p1', 101, 'vod', 'Alien', 'http://srv.example/101'), (8, 'p1', 102, 'vod', 'Aliens', 'http://srv.example/102'), (9, 'p1', 102, 'vod', 'Aliens', 'http://srv.example/102')");
            pc.exec('DELETE FROM backup_outbox');
            const kept = () => pc.prepare("SELECT key, value, updated_at FROM app_state WHERE key LIKE 'download-place:%' ORDER BY key").raw().all();
            // Minutes from now on; the base writes them to the second.
            const minute = (n) => Math.floor(later / 1000) * 1000 + n * 60000;
            const date = (n) => new Date(minute(n)).toISOString().slice(0, 19).replace('T', ' ');
            const minutes = (ms) => (ms - minute(0)) / 60000;
            const account = remoteOf(pc, 'account', K.account, later + 20);
            // The backup's own: an older place, a newer one, one removed.
            const back = [
                account,
                remoteOf(pc, 'position', K.position, later - 20),
                remoteOf(pc, 'position', other, minute(2), { position_seconds: 3000, updated_at: date(2) }),
                gone('position', removed, minute(2)),
            ];
            const watch = (id, positionSeconds, at) =>
                pc.prepare('UPDATE app_state SET value = ?, updated_at = ? WHERE key = ?').run(JSON.stringify({ durationSeconds: 7000, positionSeconds }), at, 'download-place:' + id);
            const places = () =>
                pc.prepare('SELECT content_xtream_id, position_seconds, duration_seconds, updated_at FROM playback_positions ORDER BY content_xtream_id').raw().all()
                    .map(([id, position, duration, at]) => [id, position, duration, minutes(Date.parse(at.replace(' ', 'T') + 'Z'))]);
            const sent = () =>
                outbox.readBackupMarks(pc, 100).map((mark) => [mark.kind, mark.key.split(outbox.BACKUP_KEY_SEPARATOR)[2], mark.op, minutes(mark.changedAt)]).sort();
            const remote = [
                remoteOf(pc, 'favorite', K.favorite, later - 10, { title: 'Old' }),
                gone('recent', K.recent, later - 5),
                remoteOf(pc, 'position', K.position, later + 10, { position_seconds: 42 }),
                gone('account', K.account, later),
            ];
            out.result = restore.applyBackupItems(pc, remote);
            out.rows = rows(pc);
            out.content = pc.prepare('SELECT COUNT(*) AS n FROM content').get().n;
            out.marks = marks(pc);
            out.again = restore.applyBackupItems(pc, remote);
            out.marksAgain = marks(pc);
            out.kept = kept();
            // Watched further while the account was gone.
            watch(7, 5000, date(1));
            out.returned = restore.applyBackupItems(pc, back);
            out.places = places();
            out.keptAfter = kept();
            out.sent = sent();
            // Deleted again, then back alone, as when listening: its places come later.
            restore.applyBackupItems(pc, [gone('account', K.account, minute(3))]);
            watch(9, 100, date(0));
            out.alone = restore.applyBackupItems(pc, [{ ...account, at: minute(4) }]);
            out.placesAlone = places();
            out.sentAlone = sent();
            out.then = restore.applyBackupItems(pc, [
                remoteOf(pc, 'position', K.position, minute(5), { position_seconds: 6000, updated_at: date(5) }),
                remoteOf(pc, 'position', other, minute(1), { position_seconds: 2500, updated_at: date(1) }),
            ]);
            out.placesThen = places();
            out.sentThen = sent();
        `);
        expect(out['result']).toEqual({
            ...NONE,
            applied: 1,
            ignored: 2,
            waiting: 1,
        });
        // DEFAUT-PLACE-FILM-TELECHARGE-SANS-COMPTE-F3.
        expect(out['kept']).toEqual([
            [
                'download-place:6',
                '{"durationSeconds":null,"positionSeconds":700}',
                '2026-11-30 21:00:00',
            ],
            [
                'download-place:7',
                '{"durationSeconds":7000,"positionSeconds":1200}',
                '2026-11-30 20:30:00',
            ],
            [
                'download-place:8',
                '{"durationSeconds":null,"positionSeconds":900}',
                '2026-11-30 21:00:00',
            ],
            [
                'download-place:9',
                '{"durationSeconds":null,"positionSeconds":900}',
                '2026-11-30 21:00:00',
            ],
        ]);
        expect(out['returned']).toEqual({ ...NONE, applied: 3, kept: 1 });
        expect(out['places']).toEqual([
            [101, 5000, 7000, 1],
            [102, 3000, null, 2],
        ]);
        expect(out['keptAfter']).toEqual([]);
        expect(out['sent']).toEqual([['position', '101', 'put', 1]]);
        // The account alone: its places are back at once, not dated « now »…
        expect(out['alone']).toEqual({ ...NONE, applied: 1 });
        expect(out['placesAlone']).toEqual(out['places']);
        expect(out['sentAlone']).toEqual([
            ['position', '101', 'put', 1],
            ['position', '102', 'put', 2],
        ]);
        // …so the newest wins afterwards, whichever device watched last.
        expect(out['then']).toEqual({ ...NONE, applied: 1, kept: 1 });
        expect(out['placesThen']).toEqual([
            [101, 6000, 7000, 5],
            [102, 3000, null, 2],
        ]);
        expect(out['sentThen']).toEqual([['position', '102', 'put', 2]]);
        expect(out['rows']).toEqual({
            account: null,
            favorite: null,
            recent: null,
            position: null,
        });
        expect(out['content']).toBe(0);
        expect(out['marks']).toEqual([]);
        expect(out['again']).toEqual({
            ...NONE,
            unchanged: 1,
            ignored: 2,
            waiting: 1,
        });
        expect(out['marksAgain']).toEqual([]);
    });

    it('a malformed item or one SQLite refuses is counted failed and leaves nothing behind', () => {
        const out = runOnSqlite(`
            const pc = open();
            seed(pc);
            const remote = [
                remoteOf(pc, 'favorite', K.favorite, later, { xtream_id: 202 }),
                { kind: 'account', key: 'p9', at: later, value: { type: 'xtream', id: 'p9' } },
                remoteOf(pc, 'position', K.position, later, { position_seconds: 77 }),
                { ...remoteOf(pc, 'favorite', K.favorite, later), key: key('p7', 'movie', '101') },
                { kind: 'favorite', key: 'p1', at: later, value: {} },
            ];
            out.before = rows(pc);
            out.result = restore.applyBackupItems(pc, remote);
            out.rows = rows(pc);
            out.p9 = pc.prepare("SELECT COUNT(*) AS n FROM playlists WHERE id = 'p9'").get().n;
            out.marks = marks(pc);
        `);
        const before = out['before'] as Record<string, unknown>;
        const rows = out['rows'] as Record<string, Record<string, unknown>>;
        expect(out['result']).toEqual({
            ...NONE,
            applied: 1,
            waiting: 1,
            failed: 3,
        });
        expect(rows['favorite']).toEqual(before['favorite']);
        expect(rows['position']['position_seconds']).toBe(77);
        expect(out['p9']).toBe(0);
        expect(out['marks']).toEqual([]);
    });
});
