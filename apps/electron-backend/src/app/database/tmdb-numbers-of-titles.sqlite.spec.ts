import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// 3R-AUSSI-EN-FRANCAIS-DOUBLONS-TITRE-TMDB-F4: 44,647 names on Hugo's base,
// read by pages so that a screen opened meanwhile is answered between two.
it("reads TMDB's number of each card's name by pages, the worker free between two", () => {
    const moduleUrl = (path: string) =>
        JSON.stringify(pathToFileURL(resolve(process.cwd(), path)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${moduleUrl('libs/shared/database/src/lib/connection.ts')});
        const numbers = await import(${moduleUrl('apps/electron-backend/src/app/database/operations/tmdb-numbers-of-titles.operations.ts')});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        hooks.runMigrations(sqlite);
        const db = drizzle(sqlite, { schema });
        const row = (mediaType, lookupKey, tmdbId) => ({ mediaType, lookupKey, language: 'fr-FR', tmdbId, fetchedAt: 'x' });
        db.insert(schema.tmdbMetadata).values([
            ...[1, 2, 3, 4, 5].map((n) => row('movie', 'cardTitle:Film ' + n, n)),
            row('movie', 'cardTitle:Missed', null),
            row('movie', 'cardTitle:Œuvre', 6),
            row('tv', 'cardTitle:Film 1', 101),
            row('movie', 'cardOriginal:Original Only', 7),
            row('movie', 'search:Film 9', 9),
        ]).run();
        const titles = ['Film 1', 'Film 2', 'Film 3', 'Film 4', 'Film 5', 'Missed', 'Œuvre', 'Original Only', 'Film 9'];
        const read = async (page) => {
            let turns = 0;
            let over = false;
            const turn = () => { if (!over) { turns++; setImmediate(turn); } };
            setImmediate(turn);
            const idOf = await numbers.tmdbNumbersOfTitles(sqlite, page);
            over = true;
            return { movies: titles.map((t) => idOf('movie', t) ?? 0), series: idOf('series', 'Film 1') ?? 0, turns };
        };
        const out = { nothingHeard: await read(2) };
        db.insert(schema.playlists).values([{ id: 'p1', name: 'Synthetic', type: 'xtream' }]).run();
        sqlite.prepare("INSERT INTO heard_french (playlist_id, type, xtream_id, f, v, n, t) VALUES ('p1', 'movie', 1, 1, 'french', 'NL - Film', 0)").run();
        out.byTwo = await read(2);
        out.whole = await read(undefined);
        console.log(JSON.stringify(out));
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
    const all = [1, 2, 3, 4, 5, 0, 6, 0, 0];
    expect(out.nothingHeard).toMatchObject({
        movies: all.map(() => 0),
        series: 0,
    });
    expect(out.byTwo).toMatchObject({ movies: all, series: 101 });
    expect(out.whole).toMatchObject({ movies: all, series: 101 });
    // Seven films by two: four pages, each followed by a turn of the worker.
    expect(out.byTwo.turns).toBeGreaterThanOrEqual(5);
    expect(out.whole.turns).toBeLessThan(out.byTwo.turns);
});
