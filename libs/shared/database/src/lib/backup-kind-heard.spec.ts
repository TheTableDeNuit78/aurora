import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BACKUP_HEARD_MODULE } from './backup-kind-heard';
import { BACKUP_KIND_MODULES, backupKindModule } from './backup-kinds';

/**
 * 3R-FIREBASE-TOUT-PETIT + 3R-ECOUTE-TOUT (C289 a: « garde tout »): every
 * title the French-sound listening read goes to Firebase, one place each —
 * what marks the outbox, what is read, what a second PC writes back, and the
 * first marks on Hugo's base, whose outbox an older app made. Run on SQLite
 * with the app's own tables, as the app runs it (`backup-kind-catalog.spec.ts`).
 */

type Out = Record<string, unknown>;

function runOnSqlite(body: string): Out {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('connection.ts')});
        const { BACKUP_HEARD_MODULE: heard } = await import(${url('backup-kind-heard.ts')});
        const store = await import(${url('heard-french-store.ts')});
        const outbox = await import(${url('backup-outbox.ts')});
        const restore = await import(${url('backup-restore-items.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const SEP = String.fromCharCode(31);
        const tables = () => {
            const sqlite = new Database(':memory:');
            sqlite.pragma('foreign_keys = ON');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
                try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            return sqlite;
        };
        const open = () => {
            const sqlite = tables();
            sqlite.exec("CREATE TABLE backup_outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, item_key TEXT NOT NULL, op TEXT NOT NULL CHECK (op IN ('put','delete')), changed_at INTEGER NOT NULL, UNIQUE (kind, item_key))");
            for (const trigger of heard.triggers) sqlite.exec(trigger);
            return sqlite;
        };
        const key = (...parts) => parts.join(SEP);
        const shown = (itemKey) => itemKey.split(SEP).join('|');
        const marks = (sqlite) =>
            sqlite.prepare("SELECT item_key, op FROM backup_outbox WHERE kind = 'heard' ORDER BY item_key").all().map((m) => [shown(m.item_key), m.op]);
        const clear = (sqlite) => sqlite.exec('DELETE FROM backup_outbox');
        const rowOf = (sqlite, id, type = 'movie', playlist = 'p1') =>
            sqlite.prepare('SELECT f, v, n, t FROM heard_french WHERE playlist_id = ? AND type = ? AND xtream_id = ?').get(playlist, type, id) ?? null;
        const AT = 1764705600000;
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

/** PC 1: the listening reads, reads again, changes a verdict; an account goes. */
const MARKS_BODY = `
    const a = open();
    a.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream'), ('p2', 'Compte 2', 'xtream')");
    store.writeHeardFrench(a, 'p1', [
        ['movie:11', { f: true, v: 'french', n: 'Le Film', t: 100 }],
        ['series:12', { f: false, v: 'other', n: 'The Show', t: 100 }],
    ]);
    out.firstBatch = marks(a);
    clear(a);
    store.writeHeardFrench(a, 'p1', [['movie:11', { f: true, v: 'french', n: 'Le Film', t: 100 }]]);
    out.sameBatch = marks(a);
    a.exec('UPDATE heard_french SET f = f, v = v, n = n, t = t');
    out.sameUpdate = marks(a);
    store.writeHeardFrench(a, 'p1', [['series:12', { f: true, v: 'french', n: 'The Show', t: 200 }]]);
    out.changed = marks(a);
    clear(a);
    a.exec("UPDATE heard_french SET xtream_id = 13 WHERE type = 'series' AND xtream_id = 12");
    out.moved = marks(a);
    out.source = a.prepare('SELECT ' + heard.source[0] + ' AS item_key FROM ' + heard.source[1]).all().map((r) => shown(r.item_key)).sort();
    out.read = heard.read(a, key('p1', 'movie', '11'));
    out.readGone = heard.read(a, key('p1', 'movie', '99'));
    out.badReads = [key('p1', 'movie'), key('p1', 'live', '11'), key('p1', 'movie', 'onze'), key('p1', 'movie', '-11'), key('', 'movie', '11'), 7].map((k) => heard.read(a, k));
    clear(a);
    a.exec("DELETE FROM heard_french WHERE type = 'movie' AND xtream_id = 11");
    out.removed = marks(a);
    store.writeHeardFrench(a, 'p2', [['movie:21', { f: false, v: 'unknown', n: 'Autre', t: 5 }]]);
    clear(a);
    a.exec("DELETE FROM playlists WHERE id = 'p2'");
    out.cascade = marks(a);
    out.cascadeRows = a.prepare("SELECT count(*) AS n FROM heard_french WHERE playlist_id = 'p2'").get().n;
`;

/** PC 2 gets them back: once, never an older reading over a newer one. */
const APPLY_BODY = `
    const b = open();
    b.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream')");
    const item = (k, extra) => Object.assign({ kind: 'heard', key: k, at: AT }, extra);
    const film = { type: 'movie', xtream_id: 11, f: 1, v: 'french', n: 'Le Film', t: 100 };
    out.apply = heard.apply(b, item(key('p1', 'movie', '11'), { value: film }));
    out.applyRow = rowOf(b, 11);
    out.applyAgain = heard.apply(b, item(key('p1', 'movie', '11'), { value: film }));
    out.older = heard.apply(b, item(key('p1', 'movie', '11'), { value: { ...film, f: 0, v: 'other', t: 50 } }));
    out.olderRow = rowOf(b, 11);
    out.newer = heard.apply(b, item(key('p1', 'movie', '11'), { value: { ...film, f: false, v: 'other', t: 300 } }));
    out.newerRow = rowOf(b, 11);
    out.named = heard.apply(b, item(key('p1', 'series', '12'), { value: { f: true, v: 'unknown', n: 'Série FR', t: 0 } }));
    out.namedRow = rowOf(b, 12, 'series');
    out.waiting = heard.apply(b, item(key('p9', 'movie', '11'), { value: film }));
    out.failed = [
        heard.apply(b, item(key('p1', 'movie', '11'), { value: null })),
        heard.apply(b, item(key('p1', 'movie', '11'), {})),
        heard.apply(b, item(key('p1', 'movie', '11'), { value: [1] })),
        heard.apply(b, item(key('p1', 'movie', '11'), { value: { ...film, v: 'maybe' } })),
        heard.apply(b, item(key('p1', 'movie', '11'), { value: { ...film, f: 2 } })),
        heard.apply(b, item(key('p1', 'movie', '11'), { value: { ...film, n: 5 } })),
        heard.apply(b, item(key('p1', 'movie', '11'), { value: { ...film, t: -1 } })),
        heard.apply(b, item(key('p1', 'movie', '11'), { value: { ...film, t: 1.5 } })),
        heard.apply(b, item(key('p1', 'movie', '11'), { value: { ...film, t: '400' } })),
        heard.apply(b, item(key('p1', 'live', '11'), { value: film })),
        heard.apply(b, item(key('p1', 'movie'), { value: film })),
    ];
    out.failedRow = rowOf(b, 11);
    out.deleted = heard.apply(b, item(key('p1', 'movie', '11'), { deleted: true }));
    out.deletedRow = rowOf(b, 11);
    out.deletedAgain = heard.apply(b, item(key('p1', 'movie', '11'), { deleted: true }));
`;

/**
 * Hugo's base: its outbox an older app made, without 'heard', and the titles
 * the listening already read. The next start marks each once, never again.
 */
const FIRST_MARKS_BODY = `
    const c = tables();
    c.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream')");
    c.exec(\`CREATE TABLE backup_outbox (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL CHECK (kind IN ('account', 'favorite', 'recent', 'position', 'setting', 'category', 'pin', 'epg-link')),
        item_key TEXT NOT NULL,
        op TEXT NOT NULL CHECK (op IN ('put', 'delete')),
        changed_at INTEGER NOT NULL,
        UNIQUE (kind, item_key)
    )\`);
    store.writeHeardFrench(c, 'p1', [
        ['movie:11', { f: true, v: 'french', n: 'Le Film', t: 100 }],
        ['movie:12', { f: false, v: 'other', n: 'Other', t: 100 }],
        ['series:13', { f: false, v: 'unknown', n: 'Série', t: 0 }],
    ]);
    outbox.ensureBackupOutbox(c);
    const heardMarks = () => outbox.readBackupMarks(c, 100000).filter((m) => m.kind === 'heard').map((m) => [shown(m.key), m.op]).sort();
    out.firstMarks = heardMarks();
    outbox.ensureBackupOutbox(c);
    out.secondStart = heardMarks();
    for (const m of outbox.readBackupMarks(c, 100000)) outbox.clearBackupMark(c, m);
    outbox.ensureBackupOutbox(c);
    out.afterSent = heardMarks();
    store.writeHeardFrench(c, 'p1', [['movie:14', { f: true, v: 'french', n: 'Nouveau', t: 400 }]]);
    out.triggersLaid = heardMarks();
`;

/**
 * A new PC's read-back, the whole way (`applyBackupItems`): the row of the
 * titles shown, the one the filter reads at each start, made again in the
 * same transaction — or nothing at all.
 */
const RESTORE_BODY = `
    const withAccounts = () => {
        const sqlite = tables();
        outbox.ensureBackupOutbox(sqlite);
        sqlite.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream'), ('p2', 'Compte 2', 'xtream')");
        return sqlite;
    };
    const item = (k, extra) => Object.assign({ kind: 'heard', key: k, at: AT }, extra);
    const title = (type, id, v, n) => ({ type, xtream_id: id, f: v === 'french' ? 1 : 0, v, n, t: 100 });
    const shownOf = (sqlite, id) => {
        const row = sqlite.prepare('SELECT value FROM app_state WHERE key = ?').get('aurora:heard-french:' + id);
        return row === undefined ? null : Object.keys(JSON.parse(row.value)).sort();
    };
    const d = withAccounts();
    const kinds = [];
    out.restored = restore.applyBackupItems(d, [
        item(key('p1', 'movie', '11'), { value: title('movie', 11, 'french', 'Le Film') }),
        item(key('p1', 'movie', '12'), { value: title('movie', 12, 'other', 'Other') }),
        item(key('p2', 'series', '21'), { value: title('series', 21, 'french', 'Série') }),
    ], (applied) => kinds.push([...applied])).applied;
    out.kinds = kinds;
    out.shown = [shownOf(d, 'p1'), shownOf(d, 'p2')];
    out.marksLeft = d.prepare("SELECT count(*) AS n FROM backup_outbox WHERE kind = 'heard'").get().n;
    restore.applyBackupItems(d, [item(key('p1', 'movie', '11'), { deleted: true, at: AT + 1 })]);
    out.shownAfterDelete = [shownOf(d, 'p1'), shownOf(d, 'p2')];

    const e = withAccounts();
    e.exec("CREATE TRIGGER disk_full BEFORE INSERT ON app_state WHEN NEW.key LIKE 'aurora:heard-french:%' BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    try {
        restore.applyBackupItems(e, [item(key('p1', 'movie', '11'), { value: title('movie', 11, 'french', 'Le Film') })]);
        out.failure = null;
    } catch (error) {
        out.failure = String(error.message);
    }
    out.failureRows = e.prepare('SELECT count(*) AS n FROM heard_french').get().n;
`;

describe('backup kind « heard »: the titles the listening read (3R-ECOUTE-TOUT)', () => {
    it('has its own name and branch, in clear by account, listed last', () => {
        expect(BACKUP_HEARD_MODULE.kind).toBe('heard');
        expect(BACKUP_HEARD_MODULE.branch).toBe('heard');
        expect(BACKUP_HEARD_MODULE.shape).toBe('account');
        expect(BACKUP_HEARD_MODULE.keyFields).toEqual(['type', 'xtream_id']);
        expect(BACKUP_KIND_MODULES[BACKUP_KIND_MODULES.length - 1]).toBe(
            BACKUP_HEARD_MODULE
        );
        expect(backupKindModule('heard')).toBe(BACKUP_HEARD_MODULE);
        const others = BACKUP_KIND_MODULES.filter(
            (m) => m !== BACKUP_HEARD_MODULE
        ).reduce<string[]>((all, m) => all.concat([m.kind, m.branch]), []);
        expect(others).not.toContain('heard');
        const names = BACKUP_HEARD_MODULE.triggers.map(
            (trigger) => /^CREATE TRIGGER (\S+) /.exec(trigger)?.[1] ?? ''
        );
        expect(names).toEqual([
            'backup_outbox_heard_ins',
            'backup_outbox_heard_upd',
            'backup_outbox_heard_del',
        ]);
    });

    describe('on SQLite', () => {
        let pc1: Out;
        let pc2: Out;
        let first: Out;
        let restored: Out;

        beforeAll(() => {
            pc1 = runOnSqlite(MARKS_BODY);
            pc2 = runOnSqlite(APPLY_BODY);
            first = runOnSqlite(FIRST_MARKS_BODY);
            restored = runOnSqlite(RESTORE_BODY);
        });

        it("a read-back makes the row of each account's titles shown again, in its transaction", () => {
            expect(restored['restored']).toBe(3);
            expect(restored['kinds']).toEqual([['heard']]);
            expect(restored['shown']).toEqual([['movie:11'], ['series:21']]);
            expect(restored['marksLeft']).toBe(0);
            expect(restored['shownAfterDelete']).toEqual([[], ['series:21']]);
        });

        it('a row of titles shown it cannot write undoes the whole read-back', () => {
            expect(restored['failure']).toContain('disk full');
            expect(restored['failureRows']).toBe(0);
        });

        it('marks a title read, a verdict changed, a title removed; never the same batch twice', () => {
            expect(pc1['firstBatch']).toEqual([
                ['p1|movie|11', 'put'],
                ['p1|series|12', 'put'],
            ]);
            expect(pc1['sameBatch']).toEqual([]);
            expect(pc1['sameUpdate']).toEqual([]);
            expect(pc1['changed']).toEqual([['p1|series|12', 'put']]);
            expect(pc1['moved']).toEqual([
                ['p1|series|12', 'delete'],
                ['p1|series|13', 'put'],
            ]);
            expect(pc1['removed']).toEqual([['p1|movie|11', 'delete']]);
        });

        it('marks nothing for the titles that go with their account', () => {
            expect(pc1['cascade']).toEqual([]);
            expect(pc1['cascadeRows']).toBe(0);
        });

        it('reads a title, its verdict and when — nothing else', () => {
            expect(pc1['read']).toEqual({
                type: 'movie',
                xtream_id: 11,
                f: 1,
                v: 'french',
                n: 'Le Film',
                t: 100,
            });
            expect(pc1['readGone']).toBeNull();
            expect(pc1['badReads']).toEqual([
                null,
                null,
                null,
                null,
                null,
                null,
            ]);
            expect(pc1['source']).toEqual(['p1|movie|11', 'p1|series|13']);
        });

        it('a second PC writes it once; the newest reading wins', () => {
            expect(pc2['apply']).toBe('applied');
            expect(pc2['applyRow']).toEqual({
                f: 1,
                v: 'french',
                n: 'Le Film',
                t: 100,
            });
            expect(pc2['applyAgain']).toBe('unchanged');
            expect(pc2['older']).toBe('unchanged');
            expect(pc2['olderRow']).toEqual({
                f: 1,
                v: 'french',
                n: 'Le Film',
                t: 100,
            });
            expect(pc2['newer']).toBe('applied');
            expect(pc2['newerRow']).toEqual({
                f: 0,
                v: 'other',
                n: 'Le Film',
                t: 300,
            });
            expect(pc2['named']).toBe('applied');
            expect(pc2['namedRow']).toEqual({
                f: 1,
                v: 'unknown',
                n: 'Série FR',
                t: 0,
            });
        });

        it('waits for an account not on this PC; refuses what it cannot read', () => {
            expect(pc2['waiting']).toBe('waiting');
            expect(pc2['failed']).toEqual(Array(11).fill('failed'));
            expect(pc2['failedRow']).toEqual({
                f: 0,
                v: 'other',
                n: 'Le Film',
                t: 300,
            });
        });

        it('a deletion removes it, once', () => {
            expect(pc2['deleted']).toBe('applied');
            expect(pc2['deletedRow']).toBeNull();
            expect(pc2['deletedAgain']).toBe('unchanged');
        });

        it("marks the titles already read once, on Hugo's base whose outbox an older app made", () => {
            expect(first['firstMarks']).toEqual([
                ['p1|movie|11', 'put'],
                ['p1|movie|12', 'put'],
                ['p1|series|13', 'put'],
            ]);
            expect(first['secondStart']).toEqual(first['firstMarks']);
            expect(first['afterSent']).toEqual([]);
            expect(first['triggersLaid']).toEqual([['p1|movie|14', 'put']]);
        });
    });
});
