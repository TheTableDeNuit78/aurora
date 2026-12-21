import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// C145 d1 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect »), on a real SQLite database with the worker's functions: the sheets
// kept on disk read back the most recently opened first, a fresh answer keeps
// the merge (it carries the provider's sheet it was drawn with), and age,
// count, size, a new import and a deleted playlist each let them go.
it('keeps the opened sheets across restarts, and lets them go', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const kept = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/xtream-detail-answers.operations.ts'))});
        const sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([
            { id: 'p', name: 'Synthetic Source', type: 'xtream' },
            { id: 'q', name: 'Other Source', type: 'xtream' },
        ]).run();
        const DAY = 24 * 60 * 60 * 1000;
        const T = 1_800_000_000_000;
        const read = async (playlistId = 'p', now = T + 10) =>
            (await kept.getXtreamDetailAnswers(db, playlistId, now)).map((row) => [row.kind, row.itemId, row.answer, row.merge]);
        const out = {};
        await kept.keepXtreamDetailAnswer(db, { playlistId: 'p', kind: 'vod', itemId: '1', answer: 'film-1' }, T + 1);
        await kept.keepXtreamDetailAnswer(db, { playlistId: 'p', kind: 'series', itemId: '1', answer: 'serie-1' }, T + 2);
        await kept.keepXtreamDetailAnswer(db, { playlistId: 'q', kind: 'vod', itemId: '1', answer: 'other-1' }, T + 3);
        await kept.keepXtreamDetailAnswer(db, { playlistId: 'p', kind: 'vod', itemId: '1', merge: 'merge-1' }, T + 4);
        out.written = await read();
        // An opening of a kept sheet makes it the most recent.
        await kept.keepXtreamDetailAnswer(db, { playlistId: 'p', kind: 'series', itemId: '1' }, T + 5);
        out.opened = await read();
        // A merge for a sheet never kept keeps nothing.
        await kept.keepXtreamDetailAnswer(db, { playlistId: 'p', kind: 'vod', itemId: '9', merge: 'stray' }, T + 6);
        // A fresh answer keeps the merge, which carries its own provider sheet.
        await kept.keepXtreamDetailAnswer(db, { playlistId: 'p', kind: 'vod', itemId: '1', answer: 'film-1-fresh' }, T + 7);
        out.fresh = await read();
        out.otherPlaylist = await read('q');
        out.monthLater = await read('p', T + 7 + 31 * DAY);
        // An answer too big for the disk stays in memory only.
        await kept.keepXtreamDetailAnswer(db, { playlistId: 'p', kind: 'series', itemId: '1', answer: 'x'.repeat(kept.XTREAM_DETAIL_ANSWER_MAX_CHARS + 1) }, T + 8);
        out.tooBig = await read();
        // Past 200 sheets, the least recently opened go; 40 read back.
        for (let i = 0; i < 205; i++) {
            await kept.keepXtreamDetailAnswer(db, { playlistId: 'p', kind: 'vod', itemId: String(100 + i), answer: 'film-' + i }, T + 100 + i);
        }
        out.count = sqlite.prepare("SELECT COUNT(*) AS n FROM xtream_detail_answers WHERE playlist_id = 'p'").get().n;
        out.oldestLeft = sqlite.prepare("SELECT item_id FROM xtream_detail_answers WHERE playlist_id = 'p' ORDER BY opened_at LIMIT 1").get().item_id;
        const back = await read('p', T + 400);
        out.readBack = [back.length, back[0][1], back[39][1]];
        // A new import of the films forgets the kept films, not the series.
        await kept.keepXtreamDetailAnswer(db, { playlistId: 'p', kind: 'series', itemId: '2', answer: 'serie-2' }, T + 500);
        await kept.forgetXtreamDetailAnswers(db, 'p', 'vod');
        out.afterImport = await read('p', T + 600);
        // A deleted playlist takes its kept sheets with it.
        db.delete(schema.playlists).where((await import('drizzle-orm')).eq(schema.playlists.id, 'q')).run();
        out.afterDelete = await read('q');
        console.log(JSON.stringify(out));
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

    // The most recently opened first; each playlist its own.
    expect(out.written).toEqual([
        ['vod', '1', 'film-1', 'merge-1'],
        ['series', '1', 'serie-1', null],
    ]);
    expect(out.opened).toEqual([
        ['series', '1', 'serie-1', null],
        ['vod', '1', 'film-1', 'merge-1'],
    ]);
    expect(out.fresh).toEqual([
        ['vod', '1', 'film-1-fresh', 'merge-1'],
        ['series', '1', 'serie-1', null],
    ]);
    expect(out.otherPlaylist).toEqual([['vod', '1', 'other-1', null]]);
    expect(out.monthLater).toEqual([]);
    expect(out.tooBig).toEqual([['vod', '1', 'film-1-fresh', 'merge-1']]);

    expect(out.count).toBe(200);
    expect(out.oldestLeft).toBe('105');
    expect(out.readBack).toEqual([40, '304', '265']);

    expect(out.afterImport).toEqual([['series', '2', 'serie-2', null]]);
    expect(out.afterDelete).toEqual([]);
});
