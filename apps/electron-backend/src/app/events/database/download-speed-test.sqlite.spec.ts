import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// « Tester le débit » reads the latest finished film or episode of the source,
// on a real SQLite database: never a TV archive, an unfinished row or another
// source's, and with the headers stored for it.
it('picks the latest finished film or episode of the source on SQLite', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/schema.ts'))});
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const speed = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/events/database/download-speed-test.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([
            { id: 'synthetic-a', name: 'Synthetic A', type: 'm3u-file' },
            { id: 'synthetic-b', name: 'Synthetic B', type: 'm3u-file' },
        ]).run();
        const row = (id, playlistId, contentType, status, updatedAt) => ({
            id, playlistId, xtreamId: id, contentType, status, updatedAt,
            title: 'Synthetic ' + id,
            url: 'http://synthetic.invalid/' + id + '.mkv',
            requestHeaders: JSON.stringify({ 'User-Agent': 'Synthetic Player ' + id }),
        });
        db.insert(schema.downloads).values([
            row(1, 'synthetic-a', 'episode', 'completed', '2026-11-17 08:00:00'),
            row(2, 'synthetic-a', 'vod', 'completed', '2026-11-17 09:00:00'),
            row(3, 'synthetic-a', 'catchup', 'completed', '2026-11-17 10:00:00'),
            row(4, 'synthetic-a', 'vod', 'failed', '2026-11-17 11:00:00'),
            row(5, 'synthetic-b', 'episode', 'completed', '2026-11-17 12:00:00'),
            row(6, 'synthetic-b', 'vod', 'downloading', '2026-11-17 13:00:00'),
        ]).run();
        const pick = async (playlistId) =>
            (await speed.latestTestableDownload(db, playlistId))?.url ?? null;
        const a = await speed.latestTestableDownload(db, 'synthetic-a');
        process.stdout.write(JSON.stringify({
            a: a?.url ?? null,
            aHeaders: a?.headers ?? null,
            b: await pick('synthetic-b'),
            all: await pick(undefined),
            none: await pick('synthetic-missing'),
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

    expect(result).toEqual({
        // The film (9:00) is newer than the episode (8:00); the archive
        // (10:00) and the failed film (11:00) are left out.
        a: 'http://synthetic.invalid/2.mkv',
        aHeaders: { 'User-Agent': 'Synthetic Player 2' },
        // The film still downloading (13:00) is not finished.
        b: 'http://synthetic.invalid/5.mkv',
        all: 'http://synthetic.invalid/5.mkv',
        none: null,
    });
});
