import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// « Santé des serveurs » (4-19): an account that finished no download is read
// on the newest film of its own catalogue, on a real SQLite database — never
// a channel, a series or another account's film — from the first of its
// addresses that answers.
it('picks the newest film of the account, on the first server that answers', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/schema.ts'))});
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const { latestCatalogueFilm } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/events/database/speed-test-catalogue.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        const xtream = (id, extra = {}) => ({
            id, name: id, type: 'xtream', serverUrl: 'http://main.invalid:8080/',
            username: ' us/er ', password: 'pass', ...extra,
        });
        db.insert(schema.playlists).values([
            xtream('a', { userAgent: 'Synthetic Player', payload: JSON.stringify({ backupServerUrls: ['http://backup.invalid', 7] }) }),
            xtream('b'),
            xtream('empty'),
            { id: 'list', name: 'list', type: 'm3u-file' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'a', name: 'Films', type: 'movies', xtreamId: 1 },
            { id: 2, playlistId: 'a', name: 'Direct', type: 'live', xtreamId: 2 },
            { id: 3, playlistId: 'b', name: 'Films', type: 'movies', xtreamId: 1 },
        ]).run();
        const item = (categoryId, type, xtreamId, added) => ({ categoryId, type, xtreamId, added, title: 'Synthetic ' + xtreamId });
        db.insert(schema.content).values([
            item(1, 'movie', 11, '1700000000'),
            item(1, 'movie', 12, '1790000000'),
            item(2, 'live', 13, '1799000000'),
            item(3, 'movie', 14, '1795000000'),
        ]).run();
        const asked = [];
        const answers = (byHost) => async (url, userAgent) => {
            asked.push([url, userAgent]);
            const answer = byHost[new URL(url).host];
            if (answer === undefined) throw new Error('silent');
            return answer;
        };
        const sheet = (extension) => ({ movie_data: { container_extension: extension } });
        const both = { 'main.invalid:8080': sheet('mkv'), 'backup.invalid': sheet('avi') };
        const main = await latestCatalogueFilm(db, 'a', answers(both));
        const askedMain = asked.splice(0);
        const backup = await latestCatalogueFilm(db, 'a', answers({ 'backup.invalid': sheet('avi') }));
        const askedBackup = asked.splice(0).map(([url]) => new URL(url).host);
        const odd = await latestCatalogueFilm(db, 'b', answers({ 'main.invalid:8080': sheet('../x') }));
        let silent = null;
        try { await latestCatalogueFilm(db, 'a', answers({})); } catch (error) { silent = error.message; }
        asked.length = 0;
        const none = [
            await latestCatalogueFilm(db, 'empty', answers(both)),
            await latestCatalogueFilm(db, 'list', answers(both)),
            await latestCatalogueFilm(db, 'missing', answers(both)),
        ];
        process.stdout.write(JSON.stringify({
            main, askedMain, backup, askedBackup, odd, silent, none, askedForNone: asked.length,
        }));
    `;
    const result = JSON.parse(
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

    const player = { 'User-Agent': 'Synthetic Player' };
    expect(result.main).toEqual({
        url: 'http://main.invalid:8080/movie/us%2Fer/pass/12.mkv',
        headers: player,
    });
    expect(result.askedMain).toEqual([
        [
            'http://main.invalid:8080/player_api.php?username=us%2Fer&password=pass&action=get_vod_info&vod_id=12',
            'Synthetic Player',
        ],
    ]);
    // The principal silent: the backup that answered is the one measured.
    expect(result.backup).toEqual({
        url: 'http://backup.invalid/movie/us%2Fer/pass/12.avi',
        headers: player,
    });
    expect(result.askedBackup).toEqual(['main.invalid:8080', 'backup.invalid']);
    // An odd extension never reaches the address.
    expect(result.odd.url).toBe(
        'http://main.invalid:8080/movie/us%2Fer/pass/14.mp4'
    );
    expect(result.odd.headers['User-Agent']).toEqual(expect.any(String));
    expect(result.silent).toBe('silent');
    expect(result.none).toEqual([null, null, null]);
    expect(result.askedForNone).toBe(0);
});
