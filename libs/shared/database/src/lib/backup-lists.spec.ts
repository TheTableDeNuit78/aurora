import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * 3R-FIREBASE-TOUT-PETIT: the ⚠ titles and the titles taken off the Home page,
 * kept in the base for the backup, one row per list. Run on SQLite with the
 * app's own tables, as the app runs it (better-sqlite3 is built for
 * Electron), like `backup-settings.spec.ts`.
 */
function runOnSqlite<T>(body: string): T {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('connection.ts')});
        const lists = await import(${url('backup-lists.ts')});
        const syncKeys = await import(${url('../../../interfaces/src/lib/aurora-sync-keys.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const open = () => {
            const sqlite = new Database(':memory:');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
                try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            return sqlite;
        };
        const rows = (sqlite) => Object.fromEntries(
            sqlite.prepare("SELECT key, value FROM app_state WHERE key LIKE 'aurora:settings:%' ORDER BY key").all().map((r) => [r.key, r.value])
        );
        const stamps = (sqlite) => Object.fromEntries(
            sqlite.prepare("SELECT key, updated_at FROM app_state WHERE key LIKE 'aurora:settings:lists.%' ORDER BY key").all().map((r) => [r.key, r.updated_at])
        );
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

type Rows = Record<string, string>;

interface Out {
    samePrefix: boolean;
    keys: string[];
    emptyRead: unknown;
    firstChanged: number;
    firstRows: Rows;
    sameChanged: number;
    sameStamps: Rows;
    homeOnlyChanged: number;
    homeOnlyRows: Rows;
    homeOnlyStamps: Rows;
    nothing: number[];
    nothingRows: Rows;
    read: unknown;
    brokenRead: unknown;
    filteredRead: unknown;
    themeKept: string | null;
}

const OLD = '2000-01-01 00:00:00';

const BODY = `
    const sqlite = open();
    sqlite.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').run('aurora:settings:app.theme', JSON.stringify('dark'));
    out.samePrefix = lists.BACKUP_MUTED_KEY_PREFIX === syncKeys.AURORA_MUTED_PREFIX;
    out.keys = [lists.BACKUP_MUTED_LIST_KEY, lists.BACKUP_HOME_HIDDEN_LIST_KEY];
    out.emptyRead = lists.readBackupLists(sqlite);
    out.firstChanged = lists.keepBackupLists(sqlite, {
        muted: {
            'aurora-muted-titles-7-vod': '[3,1]',
            'aurora-muted-titles-2-live': '[9]',
            'other-key': '[1]',
            'aurora-muted-titles-2-series': 5,
        },
        homeHidden: '["a","b"]',
        extra: 'x',
    });
    out.firstRows = rows(sqlite);
    sqlite.prepare("UPDATE app_state SET updated_at = '${OLD}' WHERE key LIKE 'aurora:settings:lists.%'").run();
    out.sameChanged = lists.keepBackupLists(sqlite, {
        homeHidden: '["a","b"]',
        muted: { 'aurora-muted-titles-2-live': '[9]', 'aurora-muted-titles-7-vod': '[3,1]' },
    });
    out.sameStamps = stamps(sqlite);
    out.homeOnlyChanged = lists.keepBackupLists(sqlite, { homeHidden: '["c"]' });
    out.homeOnlyRows = rows(sqlite);
    out.homeOnlyStamps = stamps(sqlite);
    out.nothing = [
        null,
        'x',
        {},
        { muted: {} },
        { muted: { 'other-key': '[1]' } },
        { muted: ['aurora-muted-titles-1-vod'] },
        { homeHidden: 3 },
    ].map((given) => lists.keepBackupLists(sqlite, given));
    out.nothingRows = rows(sqlite);
    out.read = lists.readBackupLists(sqlite);
    sqlite.prepare("UPDATE app_state SET value = '{nope' WHERE key = 'aurora:settings:lists.muted'").run();
    sqlite.prepare("UPDATE app_state SET value = '12' WHERE key = 'aurora:settings:lists.homeHidden'").run();
    out.brokenRead = lists.readBackupLists(sqlite);
    sqlite.prepare("UPDATE app_state SET value = ? WHERE key = 'aurora:settings:lists.muted'").run(
        JSON.stringify({ 'aurora-muted-titles-1-vod': '[4]', 'aurora-muted-titles-1-live': 7, foreign: '[1]' })
    );
    out.filteredRead = lists.readBackupLists(sqlite);
    out.themeKept = sqlite.prepare("SELECT value FROM app_state WHERE key = 'aurora:settings:app.theme'").get()?.value ?? null;
`;

const MUTED_KEPT = JSON.stringify({
    'aurora-muted-titles-2-live': '[9]',
    'aurora-muted-titles-7-vod': '[3,1]',
});

describe('backup-lists (3R-FIREBASE-TOUT-PETIT)', () => {
    let out: Out;
    beforeAll(() => {
        out = runOnSqlite<Out>(BODY);
    }, 60_000);

    it('names the checker’s keys as the checker does, under the backup’s prefix', () => {
        expect(out.samePrefix).toBe(true);
        expect(out.keys).toEqual([
            'aurora:settings:lists.muted',
            'aurora:settings:lists.homeHidden',
        ]);
    });

    it('reads nothing back from a base with no lists', () => {
        expect(out.emptyRead).toEqual({});
    });

    it('keeps one row per list: the checker’s keys in order, the Home page’s text', () => {
        expect(out.firstChanged).toBe(2);
        expect(out.firstRows).toEqual({
            'aurora:settings:app.theme': '"dark"',
            'aurora:settings:lists.homeHidden': JSON.stringify('["a","b"]'),
            'aurora:settings:lists.muted': MUTED_KEPT,
        });
    });

    it('touches no row when the lists did not change, whatever their order', () => {
        expect(out.sameChanged).toBe(0);
        expect(out.sameStamps).toEqual({
            'aurora:settings:lists.homeHidden': OLD,
            'aurora:settings:lists.muted': OLD,
        });
    });

    it('rewrites only the list that changed, and never removes an absent one', () => {
        expect(out.homeOnlyChanged).toBe(1);
        expect(out.homeOnlyRows['aurora:settings:lists.muted']).toBe(
            MUTED_KEPT
        );
        expect(out.homeOnlyRows['aurora:settings:lists.homeHidden']).toBe(
            JSON.stringify('["c"]')
        );
        expect(out.homeOnlyStamps['aurora:settings:lists.muted']).toBe(OLD);
        expect(out.homeOnlyStamps['aurora:settings:lists.homeHidden']).not.toBe(
            OLD
        );
    });

    it('writes nothing for what is not a list, and leaves the other rows alone', () => {
        expect(out.nothing).toEqual([0, 0, 0, 0, 0, 0, 0]);
        expect(out.nothingRows).toEqual(out.homeOnlyRows);
        expect(out.themeKept).toBe('"dark"');
    });

    it('reads both lists back, as the window gave them', () => {
        expect(out.read).toEqual({
            muted: {
                'aurora-muted-titles-2-live': '[9]',
                'aurora-muted-titles-7-vod': '[3,1]',
            },
            homeHidden: '["c"]',
        });
    });

    it('leaves out a row it cannot read, and what is not the checker’s', () => {
        expect(out.brokenRead).toEqual({});
        expect(out.filteredRead).toEqual({
            muted: { 'aurora-muted-titles-1-vod': '[4]' },
        });
    });
});
