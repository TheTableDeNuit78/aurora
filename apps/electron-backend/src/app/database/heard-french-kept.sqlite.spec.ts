import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// C335 c (Hugo, 3 Dec 2026 at 23:51: « Le but c'est que même si je supprime
// et que c'est le même fournisseur, il reprend les titres déjà lus »), on a
// real SQLite database with the worker's functions: an account deleted, then
// added again under a new id with the same provider, shows the titles heard
// in French at once — after the worker's step, with no restart — and the
// listening reads none of them again.
it('an account deleted then added again shows its titles heard in French at once, and reads none again', () => {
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
        console.warn = () => undefined;
        const NOW = 1_800_000_000_000;
        const sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        hooks.runMigrations(sqlite);
        const db = drizzle(sqlite, { schema });
        const catalog = (id, base) => {
            db.insert(schema.categories).values([
                { id: base + 1, playlistId: id, xtreamId: 102, name: 'NL | Documentaire', type: 'movies' },
            ]).run();
            db.insert(schema.content).values([
                { id: base + 13, categoryId: base + 1, xtreamId: 13, title: 'NL - Synthetic Ghosts', type: 'movie', added: '1700000013' },
                { id: base + 14, categoryId: base + 1, xtreamId: 14, title: 'NL - Synthetic Polder', type: 'movie', added: '1700000014' },
            ]).run();
        };
        db.insert(schema.playlists).values([{ id: 'old', name: 'Synthetic Source', type: 'xtream', serverUrl: 'http://Synthetic.example:8080/', username: 'synthetic-user', password: 'synthetic-pass' }]).run();
        catalog('old', 0);
        filter.registerContentLanguageFunctions(sqlite);
        filter.setFrenchContentOnlyFilter(true);
        const titles = async (id) => (await content.getContent(db, id, 'movie')).map((r) => r.title).sort();
        listening.writeFrenchAudioVerdicts(db, 'old', [
            ['movie:13', { f: true, v: 'french', n: 'NL - Synthetic Ghosts', t: NOW }],
            ['movie:14', { f: false, v: 'other', n: 'NL - Synthetic Polder', t: NOW }],
        ]);
        const shownOld = await titles('old');
        // Deleted, as « Supprimer » does: the cascade takes its catalog.
        sqlite.prepare("DELETE FROM playlists WHERE id = 'old'").run();
        // Added again with a new id, the provider written another way.
        db.insert(schema.playlists).values([{ id: 'new', name: 'Synthetic Again', type: 'xtream', serverUrl: 'http://synthetic.example:8080', username: 'synthetic-user', password: 'synthetic-pass' }]).run();
        catalog('new', 100);
        const beforeStep = await titles('new');
        const told = await listening.withHeardFrenchTakenBack(db, Promise.resolve('created'));
        const afterStep = await titles('new');
        const again = listening.noteHeardFrenchTakenBack(db);
        const [account] = (await listening.getFrenchAudioCandidates(db, NOW)).filter((a) => a.playlistId === 'new');
        // The step never fails the write: a base it cannot read, then a write that fails.
        const noBase = await listening.withHeardFrenchTakenBack({}, 'kept');
        let failed = null;
        try { await listening.withHeardFrenchTakenBack(db, Promise.reject(new Error('write refused'))); } catch (error) { failed = String(error.message); }
        console.log(JSON.stringify({ shownOld, beforeStep, told, afterStep, again, candidates: account.candidates.map((c) => c.type + ':' + c.xtreamId), noBase, failed }));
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

    // Before the delete, the title heard in French is shown.
    expect(out.shownOld).toEqual(['NL - Synthetic Ghosts']);
    // The new account took the titles back, but its row of the titles shown
    // waits for the worker's step: then the French one shows at once.
    expect(out.beforeStep).toEqual([]);
    expect(out.told).toBe('created');
    expect(out.afterStep).toEqual(['NL - Synthetic Ghosts']);
    expect(out.again).toBe(0);
    // Both titles were read under the old account: none is read again.
    expect(out.candidates).toEqual([]);
    // The step never fails the account write, nor hides its failure.
    expect(out.noBase).toBe('kept');
    expect(out.failed).toBe('write refused');
});
