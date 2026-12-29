import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

it('keeps a typed duplicate inside the requested category and source on SQLite', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const { getContentByXtreamId: lookup, getContentByXtreamIds: lookupAll } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content-identity-lookup.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([
            { id: 'synthetic-a', name: 'Synthetic Source A', type: 'xtream' },
            { id: 'synthetic-b', name: 'Synthetic Source B', type: 'xtream' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 7, playlistId: 'synthetic-a', xtreamId: 201, name: 'Synthetic A', type: 'movies' },
            { id: 8, playlistId: 'synthetic-a', xtreamId: 202, name: 'Synthetic B', type: 'movies' },
            { id: 9, playlistId: 'synthetic-b', xtreamId: 201, name: 'Synthetic C', type: 'movies' },
        ]).run();
        db.insert(schema.content).values([
            { id: 71, categoryId: 7, xtreamId: 42, title: 'Synthetic Film', type: 'movie' },
            { id: 81, categoryId: 8, xtreamId: 42, title: 'Synthetic Film', type: 'movie' },
            { id: 91, categoryId: 9, xtreamId: 42, title: 'Synthetic Film', type: 'movie' },
            { id: 82, categoryId: 8, xtreamId: 43, title: 'Synthetic Series', type: 'series' },
        ]).run();
        const results = [];
        for (const [id, owner, type, category] of [
            [42, 'synthetic-a', 'movie', 8],
            [42, 'synthetic-a', 'movie', 9],
            [43, 'synthetic-a', 'movie', 8],
            [42, 'synthetic-a', 'movie', 201],
            [42, 'synthetic-a', 'movie', undefined],
            [42, 'synthetic-a', 'movie', -1],
        ]) results.push((await lookup(db, id, owner, type, undefined, category))?.id ?? null);
        // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): the
        // locked flag an old database still holds hides nothing.
        sqlite.exec('UPDATE categories SET locked = 1');
        results.push((await lookup(db, 42, 'synthetic-a', 'movie'))?.id ?? null);
        results.push((await lookup(db, 42, 'synthetic-a', 'movie', undefined, 8))?.id ?? null);
        // Several titles in one request: the same rows, in the order asked,
        // the query prepared once (5-NOUVEAUTES-LUES-UNE-PAR-UNE-F5).
        const ids = [43, 42, 99, 42];
        const single = [];
        for (const id of ids) single.push(await lookup(db, id, 'synthetic-a', 'movie'));
        let prepared = 0;
        const prepare = sqlite.prepare.bind(sqlite);
        sqlite.prepare = (source) => { prepared += 1; return prepare(source); };
        const together = await lookupAll(db, ids, 'synthetic-a', 'movie');
        console.log(JSON.stringify({ results, single, together, prepared }));
        sqlite.close();
    `;
    const { results, single, together, prepared } = JSON.parse(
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
    expect(results).toEqual([81, null, null, null, 71, null, 71, 81]);
    expect(
        together.map((row: { id: number } | null) => row?.id ?? null)
    ).toEqual([null, 71, null, 71]);
    expect(together).toEqual(single);
    expect(prepared).toBe(1);
});
