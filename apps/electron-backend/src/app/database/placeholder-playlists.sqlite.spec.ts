import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// 3B-SUPPR-COMPTE-BLOQUE (Hugo, 3 Dec 2026 at 19:25: « quand je fais sup le
// compte sur aurora je peux entre voir des films ect mais apres je peux
// plus »), on a real SQLite database with the worker's functions. His base
// (read on a copy): the deleted account came back as « Imported Playlist »
// three seconds after its delete — a position of the title still playing —
// and 608 categories and 154 117 titles were imported again under it.
it('never brings a deleted account back, and clears the placeholders left before', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const positions = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/playback-position.operations.ts'))});
        const playlists = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/playlist.operations.ts'))});
        const placeholders = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/placeholder-playlists.ts'))});
        const sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        hooks.runMigrations(sqlite);
        const db = drizzle(sqlite, { schema });
        const count = (sql, ...args) => sqlite.prepare(sql).get(...args).n;
        const ids = (rows) => rows.map((row) => row._id).sort();

        // An account, its catalog and a resume point, deleted as the app does.
        db.insert(schema.playlists).values([{ id: 'acc', name: 'S', type: 'xtream', serverUrl: 'http://synthetic.example:8080', username: 'synthetic-user', password: 'synthetic-pass' }]).run();
        db.insert(schema.categories).values([{ id: 1, playlistId: 'acc', xtreamId: 101, name: 'VOD | Action', type: 'movies' }]).run();
        db.insert(schema.content).values([{ id: 11, categoryId: 1, xtreamId: 11, title: 'Synthetic Film', type: 'movie', added: '1700000011' }]).run();
        const saved = await positions.savePlaybackPosition(db, 'acc', { contentXtreamId: 11, contentType: 'vod', positionSeconds: 5 });
        await playlists.deletePlaylist(db, 'acc');

        // The title still plays: its next positions, with and without a type.
        const late = [
            await positions.savePlaybackPosition(db, 'acc', { contentXtreamId: 11, contentType: 'vod', positionSeconds: 9, playlistType: 'xtream' }),
            await positions.savePlaybackPosition(db, 'acc', { contentXtreamId: 11, contentType: 'vod', positionSeconds: 10 }),
            await positions.savePlaybackPositionsBatch(db, 'acc', [{ contentXtreamId: 11, contentType: 'vod', positionSeconds: 12 }]),
        ];
        const afterLate = {
            playlists: count('SELECT COUNT(*) AS n FROM playlists'),
            positions: count('SELECT COUNT(*) AS n FROM playback_positions'),
        };

        // What an older app left: a placeholder with a catalog and a position,
        // beside three real sources the user happened to name the same.
        sqlite.prepare("INSERT INTO playlists (id, name, type) VALUES ('ghost', 'Imported Playlist', 'stalker')").run();
        db.insert(schema.categories).values([{ id: 2, playlistId: 'ghost', xtreamId: 201, name: 'VOD | Action', type: 'movies' }]).run();
        db.insert(schema.content).values([{ id: 21, categoryId: 2, xtreamId: 21, title: 'Synthetic Ghost Film', type: 'movie', added: '1700000021' }]).run();
        sqlite.prepare("INSERT INTO playback_positions (playlist_id, content_xtream_id, content_type, position_seconds) VALUES ('ghost', 21, 'vod', 3)").run();
        db.insert(schema.playlists).values([
            { id: 'portal', name: 'Imported Playlist', type: 'stalker', portalUrl: 'http://portal.example/c/', macAddress: '00:1A:79:00:00:01' },
            { id: 'm3u', name: 'Imported Playlist', type: 'm3u-url', url: 'http://lists.example/list.m3u' },
            { id: 'xt', name: 'Imported Playlist', type: 'xtream', serverUrl: 'http://synthetic.example:8080', username: 'other-user', password: 'other-pass' },
        ]).run();

        const cleanup = placeholders.createPlaceholderPlaylistCleanup();
        cleanup.scanOnce(db, () => sqlite);
        const listedAtOnce = ids(cleanup.visible(await playlists.getAppPlaylists(db)));
        const metasAtOnce = ids(cleanup.visible(await playlists.getAppPlaylistMetas(db)));
        await cleanup.settled();
        const afterCleanup = {
            rows: sqlite.prepare('SELECT id FROM playlists ORDER BY id').all().map((row) => row.id),
            ghostCategories: count('SELECT COUNT(*) AS n FROM categories WHERE playlist_id = ?', 'ghost'),
            ghostTitles: count('SELECT COUNT(*) AS n FROM content WHERE id = 21'),
            ghostPositions: count('SELECT COUNT(*) AS n FROM playback_positions WHERE playlist_id = ?', 'ghost'),
            listed: ids(cleanup.visible(await playlists.getAppPlaylists(db))),
            outbox: sqlite.prepare("SELECT kind, item_key AS key, op FROM backup_outbox WHERE item_key = 'ghost' ORDER BY seq").all(),
        };

        // A second call finds nothing more to do, even with a new placeholder.
        sqlite.prepare("INSERT INTO playlists (id, name, type) VALUES ('late', 'Imported Playlist', 'stalker')").run();
        cleanup.scanOnce(db, () => sqlite);
        await cleanup.settled();
        const secondScanKept = count("SELECT COUNT(*) AS n FROM playlists WHERE id = 'late'");

        // A delete that fails keeps its row hidden, and says why.
        const warnings = [];
        const failing = placeholders.createPlaceholderPlaylistCleanup(
            async () => { throw new Error('synthetic disk error'); },
            (message) => warnings.push(message)
        );
        failing.scanOnce(db, () => sqlite);
        await failing.settled();
        const failedListed = ids(failing.visible(await playlists.getAppPlaylists(db)));

        console.log(JSON.stringify({ saved, late, afterLate, listedAtOnce, metasAtOnce, afterCleanup, secondScanKept, warnings, failedListed }));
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

    // The account's own position was written while it existed.
    expect(out.saved).toEqual({ success: true });
    // After its delete, the title still playing writes nothing: no source
    // comes back (IPTVnator made « Imported Playlist » here), no position.
    expect(out.late).toEqual([
        { success: false },
        { success: false },
        { success: false, count: 0 },
    ]);
    expect(out.afterLate).toEqual({ playlists: 0, positions: 0 });

    // The placeholder left by an older app is hidden at once from both
    // source lists; the real sources named the same stay.
    expect(out.listedAtOnce).toEqual(['m3u', 'portal', 'xt']);
    expect(out.metasAtOnce).toEqual(['m3u', 'portal', 'xt']);
    // Then it is deleted as an account is: its catalog and position go, and
    // the backup outbox records the delete, so a synced copy goes too.
    expect(out.afterCleanup.rows).toEqual(['m3u', 'portal', 'xt']);
    expect(out.afterCleanup.ghostCategories).toBe(0);
    expect(out.afterCleanup.ghostTitles).toBe(0);
    expect(out.afterCleanup.ghostPositions).toBe(0);
    expect(out.afterCleanup.listed).toEqual(['m3u', 'portal', 'xt']);
    expect(out.afterCleanup.outbox).toContainEqual({
        kind: 'account',
        key: 'ghost',
        op: 'delete',
    });

    // The scan runs once per start: a later row waits for the next start.
    expect(out.secondScanKept).toBe(1);
    // A failed delete keeps the row hidden and says so; the next start
    // tries again.
    expect(out.warnings).toEqual([
        '[placeholder sources] Could not delete late:',
    ]);
    expect(out.failedListed).toEqual(['m3u', 'portal', 'xt']);
});
