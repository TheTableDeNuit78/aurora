import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// The Home showcase reads the newest additions beside the recently viewed
// titles and keeps the ones that have a wide image. Both reads must carry the
// same backdrop: on 27 Nov 2026 a series whose list sent one (H26 4-8) came
// back with it from « Reprendre » and without it from the newest additions,
// and took the showcase from every new title (e2e `dashboard-detail-loading`).
it('gives the newest additions the backdrop the recently viewed read gives, on SQLite', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        const content = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content.operations.ts'))});
        const recent = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/recently-viewed.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        filter.registerContentLanguageFunctions(sqlite);
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([
            { id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-x', xtreamId: 201, name: 'Synthetic Series', type: 'series' },
            { id: 2, playlistId: 'synthetic-x', xtreamId: 202, name: 'Synthetic Films', type: 'movies' },
        ]).run();
        db.insert(schema.content).values([
            { id: 21, categoryId: 1, xtreamId: 21, title: 'Synthetic Wide Series', type: 'series', added: '1700000021', posterUrl: 'http://art.invalid/21-poster.jpg', backdropUrl: 'http://art.invalid/21-wide.jpg' },
            { id: 22, categoryId: 1, xtreamId: 22, title: 'Synthetic Poster Series', type: 'series', added: '1700000022', posterUrl: 'http://art.invalid/22-poster.jpg' },
            { id: 23, categoryId: 2, xtreamId: 23, title: 'Synthetic Wide Film', type: 'movie', added: '1700000023', posterUrl: 'http://art.invalid/23-poster.jpg', backdropUrl: 'http://art.invalid/23-wide.jpg' },
        ]).run();
        await recent.addRecentItem(db, 21, 'synthetic-x');
        const wide = (rows) => Object.fromEntries(rows.map((row) => [row.title, row.backdrop_url ?? null]));
        console.log(JSON.stringify({
            all: wide(await content.getGlobalRecentlyAdded(db, 'all', 10)),
            series: wide(await content.getGlobalRecentlyAdded(db, 'series', 10, 'xtream')),
            viewed: wide(await recent.getRecentlyViewed(db)),
        }));
        sqlite.close();
    `;
    const { all, series, viewed } = JSON.parse(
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
    expect(all).toEqual({
        'Synthetic Wide Film': 'http://art.invalid/23-wide.jpg',
        'Synthetic Poster Series': null,
        'Synthetic Wide Series': 'http://art.invalid/21-wide.jpg',
    });
    expect(series).toEqual({
        'Synthetic Poster Series': null,
        'Synthetic Wide Series': 'http://art.invalid/21-wide.jpg',
    });
    // The same title, the same backdrop, whichever read the showcase takes.
    expect(viewed['Synthetic Wide Series']).toBe(
        series['Synthetic Wide Series']
    );
});
