import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * C158 a (Hugo, 27 Nov 2026 at 16:16): the series imported before H26 4-8 get
 * their list's backdrop once per account, written by the database worker
 * where a row has none; then the account is done for good. Run on SQLite, as
 * the worker runs it.
 */
function runOnSqlite(body: string): Record<string, unknown> {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const fill = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/xtream-series-backdrop-fill.ts'))});
        const content = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content.operations.ts'))});
        const state = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/playlist.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        const account = (id) => ({ id, name: id, type: 'xtream', serverUrl: 'http://provider.invalid', username: 'u', password: 'p' });
        const wide = (id) => sqlite.prepare('SELECT backdrop_url AS b FROM content WHERE id = ?').get(id).b ?? null;
        const series = (xtreamId, backdrop) => ({ series_id: String(xtreamId), name: 'S' + xtreamId, backdrop_path: backdrop });
        const completed = (id) => state.setAppState(db, 'xtream-import-status:' + id + ':series', 'completed');
        const out = {};
        ${body}
        console.log(JSON.stringify(out));
        sqlite.close();
    `;
    return JSON.parse(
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
}

describe('the series list backdrops filled once per account (C158 a)', () => {
    it('fills the rows without one, keeps the others, touches no other account, then is done for good', () => {
        const out = runOnSqlite(`
            db.insert(schema.playlists).values([account('a'), account('b')]).run();
            db.insert(schema.categories).values([
                { id: 1, playlistId: 'a', xtreamId: 1, name: 'Series', type: 'series' },
                { id: 2, playlistId: 'a', xtreamId: 2, name: 'Films', type: 'movies' },
                { id: 3, playlistId: 'b', xtreamId: 1, name: 'Series', type: 'series' },
            ]).run();
            db.insert(schema.content).values([
                { id: 1, categoryId: 1, xtreamId: 11, title: 'Bare', type: 'series' },
                { id: 2, categoryId: 1, xtreamId: 12, title: 'Detail kept', type: 'series', backdropUrl: 'http://art.invalid/detail-12.jpg' },
                { id: 3, categoryId: 1, xtreamId: 13, title: 'Empty', type: 'series', backdropUrl: '' },
                { id: 4, categoryId: 1, xtreamId: 14, title: 'Not in the list', type: 'series' },
                { id: 5, categoryId: 2, xtreamId: 11, title: 'A film, same id', type: 'movie' },
                { id: 6, categoryId: 3, xtreamId: 11, title: 'Other account', type: 'series' },
            ]).run();
            await completed('a');
            await completed('b');
            out.before = (await fill.accountsNeedingSeriesBackdrops(db)).map((a) => a.playlistId).sort();
            const list = JSON.stringify([
                series(11, ['', 'http://art.invalid/list-11.jpg']),
                series(12, ['http://art.invalid/list-12.jpg']),
                series(13, 'http://art.invalid/list-13.jpg'),
                series(15, ['http://art.invalid/list-15.jpg']),
                series(16, []),
                { name: 'no id' },
            ]);
            // The bytes as they come, a BOM in front.
            const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(list)]);
            out.first = await fill.fillSeriesBackdrops(db, 'a', bytes);
            out.rows = [1, 2, 3, 4, 5, 6].map(wide);
            out.after = (await fill.accountsNeedingSeriesBackdrops(db)).map((a) => a.playlistId);
            sqlite.prepare("UPDATE content SET backdrop_url = NULL WHERE id = 1").run();
            out.again = await fill.fillSeriesBackdrops(db, 'a', list);
            out.againRow = wide(1);
        `);
        expect(out['before']).toEqual(['a', 'b']);
        expect(out['first']).toEqual({ filled: 2, done: true });
        expect(out['rows']).toEqual([
            'http://art.invalid/list-11.jpg',
            'http://art.invalid/detail-12.jpg',
            'http://art.invalid/list-13.jpg',
            null,
            null,
            null,
        ]);
        expect(out['after']).toEqual(['b']);
        expect(out['again']).toEqual({ filled: 0, done: true });
        expect(out['againRow']).toBeNull();
    });

    it('asks nothing of an account without credentials, without a completed series catalogue, or without series', () => {
        const out = runOnSqlite(`
            db.insert(schema.playlists).values([
                { ...account('no-login'), password: '' },
                account('importing'),
                account('no-series'),
                account('m3u-like'),
                account('ready'),
            ]).run();
            db.insert(schema.categories).values([
                { id: 1, playlistId: 'no-login', xtreamId: 1, name: 'S', type: 'series' },
                { id: 2, playlistId: 'importing', xtreamId: 1, name: 'S', type: 'series' },
                { id: 3, playlistId: 'no-series', xtreamId: 1, name: 'S', type: 'series' },
                { id: 4, playlistId: 'ready', xtreamId: 1, name: 'S', type: 'series' },
            ]).run();
            db.insert(schema.content).values([
                { id: 1, categoryId: 1, xtreamId: 1, title: 'S', type: 'series' },
                { id: 2, categoryId: 2, xtreamId: 1, title: 'S', type: 'series' },
                { id: 4, categoryId: 4, xtreamId: 1, title: 'S', type: 'series' },
            ]).run();
            for (const id of ['no-login', 'no-series', 'ready']) await completed(id);
            await state.setAppState(db, 'xtream-import-status:importing:series', 'importing');
            out.accounts = await fill.accountsNeedingSeriesBackdrops(db);
        `);
        expect(out['accounts']).toEqual([
            {
                playlistId: 'ready',
                serverUrl: 'http://provider.invalid',
                username: 'u',
                password: 'p',
                userAgent: null,
            },
        ]);
    });

    it('marks nothing for an answer that is not a list: asked again at the next start', () => {
        const out = runOnSqlite(`
            db.insert(schema.playlists).values([account('a')]).run();
            db.insert(schema.categories).values([{ id: 1, playlistId: 'a', xtreamId: 1, name: 'S', type: 'series' }]).run();
            db.insert(schema.content).values([{ id: 1, categoryId: 1, xtreamId: 11, title: 'Bare', type: 'series' }]).run();
            await completed('a');
            out.page = await fill.fillSeriesBackdrops(db, 'a', '<html>502 Bad Gateway</html>');
            out.object = await fill.fillSeriesBackdrops(db, 'a', JSON.stringify({ user_info: { auth: 0 } }));
            out.still = (await fill.accountsNeedingSeriesBackdrops(db)).map((a) => a.playlistId);
        `);
        expect(out['page']).toEqual({ filled: 0, done: false });
        expect(out['object']).toEqual({ filled: 0, done: false });
        expect(out['still']).toEqual(['a']);
    });

    it('holds the worker one short batch at a time, and stops unmarked when a refresh empties the catalogue on the way', () => {
        // The lock of the cause (27 Nov 2026): 1 000 rows a transaction held
        // the worker 60-90 ms, a sheet opened meanwhile waiting behind them
        // (notes/fenetre-4-travail/h26/4-8/mesure-lots.mts). The rows to fill
        // are read first, in steps, then written by their id, 100 at most
        // between two checkpoints, whatever the catalogue's size.
        const out = runOnSqlite(`
            db.insert(schema.playlists).values([account('a')]).run();
            db.insert(schema.categories).values([
                { id: 1, playlistId: 'a', xtreamId: 1, name: 'S', type: 'series' },
                { id: 2, playlistId: 'a', xtreamId: 2, name: 'F', type: 'movies' },
            ]).run();
            const total = fill.SERIES_BACKDROP_FILL_ROWS_PER_READ + 1;
            const rows = Array.from({ length: total }, (_, i) => ({ id: i + 1, categoryId: 1, xtreamId: i + 1, title: 'S' + i, type: 'series' }));
            // Films after the series, the same ids at the provider: never written.
            rows.push(...Array.from({ length: 300 }, (_, i) => ({ id: total + i + 1, categoryId: 2, xtreamId: i + 1, title: 'F' + i, type: 'movie' })));
            for (let i = 0; i < rows.length; i += 400) db.insert(schema.content).values(rows.slice(i, i + 400)).run();
            await completed('a');
            const list = JSON.stringify(rows.slice(0, total).map((row) => series(row.xtreamId, ['http://art.invalid/' + row.xtreamId + '.jpg'])));
            const written = () => sqlite.prepare("SELECT count(*) AS n FROM content WHERE backdrop_url IS NOT NULL AND backdrop_url <> ''").get().n;
            // The worker's checkpoint: it yields to the other requests. Each one
            // notes how many backdrops are written by then; the cutAt-th sees a
            // refresh start (the catalogue no longer completed).
            const run = async (cutAt) => {
                const seen = [];
                const result = await fill.fillSeriesBackdrops(db, 'a', list, {
                    checkpoint: async () => {
                        seen.push(written());
                        if (seen.length === cutAt) await state.setAppState(db, 'xtream-import-status:a:series', 'importing');
                    },
                });
                seen.push(written());
                let most = 0;
                for (let i = 1; i < seen.length; i += 1) most = Math.max(most, seen[i] - seen[i - 1]);
                return { result, checkpoints: seen.length - 1, most, firstThree: seen.slice(0, 3) };
            };
            out.duringRead = await run(2);
            out.duringReadMarked = await state.getAppState(db, fill.seriesBackdropFillKey('a'));
            await completed('a');
            out.cut = await run(5);
            out.cutMarked = await state.getAppState(db, fill.seriesBackdropFillKey('a'));
            await completed('a');
            out.whole = await run(0);
            out.films = sqlite.prepare("SELECT count(*) AS n FROM content WHERE type = 'movie' AND backdrop_url IS NOT NULL").get().n;
            out.perTransaction = fill.SERIES_BACKDROP_FILL_ROWS_PER_TRANSACTION;
            out.total = total;
        `);
        const perTransaction = out['perTransaction'] as number;
        const total = out['total'] as number;
        expect(perTransaction).toBeLessThanOrEqual(100);
        // A refresh while the rows are read (two steps: a full one, then one
        // row): nothing written, nothing marked.
        expect(out['duringRead']).toEqual({
            result: { filled: 0, done: false },
            checkpoints: 2,
            most: 0,
            firstThree: [0, 0, 0],
        });
        expect(out['duringReadMarked']).toBeNull();
        // A refresh after two batches: those stay, nothing marked.
        expect(out['cut']).toEqual({
            result: { filled: 2 * perTransaction, done: false },
            checkpoints: 5,
            most: perTransaction,
            firstThree: [0, 0, 0],
        });
        expect(out['cutMarked']).toBeNull();
        // The rest, read in one step, then written one batch at a time.
        const left = total - 2 * perTransaction;
        expect(out['whole']).toEqual({
            result: { filled: left, done: true },
            checkpoints: 1 + Math.ceil(left / perTransaction),
            most: perTransaction,
            firstThree: [
                2 * perTransaction,
                2 * perTransaction,
                3 * perTransaction,
            ],
        });
        expect(out['films']).toBe(0);
    });

    it('an import of series keeps their backdrops and marks the account done; films do not', () => {
        const out = runOnSqlite(`
            db.insert(schema.playlists).values([account('a')]).run();
            db.insert(schema.categories).values([
                { id: 1, playlistId: 'a', xtreamId: 1, name: 'S', type: 'series' },
                { id: 2, playlistId: 'a', xtreamId: 2, name: 'F', type: 'movies' },
            ]).run();
            await content.saveContent(db, 'a', [{ stream_id: '5', name: 'F5', category_id: '2' }], 'movie');
            out.afterFilms = await state.getAppState(db, fill.seriesBackdropFillKey('a'));
            await content.saveContent(db, 'a', [{ ...series(7, ['http://art.invalid/7.jpg']), category_id: '1' }], 'series');
            out.afterSeries = await state.getAppState(db, fill.seriesBackdropFillKey('a'));
            out.row = sqlite.prepare("SELECT backdrop_url AS b FROM content WHERE type = 'series'").get().b;
            await completed('a');
            out.needing = (await fill.accountsNeedingSeriesBackdrops(db)).length;
        `);
        expect(out['afterFilms']).toBeNull();
        expect(out['afterSeries']).toBe('done');
        expect(out['row']).toBe('http://art.invalid/7.jpg');
        expect(out['needing']).toBe(0);
    });
});
