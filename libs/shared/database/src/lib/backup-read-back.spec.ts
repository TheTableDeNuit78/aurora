import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * C298 b: the titles the listening read are read back from Firebase only when
 * this PC has none, or once a week — never at each start; the date of the last
 * read-back stays on this PC (never sent). Run on SQLite with the app's own
 * tables, as the app runs it (`backup-kind-heard.spec.ts`).
 */

type Out = Record<string, unknown>;

function runOnSqlite(body: string): Out {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('connection.ts')});
        const readBack = await import(${url('backup-read-back.ts')});
        const store = await import(${url('heard-french-store.ts')});
        const outbox = await import(${url('backup-outbox.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const open = () => {
            const sqlite = new Database(':memory:');
            sqlite.pragma('foreign_keys = ON');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
                try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            sqlite.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream')");
            return sqlite;
        };
        const DAY = 24 * 60 * 60 * 1000;
        const NOW = 1764705600000;
        const date = (db, value) =>
            db.prepare("INSERT INTO app_state (key, value) VALUES ('aurora:backup:read-back:heard', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(value);
        const stored = (db) =>
            db.prepare("SELECT value FROM app_state WHERE key = 'aurora:backup:read-back:heard'").get()?.value ?? null;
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

const BODY = `
    const empty = open();
    date(empty, String(NOW - DAY));
    out.emptyTable = readBack.backupKindsNotDue(empty, NOW);

    const db = open();
    store.writeHeardFrench(db, 'p1', [['movie:11', { f: true, v: 'french', n: 'Le Film', t: 100 }]]);
    out.neverRead = readBack.backupKindsNotDue(db, NOW);
    date(db, String(NOW - DAY));
    out.dayOld = readBack.backupKindsNotDue(db, NOW);
    date(db, String(NOW - 7 * DAY + 1));
    out.almostWeek = readBack.backupKindsNotDue(db, NOW);
    date(db, String(NOW - 7 * DAY));
    out.week = readBack.backupKindsNotDue(db, NOW);
    date(db, String(NOW + DAY));
    out.ahead = readBack.backupKindsNotDue(db, NOW);
    for (const bad of ['abc', '', '-5', '1.5']) {
        date(db, bad);
        (out.unreadable = out.unreadable || []).push(readBack.backupKindsNotDue(db, NOW));
    }

    const c = open();
    outbox.ensureBackupOutbox(c);
    store.writeHeardFrench(c, 'p1', [['movie:11', { f: true, v: 'french', n: 'Le Film', t: 100 }]]);
    c.exec('DELETE FROM backup_outbox');
    readBack.noteBackupReadBack(c, ['heard'], NOW);
    out.skippedKept = stored(c);
    readBack.noteBackupReadBack(c, [], NOW);
    out.read = stored(c);
    out.notDueAfter = readBack.backupKindsNotDue(c, NOW + DAY);
    readBack.noteBackupReadBack(c, [], NOW + 2 * DAY);
    out.again = stored(c);
    out.marks = c.prepare('SELECT kind, item_key FROM backup_outbox').all();
`;

describe('the branches read back now and then (C298 b)', () => {
    let out: Out;

    beforeAll(() => {
        out = runOnSqlite(BODY);
    });

    it('reads the titles when this PC has none, whatever the date', () => {
        expect(out['emptyTable']).toEqual([]);
    });

    it('reads them when never read, or a week gone; not before', () => {
        expect(out['neverRead']).toEqual([]);
        expect(out['dayOld']).toEqual(['heard']);
        expect(out['almostWeek']).toEqual(['heard']);
        expect(out['week']).toEqual([]);
    });

    it('reads them when the date is ahead (the clock turned back) or unreadable', () => {
        expect(out['ahead']).toEqual([]);
        expect(out['unreadable']).toEqual([[], [], [], []]);
    });

    it('keeps the date of a read-back only for the branches read, never sent to Firebase', () => {
        expect(out['skippedKept']).toBeNull();
        expect(out['read']).toBe('1764705600000');
        expect(out['notDueAfter']).toEqual(['heard']);
        expect(out['again']).toBe('1764878400000');
        expect(out['marks']).toEqual([]);
    });
});
