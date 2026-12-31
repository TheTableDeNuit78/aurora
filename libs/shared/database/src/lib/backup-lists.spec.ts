import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * 3R-FIREBASE-TOUT-PETIT: the titles taken off the Home page, kept in the base
 * for the backup, in one row. Run on SQLite with the app's own tables, as the
 * app runs it (better-sqlite3 is built for Electron), like
 * `backup-settings.spec.ts`.
 */
function runOnSqlite<T>(body: string): T {
    const url = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('connection.ts')});
        const lists = await import(${url('backup-lists.ts')});
        const outbox = await import(${url('backup-outbox.ts')});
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
    keys: string[];
    emptyRead: unknown;
    firstChanged: number;
    firstRows: Rows;
    sameChanged: number;
    sameStamps: Rows;
    movedChanged: number;
    movedRows: Rows;
    movedStamps: Rows;
    nothing: number[];
    nothingRows: Rows;
    read: unknown;
    brokenRead: unknown;
    notTextRead: unknown;
    threeChanged: number[];
    threeRows: Rows;
    threeRead: unknown;
    threeBrokenRead: unknown;
    oldRead: unknown;
    forgotten: boolean[];
    oldRows: Rows;
    oldMarks: unknown;
    ownChanged: number[];
    ownFirst: string[];
    ownBoth: string[];
    ownAfter: string[];
    ownMended: string[];
}

const OLD = '2000-01-01 00:00:00';
/** A TMDB sheet picked by hand. */
const SHEETS = JSON.stringify([
    ['iptvnator:tmdb-match:v1:up', '{"mode":"provider"}'],
]);

const BODY = `
    const put = (db, key, value) =>
        db.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').run(key, value);
    const sqlite = open();
    put(sqlite, 'aurora:settings:app.theme', JSON.stringify('dark'));
    out.keys = [lists.BACKUP_HOME_HIDDEN_LIST_KEY, lists.RETIRED_MUTED_LIST_KEY];
    out.emptyRead = lists.readBackupLists(sqlite);
    out.firstChanged = lists.keepBackupLists(sqlite, {
        homeHidden: '["a","b"]',
        muted: { 'aurora-muted-titles-7-vod': '[3,1]' },
        extra: 'x',
    });
    out.firstRows = rows(sqlite);
    sqlite.prepare("UPDATE app_state SET updated_at = '${OLD}' WHERE key LIKE 'aurora:settings:lists.%'").run();
    out.sameChanged = lists.keepBackupLists(sqlite, { homeHidden: '["a","b"]' });
    out.sameStamps = stamps(sqlite);
    out.movedChanged = lists.keepBackupLists(sqlite, { homeHidden: '["c"]' });
    out.movedRows = rows(sqlite);
    out.movedStamps = stamps(sqlite);
    out.nothing = [
        null,
        'x',
        {},
        { muted: { 'aurora-muted-titles-1-vod': '[1]' } },
        { homeHidden: 3 },
    ].map((given) => lists.keepBackupLists(sqlite, given));
    out.nothingRows = rows(sqlite);
    out.read = lists.readBackupLists(sqlite);
    const setHome = (value) =>
        sqlite.prepare("UPDATE app_state SET value = ? WHERE key = 'aurora:settings:lists.homeHidden'").run(value);
    setHome('{nope');
    out.brokenRead = lists.readBackupLists(sqlite);
    setHome('12');
    out.notTextRead = lists.readBackupLists(sqlite);

    // The window's lists: a row each, only the one that moved rewritten.
    const three = open();
    const given = { homeHidden: '["a"]', hiddenTitles: '[{"type":"vod","name":"x"}]', waitedSearches: '[{"term":"dune","playlistId":"a","since":5}]', sheetChoices: ${JSON.stringify(SHEETS)}, liveVersions: '[["c","n"]]' };
    out.threeChanged = [
        lists.keepBackupLists(three, given),
        lists.keepBackupLists(three, given),
        lists.keepBackupLists(three, { ...given, waitedSearches: '[{"gone":"dune","playlistId":"a","at":9}]' }),
        // A window behind: what it missed stays.
        lists.keepBackupLists(three, { ...given, hiddenTitles: '[]' }),
        lists.keepBackupLists(three, { hiddenTitles: 3 }),
    ];
    out.threeRows = rows(three);
    out.threeRead = lists.readBackupLists(three);
    three.prepare("UPDATE app_state SET value = '{nope' WHERE key = 'aurora:settings:lists.hiddenTitles'").run();
    out.threeBrokenRead = lists.readBackupLists(three);

    // A base an Aurora of before kept its ⚠ titles in, its outbox in place.
    const old = open();
    outbox.ensureBackupOutbox(old);
    put(old, 'aurora:settings:app.theme', JSON.stringify('dark'));
    put(old, 'aurora:settings:lists.homeHidden', JSON.stringify('["a"]'));
    put(old, 'aurora:settings:lists.muted', JSON.stringify({ 'aurora-muted-titles-1-vod': '[4]' }));
    old.prepare('DELETE FROM backup_outbox').run();
    out.oldRead = lists.readBackupLists(old);
    out.forgotten = [lists.forgetRetiredBackupLists(old), lists.forgetRetiredBackupLists(old)];
    out.oldRows = rows(old);
    out.oldMarks = old.prepare('SELECT kind, item_key AS item, op FROM backup_outbox').all();

    // Idea 122: his own lists merge into the kept ones, never over them.
    const own = open();
    const title = (id, at) => ({ account: 'acc-1', type: 'movie', id, name: 'Film ' + id, at });
    const text = (...titles) => JSON.stringify([{ id: 'later', name: '', made: 0, named: 0, titles }]);
    const ids = () => JSON.parse(lists.readBackupLists(own).titleLists)[0].titles.map((t) => t.id);
    out.ownChanged = [lists.keepBackupLists(own, { titleLists: text(title('1', 10)) })];
    out.ownFirst = ids();
    out.ownChanged.push(lists.keepBackupLists(own, { titleLists: text(title('2', 20)) }));
    out.ownBoth = ids();
    out.ownChanged.push(lists.keepBackupLists(own, { titleLists: text(title('1', 10)) }));
    out.ownChanged.push(lists.keepBackupLists(own, { titleLists: '{nope' }));
    out.ownAfter = ids();
    own.prepare("UPDATE app_state SET value = '{nope' WHERE key = 'aurora:settings:lists.titleLists'").run();
    out.ownChanged.push(lists.keepBackupLists(own, { titleLists: text(title('3', 30)) }));
    out.ownMended = ids();
`;

describe('backup-lists (3R-FIREBASE-TOUT-PETIT)', () => {
    let out: Out;
    beforeAll(() => {
        out = runOnSqlite<Out>(BODY);
    }, 60_000);

    it('names its rows under the backup’s prefix, the retired one as the Aurora of before did', () => {
        expect(out.keys).toEqual([
            'aurora:settings:lists.homeHidden',
            'aurora:settings:lists.muted',
        ]);
    });

    it('reads nothing back from a base with no list', () => {
        expect(out.emptyRead).toEqual({});
    });

    it('keeps the Home page’s text in one row, and nothing else it is given', () => {
        expect(out.firstChanged).toBe(1);
        expect(out.firstRows).toEqual({
            'aurora:settings:app.theme': '"dark"',
            'aurora:settings:lists.homeHidden': JSON.stringify('["a","b"]'),
        });
    });

    it('touches no row when the list did not change', () => {
        expect(out.sameChanged).toBe(0);
        expect(out.sameStamps).toEqual({
            'aurora:settings:lists.homeHidden': OLD,
        });
    });

    it('rewrites the list once it changed', () => {
        expect(out.movedChanged).toBe(1);
        expect(out.movedRows['aurora:settings:lists.homeHidden']).toBe(
            JSON.stringify('["c"]')
        );
        expect(out.movedStamps['aurora:settings:lists.homeHidden']).not.toBe(
            OLD
        );
    });

    it('writes nothing for what is not a list, and leaves the other rows alone', () => {
        expect(out.nothing).toEqual([0, 0, 0, 0, 0]);
        expect(out.nothingRows).toEqual(out.movedRows);
    });

    it('reads the list back as the window gave it, and leaves out a row it cannot read', () => {
        expect(out.read).toEqual({ homeHidden: '["c"]' });
        expect(out.brokenRead).toEqual({});
        expect(out.notTextRead).toEqual({});
    });

    it('keeps the hidden titles, the waited searches, the chosen sheets and versions in a row each, and reads each back alone', () => {
        const kept = {
            homeHidden: '["a"]',
            hiddenTitles: '[{"type":"vod","name":"x"}]',
            waitedSearches: '[{"gone":"dune","playlistId":"a","at":9}]',
            sheetChoices: SHEETS,
            liveVersions: '[["c","n"]]',
        };
        expect(out.threeChanged).toEqual([5, 0, 1, 0, 0]);
        expect(out.threeRows).toEqual({
            'aurora:settings:lists.homeHidden': JSON.stringify(kept.homeHidden),
            'aurora:settings:lists.hiddenTitles': JSON.stringify(
                kept.hiddenTitles
            ),
            'aurora:settings:lists.waitedSearches': JSON.stringify(
                kept.waitedSearches
            ),
            'aurora:settings:lists.sheetChoices': JSON.stringify(
                kept.sheetChoices
            ),
            'aurora:settings:lists.liveVersions': JSON.stringify(
                kept.liveVersions
            ),
        });
        expect(out.threeRead).toEqual(kept);
        expect(out.threeBrokenRead).toEqual({
            homeHidden: kept.homeHidden,
            waitedSearches: kept.waitedSearches,
            sheetChoices: kept.sheetChoices,
            liveVersions: kept.liveVersions,
        });
    });

    it('never reads the ⚠ titles of before; forgets their row once, marked for Firebase to forget it too', () => {
        expect(out.oldRead).toEqual({ homeHidden: '["a"]' });
        expect(out.forgotten).toEqual([true, false]);
        expect(out.oldRows).toEqual({
            'aurora:settings:app.theme': '"dark"',
            'aurora:settings:lists.homeHidden': JSON.stringify('["a"]'),
        });
        expect(out.oldMarks).toEqual([
            { kind: 'setting', item: 'lists.muted', op: 'delete' },
        ]);
    });

    it('merges his own lists of titles into those it keeps: a window behind loses none (idea 122)', () => {
        expect(out.ownFirst).toEqual(['1']);
        expect(out.ownBoth).toEqual(['2', '1']);
        // Nothing new, or no list: no row rewritten.
        expect(out.ownAfter).toEqual(['2', '1']);
        // A row it cannot read is written again.
        expect(out.ownMended).toEqual(['3']);
        expect(out.ownChanged).toEqual([1, 1, 0, 0, 1]);
    });
});
