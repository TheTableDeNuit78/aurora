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

// Ideas 137 and 143: what the phone is told of this PC's downloads, on SQLite.
it('lists what the phone can watch from this PC and what comes down there, the newest first, opens nothing else, and downloads only from its account', () => {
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
        const { doPcDownload, listPcDownloads } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/services/local-film/pc-downloads.ts'))});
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
        db.insert(schema.downloads).values([
            row(51, { status: 'queued' }),
            row(52, { status: 'paused', contentType: 'episode', seriesXtreamId: 77, bytesDownloaded: 439, totalBytes: 1000 }),
            row(53, { status: 'failed', bytesDownloaded: 5, totalBytes: 4 }),
            row(54, { status: 'downloading', playlistId: 'pc-2' }),
            row(55, { status: 'paused', contentType: 'catchup', programmeStart: 5 }),
            row(56, { status: 'canceled' }),
        ]).run();
        console.error = () => undefined;
        const calls = [];
        const did = (name, answer) => async (...args) => { calls.push([name, ...args]); return answer; };
        const actions = {
            start: did('start', { success: true, id: 99 }),
            pause: did('pause', true),
            resume: did('resume', { success: true }),
            retry: did('retry', { success: true }),
            folder: async () => 'D:/Films',
        };
        const account = { _id: 'pc-1', serverUrl: 'http://synthetic.invalid:8080', backupServerUrls: ['http://spare.invalid'], username: 'some one', password: 'a/b' };
        const start = (url, over) => ({ action: 'start', order: { playlistId: 'remote-1', xtreamId: 60, contentType: 'vod', title: 'Synthetic', url, ...over } });
        const server = 'http://synthetic.invalid:8080';
        const own = server + '/movie/some%20one/a%2Fb/60.mkv';
        const asked = {};
        for (const [name, ask, over] of [
            ['its film', start(own)],
            ['its episode, on its other server', start('http://spare.invalid/series/some one/a%2Fb/61.mp4')],
            ['one it has', start(own), { start: did('start', { success: false, reason: 'already-downloaded', error: 'D:/Films/60.mkv' }) }],
            ['another server', start('http://elsewhere.invalid/movie/some%20one/a%2Fb/60.mkv')],
            ['another name', start(server + '/movie/another/a%2Fb/60.mkv')],
            ['another password', start(server + '/movie/some%20one/another/60.mkv')],
            ['a channel', start(server + '/live/some%20one/a%2Fb/60.ts')],
            ['another page of it', start(server + '/movie/some%20one/a%2Fb/get.php')],
            ['no address', start('60.mkv')],
            ['an account its phone does not have', start(own, { playlistId: 'pc-1' })],
            ['no folder', start(own), { folder: async () => { throw new Error('disk taken out'); } }],
            ['pause', { action: 'pause', id: 13 }],
            ['pause, not taken', { action: 'pause', id: 51 }, { pause: did('pause', false) }],
            ['pause, a little late', { action: 'pause', id: 52 }],
            ['resume', { action: 'resume', id: 52 }],
            ['resume, failed', { action: 'resume', id: 53 }],
            ['resume, a little late', { action: 'resume', id: 13 }],
            ['pause, of another account', { action: 'pause', id: 54 }],
            ['resume, a finished one', { action: 'resume', id: 11 }],
        ])
            asked[name] = await doPcDownload(ask, db, accounts, [account], { ...actions, ...over });
        const films = await listPcFilms(db, accounts);
        // Newer, and as many as the list may hold: all of the other account.
        db.insert(schema.downloads).values(
            Array.from({ length: ${AURORA_PC_FILMS_LIMIT} }, (_, index) =>
                row(1000 + index, { playlistId: 'pc-2', updatedAt: '2026-12-24 07:00:00' }))
        ).run();
        console.log(JSON.stringify({
            asked,
            calls,
            coming: await listPcDownloads(db, accounts),
            noneComing: await listPcDownloads(db, []),
            films,
            crowded: await listPcFilms(db, accounts),
            none: await listPcFilms(db, []),
            opened,
            unknown: await pcFilmPath(db, 999),
        }));
        sqlite.close();
    `;
    const {
        asked,
        calls,
        coming,
        crowded,
        films,
        none,
        noneComing,
        opened,
        unknown,
    } = JSON.parse(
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

    // Never a replay, a cancelled one, or of an account the phone does not have.
    const down = { playlistId: 'remote-1', contentType: 'vod' };
    expect(coming).toEqual([
        { ...down, id: 53, xtreamId: 53, status: 'failed', percent: 100 },
        {
            ...down,
            id: 52,
            contentType: 'episode',
            xtreamId: 52,
            status: 'paused',
            percent: 43,
        },
        { ...down, id: 51, xtreamId: 51, status: 'queued', percent: null },
        { ...down, id: 13, xtreamId: 13, status: 'downloading', percent: null },
    ]);
    expect(noneComing).toEqual([]);

    const done = { success: true };
    const not = { success: false };
    expect(asked).toEqual({
        'its film': done,
        'its episode, on its other server': done,
        'one it has': { success: false, reason: 'already-downloaded' },
        'another server': not,
        'another name': not,
        'another password': not,
        'a channel': not,
        'another page of it': not,
        'no address': not,
        'an account its phone does not have': not,
        'no folder': not,
        pause: done,
        'pause, not taken': not,
        'pause, a little late': done,
        resume: done,
        'resume, failed': done,
        'resume, a little late': done,
        'pause, of another account': not,
        'resume, a finished one': not,
    });
    // As the PC's own button: its account, its folder, « Réessayer » for one
    // that failed; nothing at all for what is refused or done already.
    const order = {
        playlistId: 'pc-1',
        xtreamId: 60,
        contentType: 'vod',
        title: 'Synthetic',
        url: 'http://synthetic.invalid:8080/movie/some%20one/a%2Fb/60.mkv',
        downloadFolder: 'D:/Films',
    };
    expect(calls).toEqual([
        ['start', order],
        [
            'start',
            {
                ...order,
                url: 'http://spare.invalid/series/some one/a%2Fb/61.mp4',
            },
        ],
        ['start', order],
        ['pause', 13],
        ['pause', 51],
        ['resume', 52, 'D:/Films'],
        ['retry', 53, 'D:/Films'],
    ]);
});
