import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// "Show French content only" (Hugo, 17 Nov 2026 at 03:51), on a real SQLite
// database with the worker's functions: every catalog read filters in SQL,
// before its limit, and the same rows come back as soon as it is off.
it('hides other-language categories and titles from every catalog read on SQLite', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        const categories = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/category.operations.ts'))});
        const content = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content.operations.ts'))});
        const titleMatch = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/title-match.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        filter.registerContentLanguageFunctions(sqlite);
        const db = drizzle(sqlite, { schema });
        const channel = (n, name, group) => ({ id: 'c' + n, url: 'http://synthetic.invalid/' + n, name, group: { title: group } });
        db.insert(schema.playlists).values([
            { id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream' },
            { id: 'synthetic-m', name: 'Synthetic List', type: 'm3u-file', payload: JSON.stringify({ playlist: { items: [
                channel(1, 'Synthetic Sport', 'DE | Sport'),
                channel(2, 'Synthetic Info', 'FR | Info'),
                channel(3, 'IT - Synthetic News', 'News'),
                channel(4, 'Synthetic Weather', 'Météo'),
            ] } }) },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-x', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 2, playlistId: 'synthetic-x', xtreamId: 102, name: 'DE | Action', type: 'movies' },
            { id: 3, playlistId: 'synthetic-x', xtreamId: 103, name: 'FR | Comédie', type: 'movies' },
        ]).run();
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: 'Synthetic Film One', type: 'movie', added: '1700000011' },
            { id: 12, categoryId: 1, xtreamId: 12, title: 'DE - Synthetic Film Two', type: 'movie', added: '1700000012' },
            { id: 13, categoryId: 2, xtreamId: 13, title: 'Synthetic Film Three', type: 'movie', added: '1700000013' },
            { id: 14, categoryId: 3, xtreamId: 14, title: 'FR - Synthetic Film Four', type: 'movie', added: '1700000014' },
            { id: 15, categoryId: 1, xtreamId: 15, title: 'فيلم Synthetic', type: 'movie', added: '1700000015' },
            { id: 16, categoryId: 1, xtreamId: 16, title: 'DUNE - Synthetic Film Six', type: 'movie', added: '1700000016' },
        ]).run();
        const titles = (rows) => rows.map((row) => row.title ?? row.name).sort();
        const read = async () => ({
            categories: titles(await categories.getCategories(db, 'synthetic-x', 'movies')),
            all: titles(await content.getContent(db, 'synthetic-x', 'movie')),
            recent: titles(await content.getGlobalRecentlyAdded(db, 'vod', 3)),
            search: titles(await content.searchContent(db, 'synthetic-x', 'Synthetic', ['movie'])),
            // The per-playlist search reaches "FR - Sy…" through the FTS arm.
            searchShort: titles(await content.searchContent(db, 'synthetic-x', 'Sy', ['movie'])),
            // An actor's TMDB titles found in the library (actor page,
            // the TMDB rails, similar titles).
            match: (await titleMatch.matchTitles(db, ['Synthetic Film One', 'Synthetic Film Three'])).map((m) => m.queryTitle).sort(),
        });
        const off = await read();
        filter.setFrenchContentOnlyFilter(true);
        const on = await read();
        // C40 B: 'DE | Action' shown by hand, through the app state row the
        // category dialog writes; then as a restarted worker reads it; then cleared.
        const playlists = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/playlist.operations.ts'))});
        const exceptionsKey = 'xtream-category-language-exceptions:synthetic-x';
        await playlists.setAppState(db, exceptionsKey, JSON.stringify({ version: 1, categories: [{ categoryType: 'movies', xtreamId: 102 }] }));
        const shown = await read();
        filter.registerContentLanguageFunctions(sqlite);
        const reloaded = await read();
        await playlists.setAppState(db, exceptionsKey, '');
        const cleared = await read();
        filter.setFrenchContentOnlyFilter(false);
        const offAgain = await read();
        // Without FTS5 the account's search falls back to scanning the content
        // (the search across every account left the app: R3, C215 a).
        sqlite.exec('DROP TABLE content_title_fts');
        const scan = async () => titles(await content.searchContent(db, 'synthetic-x', 'Synthetic', ['movie']));
        const scanOff = await scan();
        filter.setFrenchContentOnlyFilter(true);
        const scanOn = await scan();
        filter.setFrenchContentOnlyFilter(false);
        // Without it, the per-playlist search keeps the label arm as LIKE.
        const scanShort = titles(await content.searchContent(db, 'synthetic-x', 'Sy', ['movie']));
        console.log(JSON.stringify({ off, on, shown, reloaded, cleared, offAgain, scanOff, scanOn, scanShort }));
        sqlite.close();
    `;
    const {
        off,
        on,
        shown,
        reloaded,
        cleared,
        offAgain,
        scanOff,
        scanOn,
        scanShort,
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
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        )
    );
    const kept = [
        'DUNE - Synthetic Film Six',
        'FR - Synthetic Film Four',
        'Synthetic Film One',
    ];
    const everyFilm = [
        'DE - Synthetic Film Two',
        'DUNE - Synthetic Film Six',
        'FR - Synthetic Film Four',
        'Synthetic Film One',
        'Synthetic Film Three',
        'فيلم Synthetic',
    ];
    expect(off.categories).toEqual([
        'DE | Action',
        'FR | Comédie',
        'VOD | Action',
    ]);
    expect(on.categories).toEqual(['FR | Comédie', 'VOD | Action']);
    expect(off.all).toEqual(everyFilm);
    expect(on.all).toEqual(kept);
    // The limit counts after the filter: the 3 newest kept titles, not the
    // kept ones among the 3 newest of all.
    expect(off.recent).toEqual([
        'DUNE - Synthetic Film Six',
        'FR - Synthetic Film Four',
        'فيلم Synthetic',
    ]);
    expect(on.recent).toEqual(kept);
    expect(off.search).toEqual(everyFilm);
    expect(on.search).toEqual(kept);
    // "Sy" also starts the name behind "DE - " and "FR - " (window 5,
    // 22 Nov 2026); "DUNE - " is no language label, so its title stays out.
    const shortOff = [
        'DE - Synthetic Film Two',
        'FR - Synthetic Film Four',
        'Synthetic Film One',
        'Synthetic Film Three',
    ];
    expect(off.searchShort).toEqual(shortOff);
    expect(on.searchShort).toEqual([
        'FR - Synthetic Film Four',
        'Synthetic Film One',
    ]);
    expect(scanShort).toEqual(shortOff);
    // Hugo, 17 Nov 2026 at 20:28: a title that exists only in German is not
    // "in your library" with French only on; unticked, every language counts.
    expect(off.match).toEqual(['Synthetic Film One', 'Synthetic Film Three']);
    expect(on.match).toEqual(['Synthetic Film One']);
    expect(scanOff).toEqual(everyFilm);
    expect(scanOn).toEqual(kept);
    expect(offAgain).toEqual(off);
    // Shown by hand: the category and its titles come back, never blocked,
    // while every other foreign category and title stays filtered.
    const keptAndShown = [...kept, 'Synthetic Film Three'].sort();
    expect(shown.categories).toEqual([
        'DE | Action',
        'FR | Comédie',
        'VOD | Action',
    ]);
    expect(shown.all).toEqual(keptAndShown);
    expect(shown.recent).toEqual([
        'DUNE - Synthetic Film Six',
        'FR - Synthetic Film Four',
        'Synthetic Film Three',
    ]);
    expect(shown.search).toEqual(keptAndShown);
    expect(shown.searchShort).toEqual([
        'FR - Synthetic Film Four',
        'Synthetic Film One',
        'Synthetic Film Three',
    ]);
    expect(shown.match).toEqual(['Synthetic Film One', 'Synthetic Film Three']);
    expect(reloaded).toEqual(shown);
    expect(cleared).toEqual(on);
});
