import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:43: « en commençant par les
 * réglages »): the `setting` kind of the backup — each `app_state` row under
 * `aurora:settings:` marked by the outbox, read as the sender sends it, and
 * read back by T3 (a PC keeps its own). And the outbox of an older app, whose
 * CHECK knows four kinds only, made again with every kind: its marks and
 * their `seq` kept, the counter never lowered, the settings marked once.
 * Run on SQLite with the app's own tables, as `backup-items.spec.ts`.
 */

type Mark = { kind: string; key: string; op: string; seq: number } | null;

function runOnSqlite<T>(body: string): T {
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
            outbox.ensureBackupOutbox(sqlite);
            return sqlite;
        };
        const S = 'aurora:settings:';
        const put = (sqlite, name, json) => sqlite.prepare("INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(S + name, json);
        const valueOf = (sqlite, name) => sqlite.prepare('SELECT value FROM app_state WHERE key = ?').get(S + name)?.value ?? null;
        const marks = (sqlite) => outbox.readBackupMarks(sqlite, 100000).map((m) => ({ kind: m.kind, key: m.key, op: m.op, seq: m.seq }));
        const markOf = (sqlite, kind, key) => marks(sqlite).find((m) => m.kind === kind && m.key === key) ?? null;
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

interface TriggersOut {
    inserted: Mark;
    other: Mark[];
    updated: Mark;
    sameValueSeq: number;
    deleted: Mark;
    renamedOld: Mark;
    renamedNew: Mark;
    read: unknown;
    readMissing: unknown;
    readBadName: unknown;
    keys: { kind: string; key: string }[];
    allKinds: string[];
}

const TRIGGERS = `
    const sqlite = open();
    sqlite.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream')");
    put(sqlite, 'app.theme', '"dark"');
    out.inserted = markOf(sqlite, 'setting', 'app.theme');
    sqlite.prepare("INSERT INTO app_state (key, value, updated_at) VALUES ('aurora:other', '1', datetime('now'))").run();
    sqlite.prepare("INSERT INTO app_state (key, value, updated_at) VALUES ('aurora:settings', '1', datetime('now'))").run();
    out.other = marks(sqlite).filter((m) => m.kind === 'setting' && m.key !== 'app.theme');
    put(sqlite, 'app.theme', '"light"');
    out.updated = markOf(sqlite, 'setting', 'app.theme');
    sqlite.prepare("UPDATE app_state SET updated_at = datetime('now', '+1 minute') WHERE key = ?").run(S + 'app.theme');
    sqlite.prepare('UPDATE app_state SET value = value WHERE key = ?').run(S + 'app.theme');
    out.sameValueSeq = markOf(sqlite, 'setting', 'app.theme').seq;
    put(sqlite, 'lists.muted', '{}');
    sqlite.prepare('DELETE FROM app_state WHERE key = ?').run(S + 'lists.muted');
    out.deleted = markOf(sqlite, 'setting', 'lists.muted');
    put(sqlite, 'app.language', '"fr"');
    sqlite.prepare('UPDATE app_state SET key = ? WHERE key = ?').run(S + 'app.locale', S + 'app.language');
    out.renamedOld = markOf(sqlite, 'setting', 'app.language');
    out.renamedNew = markOf(sqlite, 'setting', 'app.locale');
    out.read = items.readBackupItem(sqlite, { kind: 'setting', key: 'app.theme' });
    out.readMissing = items.readBackupItem(sqlite, { kind: 'setting', key: 'app.nope' });
    out.readBadName = items.readBackupItem(sqlite, { kind: 'setting', key: "app.theme' OR 1=1 --" });
    out.keys = outbox.readBackupKeys(sqlite, ['setting']);
    out.allKinds = [...new Set(outbox.readBackupKeys(sqlite).map((k) => k.kind))].sort();
`;

interface RebuildOut {
    oldRefusesSetting: boolean;
    sqlBefore: string;
    sqlAfter: string;
    kept: Mark[];
    counterAfter: number;
    seeded: Mark;
    accountsNotSeededAgain: number;
    triggersWork: Mark;
    secondSql: string;
    secondMarks: Mark[];
    secondSeeded: number;
    oldTriggerGone: number;
}

const REBUILD = `
    const sqlite = tables();
    sqlite.exec("INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream'), ('p2', 'Compte 2', 'xtream')");
    // The table and one trigger as the app of 2 Dec 2026 (e0321ef4c) made them.
    sqlite.exec(\`CREATE TABLE IF NOT EXISTS backup_outbox (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL CHECK (kind IN ('account', 'favorite', 'recent', 'position')),
        item_key TEXT NOT NULL,
        op TEXT NOT NULL CHECK (op IN ('put', 'delete')),
        changed_at INTEGER NOT NULL,
        UNIQUE (kind, item_key)
    )\`);
    sqlite.exec("CREATE TRIGGER backup_outbox_account_old AFTER INSERT ON playlists BEGIN INSERT INTO backup_outbox (kind, item_key, op, changed_at) VALUES ('account', NEW.id, 'put', 1); END");
    sqlite.exec("INSERT INTO backup_outbox (kind, item_key, op, changed_at) VALUES ('account', 'p1', 'put', 10), ('account', 'p2', 'delete', 20), ('favorite', 'x', 'put', 30)");
    sqlite.exec("DELETE FROM backup_outbox WHERE seq = 3");
    try {
        sqlite.exec("INSERT INTO backup_outbox (kind, item_key, op, changed_at) VALUES ('setting', 'app.theme', 'put', 1)");
        out.oldRefusesSetting = false;
    } catch { out.oldRefusesSetting = true; }
    put(sqlite, 'app.theme', '"dark"');
    put(sqlite, 'lists.homeHidden', '"[]"');
    out.sqlBefore = sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'backup_outbox'").get().sql;
    outbox.ensureBackupOutbox(sqlite);
    out.sqlAfter = sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'backup_outbox'").get().sql;
    out.kept = marks(sqlite).filter((m) => m.kind !== 'setting');
    out.counterAfter = sqlite.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'backup_outbox'").get().seq;
    out.seeded = markOf(sqlite, 'setting', 'app.theme');
    out.accountsNotSeededAgain = marks(sqlite).filter((m) => m.kind === 'account').length;
    out.oldTriggerGone = sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'backup_outbox_account_old'").get().n;
    put(sqlite, 'app.language', '"fr"');
    out.triggersWork = markOf(sqlite, 'setting', 'app.language');
    const before = JSON.stringify(marks(sqlite));
    outbox.ensureBackupOutbox(sqlite);
    out.secondSql = sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'backup_outbox'").get().sql;
    out.secondMarks = JSON.stringify(marks(sqlite)) === before ? [] : marks(sqlite);
    out.secondSeeded = marks(sqlite).filter((m) => m.kind === 'setting').length;
`;

interface SeedOut {
    seeded: string[];
}

const SEED = `
    const sqlite = tables();
    put(sqlite, 'app.theme', '"dark"');
    put(sqlite, 'lists.muted', '{}');
    sqlite.prepare("INSERT INTO app_state (key, value, updated_at) VALUES ('aurora:other', '1', datetime('now'))").run();
    outbox.ensureBackupOutbox(sqlite);
    out.seeded = marks(sqlite).filter((m) => m.kind === 'setting').map((m) => m.key).sort();
`;

interface RestoreOut {
    fresh: Record<string, number>;
    freshTheme: string | null;
    freshMuted: string | null;
    freshFolder: string | null;
    freshMarks: Mark[];
    freshKinds: string[][];
    owned: Record<string, number>;
    ownedTheme: string | null;
    ownedLanguage: string | null;
    ownedHidden: string | null;
    ownedMuted: string | null;
    ownedKinds: string[][];
    broken: Record<string, number>;
    newerLocal: Record<string, number>;
    newerLocalValue: string | null;
    deletedNotHad: Record<string, number>;
    shared: Record<string, number>;
    sharedTheme: string | null;
    sharedFrench: string | null;
    sharedMarks: Mark[];
    sharedNewer: Record<string, number>;
    sharedNewerFrench: string | null;
    sharedGone: Record<string, number>;
    sharedGoneFrench: string | null;
}

const RESTORE = `
    const at = Date.parse('2026-12-02T22:00:00Z');
    const s = (key, json) => ({ kind: 'setting', key, at, value: { json } });
    const counts = (r) => ({ applied: r.applied, kept: r.kept, unchanged: r.unchanged, failed: r.failed, waiting: r.waiting, ignored: r.ignored });

    // A new PC: nothing of its own, it takes them all (but its own folders).
    const fresh = open();
    const freshKinds = [];
    out.fresh = counts(restore.applyBackupItems(fresh, [
        s('app.theme', '"dark"'),
        s('lists.muted', '{"k":"[]"}'),
        s('app.downloadFolder', '"D:/films"'),
    ], (kinds) => freshKinds.push([...kinds])));
    out.freshTheme = valueOf(fresh, 'app.theme');
    out.freshMuted = valueOf(fresh, 'lists.muted');
    out.freshFolder = valueOf(fresh, 'app.downloadFolder');
    out.freshMarks = marks(fresh);
    out.freshKinds = freshKinds;

    // A PC with settings of its own: all its app.* stay (T3), a list it
    // never had is taken, a deleted list it had stays.
    const owned = open();
    put(owned, 'app.language', '"fr"');
    put(owned, 'lists.muted', '{"mine":"[1]"}');
    owned.exec('DELETE FROM backup_outbox');
    const ownedKinds = [];
    out.owned = counts(restore.applyBackupItems(owned, [
        s('app.theme', '"dark"'),
        s('app.language', '"en"'),
        s('lists.homeHidden', '"[\\\\"a\\\\"]"'),
        { kind: 'setting', key: 'lists.muted', at, deleted: true },
    ], (kinds) => ownedKinds.push([...kinds])));
    out.ownedTheme = valueOf(owned, 'app.theme');
    out.ownedLanguage = valueOf(owned, 'app.language');
    out.ownedHidden = valueOf(owned, 'lists.homeHidden');
    out.ownedMuted = valueOf(owned, 'lists.muted');
    out.ownedKinds = ownedKinds;

    // What cannot be written: never a row, never a throw.
    const broken = open();
    const brokenKinds = [];
    out.broken = counts(restore.applyBackupItems(broken, [
        s('app.theme', 'not json'),
        s("app.theme'--", '"x"'),
        s('app.language', 42),
        { kind: 'setting', key: 'app.zoom', at },
    ], (kinds) => brokenKinds.push([...kinds])));
    out.broken.calls = brokenKinds.length;

    // A change of this PC newer than Firebase's: its own stays.
    const newer = open();
    newer.prepare("INSERT INTO backup_outbox (kind, item_key, op, changed_at) VALUES ('setting', 'lists.homeHidden', 'put', ?)").run(at + 1000);
    out.newerLocal = counts(restore.applyBackupItems(newer, [s('lists.homeHidden', '"[]"')]));
    out.newerLocalValue = valueOf(newer, 'lists.homeHidden');

    // A deleted trace of a list this PC never had: nothing to do.
    const notHad = open();
    out.deletedNotHad = counts(restore.applyBackupItems(notHad, [{ kind: 'setting', key: 'lists.homeHidden', at, deleted: true }]));

    // C426 B: a PC with its settings takes the one both PCs share (the latest
    // written wins), keeps its other ones (T3), and posts nothing back.
    const shared = open();
    put(shared, 'app.theme', '"light"');
    put(shared, 'app.showFrenchContentOnly', 'true');
    shared.exec('DELETE FROM backup_outbox');
    out.shared = counts(restore.applyBackupItems(shared, [
        s('app.theme', '"dark"'),
        s('app.showFrenchContentOnly', 'false'),
    ]));
    out.sharedTheme = valueOf(shared, 'app.theme');
    out.sharedFrench = valueOf(shared, 'app.showFrenchContentOnly');
    out.sharedMarks = marks(shared);

    // Its own change of it, newer and not sent yet: it stays.
    const sharedNewer = open();
    put(sharedNewer, 'app.theme', '"light"');
    put(sharedNewer, 'app.showFrenchContentOnly', 'true');
    sharedNewer.exec('DELETE FROM backup_outbox');
    sharedNewer.prepare("INSERT INTO backup_outbox (kind, item_key, op, changed_at) VALUES ('setting', 'app.showFrenchContentOnly', 'put', ?)").run(at + 1000);
    out.sharedNewer = counts(restore.applyBackupItems(sharedNewer, [s('app.showFrenchContentOnly', 'false')]));
    out.sharedNewerFrench = valueOf(sharedNewer, 'app.showFrenchContentOnly');

    // Removed on another PC: T3, this PC keeps its own.
    const sharedGone = open();
    put(sharedGone, 'app.showFrenchContentOnly', 'true');
    sharedGone.exec('DELETE FROM backup_outbox');
    out.sharedGone = counts(restore.applyBackupItems(sharedGone, [{ kind: 'setting', key: 'app.showFrenchContentOnly', at, deleted: true }]));
    out.sharedGoneFrench = valueOf(sharedGone, 'app.showFrenchContentOnly');
`;

describe('the setting kind of the backup (3R-FIREBASE-TOUT-PETIT)', () => {
    let triggers: TriggersOut;
    let rebuild: RebuildOut;
    let seed: SeedOut;
    let restored: RestoreOut;

    beforeAll(() => {
        triggers = runOnSqlite<TriggersOut>(TRIGGERS);
        rebuild = runOnSqlite<RebuildOut>(REBUILD);
        seed = runOnSqlite<SeedOut>(SEED);
        restored = runOnSqlite<RestoreOut>(RESTORE);
    }, 120000);

    it('marks a setting written, changed, removed or renamed — and nothing else', () => {
        expect(triggers.inserted).toMatchObject({ key: 'app.theme', op: 'put' });
        expect(triggers.other).toEqual([]);
        expect(triggers.updated).toMatchObject({ op: 'put' });
        expect(triggers.updated?.seq).toBeGreaterThan(
            triggers.inserted?.seq ?? Infinity
        );
        // Only its date, or the same value: the mark does not move.
        expect(triggers.sameValueSeq).toBe(triggers.updated?.seq);
        expect(triggers.deleted).toMatchObject({ op: 'delete' });
        expect(triggers.renamedOld).toMatchObject({ op: 'delete' });
        expect(triggers.renamedNew).toMatchObject({ op: 'put' });
    });

    it('reads a setting as the sender sends it, and only by a proper name', () => {
        expect(triggers.read).toEqual({ json: '"light"' });
        expect(triggers.readMissing).toBeNull();
        expect(triggers.readBadName).toBeNull();
        expect(triggers.keys.map((k) => k.key).sort()).toEqual([
            'app.locale',
            'app.theme',
        ]);
        expect(triggers.keys.every((k) => k.kind === 'setting')).toBe(true);
        expect(triggers.allKinds).toEqual(['account', 'setting']);
    });

    it("makes an older app's outbox again: every mark and its seq kept, the counter never lowered", () => {
        expect(rebuild.oldRefusesSetting).toBe(true);
        expect(rebuild.sqlBefore).not.toContain("'setting'");
        expect(rebuild.sqlAfter).toContain("'setting'");
        expect(rebuild.kept).toEqual([
            { kind: 'account', key: 'p1', op: 'put', seq: 1 },
            { kind: 'account', key: 'p2', op: 'delete', seq: 2 },
        ]);
        // seq 3 was given then removed: never given again.
        expect(rebuild.seeded).toMatchObject({ op: 'put' });
        expect(rebuild.seeded?.seq).toBeGreaterThan(3);
        expect(rebuild.counterAfter).toBeGreaterThanOrEqual(3);
        // The kinds the old table had are not marked again.
        expect(rebuild.accountsNotSeededAgain).toBe(2);
        expect(rebuild.oldTriggerGone).toBe(0);
        expect(rebuild.triggersWork).toMatchObject({ op: 'put' });
    });

    it('does nothing more at the next start', () => {
        expect(rebuild.secondSql).toBe(rebuild.sqlAfter);
        expect(rebuild.secondMarks).toEqual([]);
        expect(rebuild.secondSeeded).toBe(3);
    });

    it('marks the settings already there when the table is new', () => {
        expect(seed.seeded).toEqual(['app.theme', 'lists.muted']);
    });

    it('a new PC takes the settings read back, never a folder of another PC', () => {
        expect(restored.fresh).toMatchObject({
            applied: 2,
            unchanged: 1,
            failed: 0,
        });
        expect(restored.freshTheme).toBe('"dark"');
        expect(restored.freshMuted).toBe('{"k":"[]"}');
        expect(restored.freshFolder).toBeNull();
        // Written back from Firebase: nothing to send again.
        expect(restored.freshMarks).toEqual([]);
        expect(restored.freshKinds).toEqual([['setting']]);
    });

    it('a PC with settings of its own keeps them all (T3), and takes a list it never had', () => {
        expect(restored.owned).toMatchObject({ applied: 1, kept: 3 });
        expect(restored.ownedTheme).toBeNull();
        expect(restored.ownedLanguage).toBe('"fr"');
        expect(restored.ownedHidden).toBe('"[\\"a\\"]"');
        expect(restored.ownedMuted).toBe('{"mine":"[1]"}');
        expect(restored.ownedKinds).toEqual([['setting']]);
    });

    it('writes nothing it cannot read, and says nothing was written', () => {
        expect(restored.broken).toMatchObject({
            failed: 4,
            applied: 0,
            calls: 0,
        });
        expect(restored.newerLocal).toMatchObject({ kept: 1, applied: 0 });
        expect(restored.newerLocalValue).toBeNull();
        expect(restored.deletedNotHad).toMatchObject({
            unchanged: 1,
            applied: 0,
        });
    });

    it('takes « Français seul » from the other PC over its own, keeps its other settings, and sends nothing back (C426 B)', () => {
        expect(restored.shared).toMatchObject({
            applied: 1,
            kept: 1,
            failed: 0,
        });
        expect(restored.sharedTheme).toBe('"light"');
        expect(restored.sharedFrench).toBe('false');
        expect(restored.sharedMarks).toEqual([]);
        // Its own change, newer and not sent yet, stays.
        expect(restored.sharedNewer).toMatchObject({ kept: 1, applied: 0 });
        expect(restored.sharedNewerFrench).toBe('true');
        // A removal stays T3's: this PC keeps its own.
        expect(restored.sharedGone).toMatchObject({ kept: 1, applied: 0 });
        expect(restored.sharedGoneFrench).toBe('true');
    });
});
