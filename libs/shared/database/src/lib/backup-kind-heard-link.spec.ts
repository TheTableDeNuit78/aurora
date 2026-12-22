import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BACKUP_READ_BACK_PREFIX } from './backup-read-back';
import {
    BACKUP_HEARD_LINK_MODULE,
    HEARD_READ_BACK_KEY,
    heardLinkedAccounts,
} from './backup-kind-heard-link';
import { BACKUP_KIND_MODULES, backupKindModule } from './backup-kinds';
import { BACKUP_HEARD_MODULE } from './backup-kind-heard';

/**
 * 3R-FIREBASE-REPRISE-FOURNISSEUR (C347 b; Hugo, 3 Dec 2026 at 23:51: « même
 * si je supprime et que c'est le même fournisseur, il reprend les titres déjà
 * lus »): the titles of an account deleted follow its provider through
 * Firebase too. Run on SQLite with the app's own tables, as the app runs it,
 * like `heard-french-kept.spec.ts`: PC 1 deletes the account, every other PC
 * reads back what PC 1 sent (the link, then the titles under the old id, as
 * `backup-restore.ts` hands them).
 */

type Row = Record<string, unknown>;
type Out = Record<string, unknown>;

const SEP = String.fromCharCode(31);
const PROVIDER = `provider.test:8080${SEP}hugo-user`;

function runOnSqlite(): Out {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('connection.ts')});
        const store = await import(${url('heard-french-store.ts')});
        const kept = await import(${url('heard-french-kept.ts')});
        const outbox = await import(${url('backup-outbox.ts')});
        const items = await import(${url('backup-items.ts')});
        const restore = await import(${url('backup-restore-items.ts')});
        const link = await import(${url('backup-kind-heard-link.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const SEP = String.fromCharCode(31);
        const AT = 1700000000000;
        const P = ['http://Provider.Test:8080/', 'hugo-user'];
        const base = () => {
            const db = new Database(':memory:');
            db.pragma('foreign_keys = ON');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
                try { db.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            store.ensureHeardFrenchTable(db);
            kept.ensureHeardFrenchKept(db);
            outbox.ensureBackupOutbox(db);
            return db;
        };
        const account = (db, id, server, user) => db.prepare("INSERT INTO playlists (id, name, type, serverUrl, username, password) VALUES (?, ?, 'xtream', ?, ?, 'secret')").run(id, id, server, user);
        const heardOf = (db, id) => db.prepare('SELECT type, xtream_id, f, v, n, t FROM heard_french WHERE playlist_id = ? ORDER BY type, xtream_id').all(id);
        const keptRows = (db) => db.prepare('SELECT provider, type, xtream_id, f, v, n, t FROM heard_french_kept ORDER BY provider, type, xtream_id').all();
        const shown = (db, id) => db.prepare('SELECT value FROM app_state WHERE key = ?').get('aurora:heard-french:' + id)?.value ?? null;
        const linkMarks = (db) => outbox.readBackupMarks(db, 100000).filter((m) => m.kind === 'heard-link').map((m) => [m.key, m.op]).sort();
        const out = {};

        // PC 1: the account « s », three titles read, then deleted.
        const pc1 = base();
        account(pc1, 'old-a', ...P);
        store.writeHeardFrench(pc1, 'old-a', [
            ['movie:1', { f: true, v: 'french', n: 'FR - Heat (1995)', t: 10 }],
            ['movie:2', { f: false, v: 'other', n: 'EN - Alien (1979)', t: 20 }],
            ['series:3', { f: false, v: 'unknown', n: 'EN - Breaking Bad', t: 30 }],
        ]);
        out.before = heardOf(pc1, 'old-a');
        // What PC 1 sent of them: under the old id, as the read-back of another PC hands them.
        const heardKeys = outbox.readBackupMarks(pc1, 100000).filter((m) => m.kind === 'heard').map((m) => m.key);
        const remoteHeard = heardKeys.map((key) => ({ kind: 'heard', key, at: AT, value: items.readBackupItem(pc1, { kind: 'heard', key }) }));
        pc1.prepare('DELETE FROM backup_outbox').run();
        pc1.prepare("DELETE FROM playlists WHERE id = 'old-a'").run();
        const marks = outbox.readBackupMarks(pc1, 100000);
        out.links = linkMarks(pc1);
        out.linkValue = items.readBackupItem(pc1, { kind: 'heard-link', key: 'old-a' });
        const sealed = (kind) => kind === 'account' || outbox.backupKindModule(kind)?.shape === 'sealed';
        out.inClear = marks.map((m) => ({ kind: m.kind, key: m.key, op: m.op, value: sealed(m.kind) ? 'sealed' : items.readBackupItem(pc1, m) }));
        const remote = [{ kind: 'heard-link', key: 'old-a', at: AT + 100, value: out.linkValue }, ...remoteHeard];
        out.remoteKeys = remote.map((item) => item.key.split(SEP).join('/'));

        // PC 2, an empty base: the read-back, then « s » added by hand (a new id).
        const pc2 = base();
        out.pc2Restored = restore.applyBackupItems(pc2, remote);
        out.pc2Kept = keptRows(pc2);
        account(pc2, 'new-b', ...P);
        out.pc2B = heardOf(pc2, 'new-b');
        out.pc2KeptAfter = keptRows(pc2).length;

        // PC 3: « s » there before the read-back.
        const pc3 = base();
        account(pc3, 'new-b', ...P);
        pc3.prepare("INSERT INTO app_state (key, value, updated_at) VALUES (?, '1', datetime('now'))").run(link.HEARD_READ_BACK_KEY);
        pc3.prepare('DELETE FROM backup_outbox').run();
        out.pc3ShownBefore = shown(pc3, 'new-b');
        const kinds3 = [];
        out.pc3Restored = restore.applyBackupItems(pc3, remote, (kinds) => kinds.forEach((kind) => kinds3.push(kind)));
        out.pc3Kinds = kinds3.sort();
        out.pc3B = heardOf(pc3, 'new-b');
        out.pc3Kept = keptRows(pc3).length;
        out.pc3Marks = outbox.readBackupMarks(pc3, 100000).length;
        out.pc3Refreshed = kept.refreshTakenBackHeardFrench(pc3).map(([key]) => key);
        out.pc3ShownAfter = shown(pc3, 'new-b');
        out.pc3Orphan = shown(pc3, 'old-a');
        out.pc3ReadBackDate = pc3.prepare('SELECT value FROM app_state WHERE key = ?').get(link.HEARD_READ_BACK_KEY) ?? null;
        out.pc3Again = restore.applyBackupItems(pc3, remote);
        out.pc3BAgain = heardOf(pc3, 'new-b');

        // PC 4: « s » there, its title 1 read again later, with another verdict.
        const pc4 = base();
        account(pc4, 'new-b', ...P);
        store.writeHeardFrench(pc4, 'new-b', [['movie:1', { f: false, v: 'other', n: 'EN - Heat (1995)', t: 99 }]]);
        out.pc4Restored = restore.applyBackupItems(pc4, remote);
        out.pc4B = heardOf(pc4, 'new-b');

        // PC 5: the same server with another user, another server with the same user.
        const pc5 = base();
        account(pc5, 'p-prime', 'http://Provider.Test:8080/', 'autre');
        account(pc5, 'other-server', 'http://other.test:8080/', 'hugo-user');
        out.pc5Restored = restore.applyBackupItems(pc5, remote);
        out.pc5PPrime = heardOf(pc5, 'p-prime');
        out.pc5Other = heardOf(pc5, 'other-server');
        out.pc5Kept = keptRows(pc5).length;

        // PC 6: the account restored with its own id, beside one of the same provider.
        const pc6 = base();
        account(pc6, 'old-a', ...P);
        account(pc6, 'new-b', ...P);
        out.pc6Restored = restore.applyBackupItems(pc6, remote);
        out.pc6Old = heardOf(pc6, 'old-a');
        out.pc6New = heardOf(pc6, 'new-b');

        // PC 7: the read-back twice, then « s » added, then once more.
        const pc7 = base();
        out.pc7First = restore.applyBackupItems(pc7, remote);
        out.pc7Second = restore.applyBackupItems(pc7, remote);
        out.pc7Kept = keptRows(pc7);
        account(pc7, 'new-b', ...P);
        out.pc7Third = restore.applyBackupItems(pc7, remote);
        out.pc7B = heardOf(pc7, 'new-b');
        out.pc7KeptAfter = keptRows(pc7).length;

        // PC 8: two links that cannot be read, beside the good one.
        const pc8 = base();
        account(pc8, 'new-b', ...P);
        out.pc8Restored = restore.applyBackupItems(pc8, [
            { kind: 'heard-link', key: 'old-x', at: AT, value: { p: 42 } },
            { kind: 'heard-link', key: 'old-y', at: AT, value: { p: 'no-user-here' } },
            ...remote,
        ]);
        out.pc8B = heardOf(pc8, 'new-b');
        out.pc8Links = pc8.prepare('SELECT account_id FROM heard_french_link ORDER BY account_id').all().map((row) => row.account_id);

        // PC 9: two accounts of the provider, written two ways.
        const pc9 = base();
        account(pc9, 'b1', ...P);
        account(pc9, 'b2', ' https://provider.test:8080 ', ' hugo-user ');
        restore.applyBackupItems(pc9, remote);
        out.pc9 = [heardOf(pc9, 'b1').length, heardOf(pc9, 'b2').length];
        out.pc9Refreshed = kept.refreshTakenBackHeardFrench(pc9).map(([key]) => key).sort();

        // PC 1 again (C335 c): « s » added on the same PC, then deleted and added twice more.
        account(pc1, 'b1', ...P);
        out.pc1B1 = heardOf(pc1, 'b1');
        pc1.prepare("DELETE FROM playlists WHERE id = 'b1'").run();
        account(pc1, 'b2', 'https://provider.test:8080', 'hugo-user');
        pc1.prepare("DELETE FROM playlists WHERE id = 'b2'").run();
        account(pc1, 'b3', ...P);
        out.pc1B3 = heardOf(pc1, 'b3');
        out.pc1Links = pc1.prepare('SELECT account_id, provider FROM heard_french_link ORDER BY account_id').all();
        out.pc1LinkMarks = linkMarks(pc1);
        out.pc1Kept = keptRows(pc1).length;
        out.pc1Again = restore.applyBackupItems(pc1, remote);
        out.pc1B3Again = heardOf(pc1, 'b3');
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

const rows = (value: unknown): Row[] => value as Row[];
const titleOne = (value: unknown): Row | undefined =>
    rows(value).find(
        (row) => row['type'] === 'movie' && row['xtream_id'] === 1
    );

describe('the titles of an account deleted follow its provider through Firebase (C347 b)', () => {
    let out: Out;

    beforeAll(() => {
        out = runOnSqlite();
    });

    it('1. PC 1: the account deleted leaves one link, its provider sealed; nothing in clear names it', () => {
        const inClear = out['inClear'] as Row[];
        expect(JSON.stringify(inClear)).not.toMatch(
            /provider\.test|hugo-user/i
        );
        expect(out['links']).toEqual([['old-a', 'put']]);
        expect(out['linkValue']).toEqual({ p: PROVIDER });
        expect(backupKindModule('heard-link')?.shape).toBe('sealed');
        expect(inClear.map((mark) => mark['kind']).sort()).toEqual([
            'account',
            'heard-link',
        ]);
        // The titles go under the old id, never the provider.
        expect(JSON.stringify(out['remoteKeys'])).not.toMatch(
            /provider\.test|hugo-user/i
        );
    });

    it('2. PC 2: the read-back keeps them under the provider; « s » added later takes all three', () => {
        expect(out['pc2Restored']).toEqual({
            applied: 4,
            kept: 0,
            waiting: 0,
            unchanged: 0,
            ignored: 0,
            failed: 0,
        });
        expect(rows(out['pc2Kept'])).toHaveLength(3);
        expect(rows(out['pc2B'])).toHaveLength(3);
        expect(out['pc2B']).toEqual(out['before']);
        expect(out['pc2KeptAfter']).toBe(0);
    });

    it('3. PC 3: « s » already there takes them in the read-back, and its row of the titles shown is made again', () => {
        expect(rows(out['pc3B'])).toHaveLength(3);
        expect(out['pc3B']).toEqual(out['before']);
        expect(out['pc3Kept']).toBe(0);
        expect(out['pc3Kinds']).toEqual(['heard', 'heard-link']);
        // The marks the triggers posted while restoring are taken back.
        expect(out['pc3Marks']).toBe(0);
        expect(out['pc3Refreshed']).toEqual(['aurora:heard-french:new-b']);
        expect(out['pc3ShownAfter']).not.toBe(out['pc3ShownBefore']);
        expect(out['pc3ShownAfter']).not.toBeNull();
        // No row of the titles shown for the old account, which is not here.
        expect(out['pc3Orphan']).toBeNull();
        // A new link: the titles branch is read at the next start (C298 b).
        expect(out['pc3ReadBackDate']).toBeNull();
    });

    it('4. (guard) the newest reading wins: a title read later on this PC keeps its verdict', () => {
        expect(rows(out['pc4B'])).toHaveLength(3);
        expect(titleOne(out['pc4B'])).toEqual({
            type: 'movie',
            xtream_id: 1,
            f: 0,
            v: 'other',
            n: 'EN - Heat (1995)',
            t: 99,
        });
    });

    it('5. (guard) another provider takes nothing: the same server with another user, another server', () => {
        expect(rows(out['pc5PPrime'])).toHaveLength(0);
        expect(rows(out['pc5Other'])).toHaveLength(0);
        expect(out['pc5Kept']).toBe(3);
    });

    it('6. (guard) the same PC (C335 c): « s » added again takes them; three times, one link per old account', () => {
        expect(rows(out['pc1B1'])).toHaveLength(3);
        expect(out['pc1B1']).toEqual(out['before']);
        expect(out['pc1B3']).toEqual(out['before']);
        expect(out['pc1Links']).toEqual([
            { account_id: 'b1', provider: PROVIDER },
            { account_id: 'b2', provider: PROVIDER },
            { account_id: 'old-a', provider: PROVIDER },
        ]);
        expect(out['pc1LinkMarks']).toEqual([
            ['b1', 'put'],
            ['b2', 'put'],
            ['old-a', 'put'],
        ]);
        expect(out['pc1Kept']).toBe(0);
        // Its own link read back: nothing more.
        expect((out['pc1Again'] as Row)['applied']).toBe(0);
        expect(out['pc1B3Again']).toEqual(out['before']);
    });

    it('7. the read-back twice applies nothing twice; no title twice anywhere', () => {
        expect((out['pc7Second'] as Row)['applied']).toBe(0);
        expect((out['pc7Second'] as Row)['unchanged']).toBe(4);
        expect(rows(out['pc7Kept'])).toHaveLength(3);
        expect(rows(out['pc7B'])).toHaveLength(3);
        expect(out['pc7B']).toEqual(out['before']);
        expect((out['pc7Third'] as Row)['applied']).toBe(0);
        expect(out['pc7KeptAfter']).toBe(0);
        expect((out['pc3Again'] as Row)['applied']).toBe(0);
        expect(rows(out['pc3BAgain'])).toHaveLength(3);
    });

    it('the account restored with its own id takes them as before; the link changes nothing', () => {
        expect(out['pc6Old']).toEqual(out['before']);
        expect(rows(out['pc6New'])).toHaveLength(0);
    });

    it('a link that cannot be read fails alone; the rest of the read-back goes through', () => {
        expect((out['pc8Restored'] as Row)['failed']).toBe(2);
        expect((out['pc8Restored'] as Row)['applied']).toBe(4);
        expect(out['pc8B']).toEqual(out['before']);
        expect(out['pc8Links']).toEqual(['old-a']);
    });

    it('two accounts of the provider on one PC both take them', () => {
        expect(out['pc9']).toEqual([3, 3]);
        expect(out['pc9Refreshed']).toEqual([
            'aurora:heard-french:b1',
            'aurora:heard-french:b2',
        ]);
    });

    it('is listed before the titles, sealed, with its own name, branch and triggers', () => {
        expect(BACKUP_KIND_MODULES.indexOf(BACKUP_HEARD_LINK_MODULE)).toBe(
            BACKUP_KIND_MODULES.indexOf(BACKUP_HEARD_MODULE) - 1
        );
        expect([
            BACKUP_HEARD_LINK_MODULE.kind,
            BACKUP_HEARD_LINK_MODULE.branch,
        ]).toEqual(['heard-link', 'heard-links']);
        expect(BACKUP_HEARD_LINK_MODULE.readBackEveryMs).toBeUndefined();
        expect(
            BACKUP_HEARD_LINK_MODULE.triggers.map(
                (trigger) => /^CREATE TRIGGER (\S+) /.exec(trigger)?.[1]
            )
        ).toEqual([
            'backup_outbox_heard_link_ins',
            'backup_outbox_heard_link_upd',
            'backup_outbox_heard_link_del',
        ]);
        expect(HEARD_READ_BACK_KEY).toBe(`${BACKUP_READ_BACK_PREFIX}heard`);
        expect(
            heardLinkedAccounts([
                { kind: 'heard-link', key: 'old-a' },
                { kind: 'heard-link', key: 'gone', deleted: true },
                { kind: 'heard', key: `old-a${SEP}movie${SEP}1` },
            ])
        ).toEqual(['old-a']);
    });
});
