import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// T19d: the « Catalogue » box of Comptes counts the open account's whole
// catalogue — its own categories only, a hidden one too, 0 for a type it lacks.
// 5-COMPTE-A-DES-TITRES-LES-COMPTE-TOUS-F6: whether it holds any is one title
// asked for, never a count of them all (107 000 films, at the first opening).
it('counts one playlist’s channels, films and series on SQLite, each straight from the index, and asks for one title to know it holds some', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const { countContentByType, hasContent } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const asked = [];
        const db = drizzle(sqlite, { schema, logger: { logQuery: (text, params) => asked.push([text, params]) } });
        db.insert(schema.playlists).values([
            { id: 'synthetic-a', name: 'Synthetic Source A', type: 'xtream' },
            { id: 'synthetic-b', name: 'Synthetic Source B', type: 'xtream' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-a', xtreamId: 1, name: 'Films', type: 'movies' },
            { id: 2, playlistId: 'synthetic-a', xtreamId: 2, name: 'Live', type: 'live', hidden: true },
            { id: 3, playlistId: 'synthetic-a', xtreamId: 3, name: 'Series', type: 'series' },
            { id: 4, playlistId: 'synthetic-b', xtreamId: 1, name: 'Films B', type: 'movies' },
        ]).run();
        db.insert(schema.content).values([
            { categoryId: 1, xtreamId: 10, title: 'Synthetic Film 1', type: 'movie' },
            { categoryId: 1, xtreamId: 11, title: 'Synthetic Film 2', type: 'movie' },
            { categoryId: 2, xtreamId: 20, title: 'Synthetic Channel', type: 'live' },
            { categoryId: 3, xtreamId: 30, title: 'Synthetic Series 1', type: 'series' },
            { categoryId: 3, xtreamId: 31, title: 'Synthetic Series 2', type: 'series' },
            { categoryId: 3, xtreamId: 32, title: 'Synthetic Series 3', type: 'series' },
            { categoryId: 4, xtreamId: 10, title: 'Synthetic Film B', type: 'movie' },
        ]).run();
        asked.length = 0;
        const counts = [
            await countContentByType(db, 'synthetic-a'),
            await countContentByType(db, 'synthetic-b'),
            await countContentByType(db, 'synthetic-none'),
        ];
        const [[text, params]] = asked;
        const plan = sqlite.prepare('EXPLAIN QUERY PLAN ' + text).all(...params).map((row) => row.detail);
        asked.length = 0;
        const holds = [
            await hasContent(db, 'synthetic-a', 'movie'),
            await hasContent(db, 'synthetic-a', 'live'),
            await hasContent(db, 'synthetic-b', 'series'),
        ];
        const titles = asked.filter(([text]) => text.includes('"content"."type"')).map(([text, params]) => ({
            text,
            limit: params.at(-1),
            plan: sqlite.prepare('EXPLAIN QUERY PLAN ' + text).all(...params).map((row) => row.detail),
        }));
        console.log(JSON.stringify({ counts, plan, holds, titles }));
        sqlite.close();
    `;
    const { counts, plan, holds, titles } = JSON.parse(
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
    expect(counts).toEqual([
        { live: 1, movie: 2, series: 3 },
        { live: 0, movie: 1, series: 0 },
        { live: 0, movie: 0, series: 0 },
    ]);
    // Grouping the whole catalogue (155 000 rows) in a temporary table held
    // the database four times as long, at each opening of Comptes. Two indexes
    // hold these columns (the table's UNIQUE and a migration's): either will do.
    expect(
        plan.filter((step: string) => /^(SEARCH|SCAN) (c|content) /.test(step))
    ).toEqual(
        Array(3).fill(
            expect.stringMatching(
                /^SEARCH c USING COVERING INDEX \S+ \(category_id=\? AND type=\?\)$/
            )
        )
    );
    expect(plan.join()).not.toContain('TEMP B-TREE');

    expect(holds).toEqual([true, true, false]);
    // One request each, stopped at its first title, found by its category.
    expect(titles).toEqual(
        Array(3).fill({
            text: expect.stringMatching(/^(?![\s\S]*count\()[\s\S]* limit \?$/),
            limit: 1,
            plan: expect.arrayContaining([
                expect.stringMatching(
                    /^SEARCH content USING .*\(category_id=\? AND type=\?\)$/
                ),
            ]),
        })
    );
});
