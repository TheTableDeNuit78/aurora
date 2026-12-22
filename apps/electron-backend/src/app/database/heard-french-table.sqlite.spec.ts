import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// 3R-ECOUTE-TOUT (C290 b, Hugo: « on lit tout films et serie »), on a real
// SQLite database with the worker's functions: the titles read live one row
// each; an older base's app-state row moves there once; the listening gets
// back only its candidates' verdicts and writes only its batch; the titles
// shown change in the catalog at once, with no restart.
it('keeps every title read in its own row, and shows the French ones at once', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        const content = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content.operations.ts'))});
        const listening = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/french-audio-candidates.operations.ts'))});
        const NOW = 1_800_000_000_000;
        const WEEK = 7 * 24 * 60 * 60 * 1000;
        const sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([{ id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream', serverUrl: 'http://synthetic.example:8080', username: 'synthetic-user', password: 'synthetic-pass' }]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-x', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 2, playlistId: 'synthetic-x', xtreamId: 102, name: 'NL | Documentaire', type: 'movies' },
        ]).run();
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: 'Synthetic Film One', type: 'movie', added: '1700000011' },
            { id: 13, categoryId: 2, xtreamId: 13, title: 'NL - Synthetic Ghosts', type: 'movie', added: '1700000013' },
            { id: 14, categoryId: 2, xtreamId: 14, title: 'NL - Synthetic Polder', type: 'movie', added: '1700000014' },
            { id: 15, categoryId: 2, xtreamId: 15, title: 'NL - Synthetic Tulips', type: 'movie', added: '1700000015' },
            { id: 16, categoryId: 2, xtreamId: 16, title: 'NL - Synthetic Windmill', type: 'movie', added: '1700000016' },
        ]).run();
        // The row an older app wrote, the whole account in one JSON text.
        sqlite.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').run('aurora:heard-french:synthetic-x', JSON.stringify({
            'movie:13': { f: true, v: 'french', n: 'NL - Synthetic Ghosts', t: NOW - 1000 },
            'movie:14': { f: false, v: 'other', n: 'NL - Synthetic Polder (old name)', t: NOW - 1000 },
            'movie:16': { f: false, v: 'unknown', n: 'NL - Synthetic Windmill', t: NOW - WEEK - 1 },
        }));
        // The start of an older base: the app's own migrations, as it opens.
        hooks.runMigrations(sqlite);
        // A second start finds the rows: the app-state row (still t = NOW - 1000
        // for movie:13) is not moved again over the table.
        sqlite.prepare('UPDATE heard_french SET t = 1 WHERE xtream_id = 13').run();
        hooks.runMigrations(sqlite);
        const keptOnSecondStart = sqlite.prepare('SELECT t FROM heard_french WHERE xtream_id = 13').get().t;
        sqlite.prepare('UPDATE heard_french SET t = ? WHERE xtream_id = 13').run(NOW - 1000);
        filter.registerContentLanguageFunctions(sqlite);
        filter.setFrenchContentOnlyFilter(true);
        const titles = async () => (await content.getContent(db, 'synthetic-x', 'movie')).map((r) => r.title).sort();
        const shownRow = () => JSON.parse(sqlite.prepare('SELECT value FROM app_state WHERE key = ?').get('aurora:heard-french:synthetic-x').value);
        const migratedRows = sqlite.prepare('SELECT COUNT(*) AS n FROM heard_french').get().n;
        const shownMigrated = Object.keys(shownRow());
        const before = await titles();
        const [account] = await listening.getFrenchAudioCandidates(db);
        const batch = [
            ['movie:15', { f: true, v: 'french', n: 'NL - Synthetic Tulips', t: NOW }],
            ['movie:16', { f: false, v: 'other', n: 'NL - Synthetic Windmill', t: NOW }],
        ];
        const firstWrite = listening.writeFrenchAudioVerdicts(db, 'synthetic-x', batch);
        const after = await titles();
        const shownAfter = Object.keys(shownRow());
        const changesBefore = sqlite.prepare('SELECT total_changes() AS n').get().n;
        const sameWrite = listening.writeFrenchAudioVerdicts(db, 'synthetic-x', batch);
        const sameChanges = sqlite.prepare('SELECT total_changes() AS n').get().n - changesBefore;
        const goneWrite = listening.writeFrenchAudioVerdicts(db, 'gone-account', batch);
        const rows = sqlite.prepare('SELECT COUNT(*) AS n FROM heard_french').get().n;
        console.log(JSON.stringify({
            migratedRows, keptOnSecondStart, shownMigrated, before,
            candidates: account.candidates.map((c) => c.type + ':' + c.xtreamId),
            heard: Object.keys(account.heard),
            firstWrite, after, shownAfter, sameWrite, sameChanges, goneWrite, rows,
        }));
        sqlite.close();
    `;
    const out = JSON.parse(
        execFileSync(
            createRequire(__filename)('electron'),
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

    // The older row moved, once: three rows; the row of the titles shown
    // keeps only the French one.
    expect(out.migratedRows).toBe(3);
    expect(out.keptOnSecondStart).toBe(1);
    expect(out.shownMigrated).toEqual(['movie:13']);
    expect(out.before).toEqual(['NL - Synthetic Ghosts', 'Synthetic Film One']);

    // The category said French: every title of it is a candidate, but those
    // already read are not — the unknown one neither, a week on: read once
    // (3R-ECOUTE-NEUFS-RENOMMES, Hugo: « quand c'est lu, c'est lu ») —, save
    // the renamed one.
    expect(out.candidates).toEqual(['movie:14', 'movie:15']);
    // Only the candidates' verdicts travel to the main process.
    expect(out.heard).toEqual(['movie:14']);

    // The batch: the French title shows at once, no restart.
    expect(out.firstWrite).toBe(true);
    expect(out.after).toEqual([
        'NL - Synthetic Ghosts',
        'NL - Synthetic Tulips',
        'Synthetic Film One',
    ]);
    expect(out.shownAfter).toEqual(['movie:13', 'movie:15']);
    // The same batch again changes nothing, not even the row of the titles
    // shown; an account deleted meanwhile takes nothing.
    expect(out.sameWrite).toBe(false);
    expect(out.sameChanges).toBe(0);
    expect(out.goneWrite).toBe(false);
    expect(out.rows).toBe(4);
});
