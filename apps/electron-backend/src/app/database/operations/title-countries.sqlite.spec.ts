import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// D798 (21 Nov 2026): the home page's cards compare a title with its own
// account's films or series, as the Films and Series grids list them — never
// with another account's, never with its channels, never with a type the
// account does not import.
it('reads, per type, the titles of one account that a closing country tells apart', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { titlesToldApartByCountry } = await import(${JSON.stringify(moduleUrl('libs/shared/interfaces/src/lib/content-title-display.util.ts'))});
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const { titlesToldApartByCountryInPlaylist } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/title-countries.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([
            { id: 'synthetic-a', name: 'Synthetic Source A', type: 'xtream' },
            { id: 'synthetic-b', name: 'Synthetic Source B', type: 'xtream' },
            { id: 'synthetic-films', name: 'Films only', type: 'xtream', payload: JSON.stringify({ xtreamContentTypes: ['movie'] }) },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-a', xtreamId: 1, name: 'Films', type: 'movies' },
            { id: 2, playlistId: 'synthetic-a', xtreamId: 2, name: 'Series', type: 'series' },
            { id: 3, playlistId: 'synthetic-a', xtreamId: 3, name: 'Live', type: 'live' },
            { id: 4, playlistId: 'synthetic-b', xtreamId: 1, name: 'Films B', type: 'movies' },
            { id: 5, playlistId: 'synthetic-films', xtreamId: 1, name: 'Series', type: 'series' },
        ]).run();
        const films = ['FR - Love Island (US) (2019)', 'FR - Love Island (GB) (2019)', 'FR - Wild Cards (CA) (2024)'];
        const series = ['FR - Shameless (US)', 'FR - Shameless', 'FR - Ghosts (GB)'];
        db.insert(schema.content).values([
            ...films.map((title, i) => ({ categoryId: 1, xtreamId: 10 + i, title, type: 'movie' })),
            ...series.map((title, i) => ({ categoryId: 2, xtreamId: 20 + i, title, type: 'series' })),
            { categoryId: 3, xtreamId: 30, title: 'FR - Ghosts (US)', type: 'live' },
            { categoryId: 4, xtreamId: 10, title: 'FR - Wild Cards (US) (2024)', type: 'movie' },
            { categoryId: 5, xtreamId: 40, title: 'FR - Shameless (US)', type: 'series' },
            { categoryId: 5, xtreamId: 41, title: 'FR - Shameless', type: 'series' },
        ]).run();
        // #7: one category a page here; between two, another read runs.
        const between = [];
        const pause = async () => {
            between.push(sqlite.prepare('SELECT count(*) AS n FROM content').get().n);
        };
        const paged = await titlesToldApartByCountryInPlaylist(db, 'synthetic-a', 1, pause);
        console.log(JSON.stringify({
            paged,
            between,
            a: await titlesToldApartByCountryInPlaylist(db, 'synthetic-a'),
            b: await titlesToldApartByCountryInPlaylist(db, 'synthetic-b'),
            filmsOnly: await titlesToldApartByCountryInPlaylist(db, 'synthetic-films'),
            none: await titlesToldApartByCountryInPlaylist(db, 'synthetic-none'),
            expected: {
                movie: [...titlesToldApartByCountry(films)],
                series: [...titlesToldApartByCountry(series)],
            },
        }));
        sqlite.close();
    `;
    const results = JSON.parse(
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

    // « Love Island » and « Shameless » only: « Wild Cards (CA) » is alone of
    // its name in its account, and « Ghosts (US) » is a channel.
    expect(results.expected.movie).toHaveLength(1);
    expect(results.expected.series).toHaveLength(1);
    expect(results.a).toEqual(results.expected);
    // Another account's « Wild Cards (US) » tells nothing apart in this one.
    expect(results.b).toEqual({ movie: [], series: [] });
    // An account that does not import its series compares none of them.
    expect(results.filmsOnly).toEqual({ movie: [], series: [] });
    expect(results.none).toEqual({ movie: [], series: [] });
    // #7 (21 Dec 2026): read at once, the account held the worker's only
    // thread 218 to 231 ms at launch, and the favorites, then the newest
    // titles the showcase waits for, waited behind it. Read in pages, the
    // worker answers another read between two — its three categories, three
    // pages, two pauses — and the keys are the same.
    expect(results.between).toEqual([10, 10]);
    expect(results.paged).toEqual(results.expected);
});
