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
        // 5-TRAJET-DES-LISTES-F3: the rows a list reads, and their order.
        db.insert(schema.playlists).values({ id: 'synthetic-y', name: 'Synthetic Other', type: 'xtream' }).run();
        db.insert(schema.categories).values([
            { id: 4, playlistId: 'synthetic-x', xtreamId: 104, name: 'DE | Drama', type: 'movies' },
            { id: 5, playlistId: 'synthetic-y', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 6, playlistId: 'synthetic-x', xtreamId: 106, name: 'DE | Many', type: 'movies' },
        ]).run();
        db.insert(schema.content).values([
            // The same second as the sixth film, in two categories.
            { id: 17, categoryId: 3, xtreamId: 17, title: 'Synthetic Film Seven', type: 'movie', added: '1700000016' },
            { id: 18, categoryId: 1, xtreamId: 18, title: 'Synthetic Film Eight', type: 'movie', added: '1700000016' },
            // Heard in French in a hidden category; its neighbour is not.
            { id: 19, categoryId: 4, xtreamId: 19, title: 'DE - Synthetic Film Nine', type: 'movie', added: '1700000020' },
            { id: 20, categoryId: 4, xtreamId: 20, title: 'Synthetic Film Ten', type: 'movie', added: '1700000021' },
            // Another account's title under the same number.
            { id: 21, categoryId: 5, xtreamId: 19, title: 'DE - Synthetic Film Nine', type: 'movie', added: '1700000022' },
            ...Array.from({ length: 20 }, (_, i) => ({ id: 100 + i, categoryId: 6, xtreamId: 100 + i, title: 'Synthetic Film Of Many', type: 'movie', added: '1600000000' })),
        ]).run();
        await playlists.setAppState(db, exceptionsKey, JSON.stringify({ version: 1, categories: [{ categoryType: 'movies', xtreamId: 102 }] }));
        // How many times the rule judges the category of twenty hidden films.
        let judged = 0;
        const define = sqlite.function.bind(sqlite);
        sqlite.function = (name, options, rule) => {
            const counted = (...values) => {
                if (values[0] === 'DE | Many') judged += 1;
                return rule(...values);
            };
            // Under the same number of arguments, it replaces the rule set
            // above; under any other, SQLite would keep calling that one.
            Object.defineProperty(counted, 'length', { value: rule.length });
            return define(name, options, counted);
        };
        filter.registerContentLanguageFunctions(sqlite);
        filter.noteHeardFrenchWrite('aurora:heard-french:synthetic-x', JSON.stringify({
            'movie:19': { f: true, v: 'french', n: 'DE - Synthetic Film Nine', t: 1 },
            // Gone from the account: given one number alone, SQLite takes it whatever the query says.
            'movie:919': { f: true, v: 'french', n: 'Synthetic Gone', t: 1 },
        }));
        const asked = [];
        const seen = drizzle(sqlite, { schema, logger: { logQuery: (text, params) => asked.push([text, params]) } });
        const list = async () => {
            judged = 0;
            const ids = (await content.getContent(seen, 'synthetic-x', 'movie')).map((row) => row.id);
            const manyJudged = judged;
            const [text, params] = asked.at(-1);
            const plan = sqlite.prepare('EXPLAIN QUERY PLAN ' + text).all(...params).map((row) => row.detail);
            const heardRead = plan.find((step) => /^(SEARCH|SCAN) h\\b/.test(step));
            return { ids, manyJudged, sorts: plan.some((step) => step.includes('TEMP B-TREE')), heardRead };
        };
        const listOff = await list();
        filter.setFrenchContentOnlyFilter(true);
        const listOn = await list();
        filter.setFrenchContentOnlyFilter(false);
        delete sqlite.function;
        filter.registerContentLanguageFunctions(sqlite);
        await playlists.setAppState(db, exceptionsKey, '');
        sqlite.exec('DELETE FROM content WHERE id > 16');
        // 5-TITRES-TMDB-UN-PAR-UN-F1: a name behind more titles shorter than
        // it, holding the same pieces of words, than the 24 once kept.
        db.insert(schema.content).values([
            ...Array.from({ length: 400 }, (_, i) => ({ id: 1000 + i, categoryId: 1, xtreamId: 1000 + i, title: 'Synthetic Bang', type: 'movie', added: '1600000000' })),
            { id: 1400, categoryId: 1, xtreamId: 1400, title: 'FR - Synthetic Bang Bang (2005)', type: 'movie', added: '1600000000' },
        ]).run();
        const behindShorter = (await titleMatch.matchTitles(db, ['Synthetic Bang Bang'])).map((m) => m.xtreamId);
        sqlite.exec('DELETE FROM content WHERE id > 16');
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
        console.log(JSON.stringify({ off, on, shown, reloaded, cleared, offAgain, scanOff, scanOn, scanShort, listOff, listOn, behindShorter }));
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
        listOff,
        listOn,
        behindShorter,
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
    expect(behindShorter).toEqual([1400]);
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

    // Every film of the account, in the order of the index: nothing to sort.
    expect(listOff.ids.slice(0, 10)).toEqual([
        20, 19, 18, 17, 16, 15, 14, 13, 12, 11,
    ]);
    expect(listOff.ids).toHaveLength(30);
    expect(listOff.sorts).toBe(false);
    // The category shown by hand and the title heard in French too, in the
    // same order; the hidden category is not judged at each of its films.
    expect(listOn.ids).toEqual([19, 18, 17, 16, 14, 13, 11]);
    expect(listOn.manyJudged).toBeGreaterThan(0);
    expect(listOn.manyJudged).toBeLessThan(5);
    // Nothing to sort either, and the titles heard found by their number,
    // never among every film (5-VERROUS-CHEMIN-DES-ENTENDUS-F1).
    expect(listOn.sorts).toBe(false);
    expect(listOn.heardRead).toBe(
        'SEARCH h USING INDEX idx_content_xtream (xtream_id=?)'
    );
});
