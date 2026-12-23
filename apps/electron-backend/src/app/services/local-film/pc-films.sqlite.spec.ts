import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { AURORA_PC_FILMS_LIMIT } from '@iptvnator/shared/interfaces';

let dir: string;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pc-films-'));
});

afterEach(() => rmSync(dir, { force: true, recursive: true }));

// Idea 137: what the phone is told it can watch from this PC, on SQLite.
it('lists what the phone can watch from this PC, the newest first, and opens nothing else', () => {
    for (const name of ['one.mkv', 'two.mp4', 'episode.mkv', 'old.wmv'])
        writeFileSync(join(dir, name), 'film');
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { join } = await import('node:path');
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/schema.ts'))});
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const { listPcFilms, pcFilmPath } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/services/local-film/pc-films.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([
            { id: 'pc-1', name: 'Synthetic Source', type: 'xtream' },
            { id: 'pc-2', name: 'Synthetic, not on the server', type: 'xtream' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'pc-1', xtreamId: 101, name: 'FR | Films', type: 'movies' },
            { id: 2, playlistId: 'pc-1', xtreamId: 103, name: 'FR | Séries', type: 'series' },
            { id: 3, playlistId: 'pc-2', xtreamId: 201, name: 'FR | Films', type: 'movies' },
        ]).run();
        const poster = (name) => 'http://synthetic.invalid/' + name + '.jpg';
        const movie = (id, categoryId = 1) => ({ id, categoryId, xtreamId: id, title: 'Catalog Film ' + id, type: 'movie', posterUrl: poster(id) });
        db.insert(schema.content).values([
            ...[11, 12, 13, 14, 15, 16].map((id) => movie(id)),
            { ...movie(31, 3), xtreamId: 11, title: 'Catalog Film of the other account' },
            { id: 21, categoryId: 2, xtreamId: 77, title: 'Synthetic Series', type: 'series', posterUrl: poster('series') },
            // The number of a film, of another title.
            { id: 22, categoryId: 2, xtreamId: 11, title: 'Synthetic Series Eleven', type: 'series', posterUrl: poster('eleven') },
        ]).run();
        const at = (name) => join(process.env.PC_FILMS_DIR, name);
        const row = (id, over) => ({
            id, playlistId: 'pc-1', xtreamId: id, contentType: 'vod', title: 'Download ' + id,
            url: 'http://synthetic.invalid/movie/u/p/' + id, status: 'completed', filePath: at('one.mkv'),
            updatedAt: '2026-12-23 07:00:' + id, ...over,
        });
        db.insert(schema.downloads).values([
            row(11, {}),
            row(12, { posterUrl: poster('own'), filePath: at('two.mp4') }),
            row(13, { status: 'downloading' }),
            row(14, { filePath: at('gone.mkv') }),
            row(15, { filePath: at('old.wmv') }),
            row(16, { contentType: 'catchup', programmeStart: 5 }),
            row(17, {}), // no longer in the catalog
            row(31, { playlistId: 'pc-2', xtreamId: 11 }),
            row(41, { contentType: 'episode', xtreamId: 900, seriesXtreamId: 77, seasonNumber: 2, episodeNumber: 5, filePath: at('episode.mkv'), posterUrl: poster('still') }),
        ]).run();
        const accounts = [{ pcId: 'pc-1', remoteId: 'remote-1' }];
        const opened = {};
        for (const { id } of db.select().from(schema.downloads).all())
            opened[id] = await pcFilmPath(db, id);
        const films = await listPcFilms(db, accounts);
        // Newer, and as many as the list may hold: all of the other account.
        db.insert(schema.downloads).values(
            Array.from({ length: ${AURORA_PC_FILMS_LIMIT} }, (_, index) =>
                row(1000 + index, { playlistId: 'pc-2', updatedAt: '2026-12-24 07:00:00' }))
        ).run();
        console.log(JSON.stringify({
            films,
            crowded: await listPcFilms(db, accounts),
            none: await listPcFilms(db, []),
            opened,
            unknown: await pcFilmPath(db, 999),
        }));
        sqlite.close();
    `;
    const { films, crowded, none, opened, unknown } = JSON.parse(
        execFileSync(
            createRequire(__filename)('electron'),
            ['--import', 'tsx', '--eval', script],
            {
                cwd: process.cwd(),
                encoding: 'utf8',
                env: {
                    ...process.env,
                    ELECTRON_RUN_AS_NODE: '1',
                    PC_FILMS_DIR: dir,
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        )
    );

    // Never one still coming, gone from the disk, of a format the player does
    // not read, a replay, gone from the catalog, or of an account the phone
    // does not have. Its account and its category are the phone's.
    expect(films).toEqual([
        {
            id: 41,
            playlistId: 'remote-1',
            contentType: 'episode',
            xtreamId: 900,
            categoryId: 103,
            title: 'Download 41',
            posterUrl: 'http://synthetic.invalid/series.jpg',
            series: { xtreamId: 77, title: 'Synthetic Series' },
            seasonNumber: 2,
            episodeNumber: 5,
        },
        {
            id: 12,
            playlistId: 'remote-1',
            contentType: 'vod',
            xtreamId: 12,
            categoryId: 101,
            title: 'Download 12',
            posterUrl: 'http://synthetic.invalid/own.jpg',
        },
        {
            id: 11,
            playlistId: 'remote-1',
            contentType: 'vod',
            xtreamId: 11,
            categoryId: 101,
            title: 'Download 11',
            posterUrl: 'http://synthetic.invalid/11.jpg',
        },
    ]);
    expect(crowded).toEqual(films);
    // Where a film is on the disk never leaves the PC.
    expect(JSON.stringify(films)).not.toContain('.mkv');
    expect(none).toEqual([]);

    // Looked at again when it is opened.
    expect(opened).toEqual({
        11: join(dir, 'one.mkv'),
        12: join(dir, 'two.mp4'),
        13: null,
        14: null,
        15: null,
        16: null,
        17: join(dir, 'one.mkv'),
        31: join(dir, 'one.mkv'),
        41: join(dir, 'episode.mkv'),
    });
    expect(unknown).toBeNull();
});
