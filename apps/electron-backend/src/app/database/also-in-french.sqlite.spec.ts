import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// C142 a (Hugo, 25 Nov 2026 at 16:22: « je ne veux pas cacher un film en
// fr »), on a real SQLite database with the worker's functions: a title heard
// in French comes back in every catalog read; one of a category hidden for its
// language is ranged under « Aussi en français », first in Films.
it('shows the titles heard in French, under « Aussi en français » when their category stays hidden', () => {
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
        const playlists = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/playlist.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        filter.registerContentLanguageFunctions(sqlite);
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([{ id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream' }]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-x', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 2, playlistId: 'synthetic-x', xtreamId: 102, name: 'NL | Documentaire', type: 'movies' },
            { id: 3, playlistId: 'synthetic-x', xtreamId: 103, name: 'DE | Krimi', type: 'movies', hidden: true },
        ]).run();
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: 'Synthetic Film One', type: 'movie', added: '1700000011' },
            { id: 12, categoryId: 1, xtreamId: 12, title: 'EN - Synthetic Dubbed (MULTI)', type: 'movie', added: '1700000012' },
            { id: 13, categoryId: 2, xtreamId: 13, title: 'NL - Synthetic Ghosts', type: 'movie', added: '1700000013' },
            { id: 14, categoryId: 2, xtreamId: 14, title: 'NL - Synthetic Polder', type: 'movie', added: '1700000014' },
            { id: 15, categoryId: 3, xtreamId: 15, title: 'DE - Synthetic Tatort', type: 'movie', added: '1700000015' },
        ]).run();
        const read = async () => ({
            categories: (await categories.getCategories(db, 'synthetic-x', 'movies')).map((c) => c.id + ' ' + c.name),
            all: (await content.getContent(db, 'synthetic-x', 'movie')).map((r) => r.category_id + ' ' + r.title).sort(),
            recent: (await content.getGlobalRecentlyAdded(db, 'vod', 10)).map((r) => r.title).sort(),
            search: (await content.searchContent(db, 'synthetic-x', 'Synthetic', ['movie'])).map((r) => r.title).sort(),
        });
        const heardKey = 'aurora:heard-french:synthetic-x';
        const heard = (entries) => playlists.setAppState(db, heardKey, JSON.stringify(entries));
        filter.setFrenchContentOnlyFilter(true);
        const before = await read();
        await heard({
            'movie:12': { f: true, v: 'unknown', n: 'EN - Synthetic Dubbed (MULTI)', t: 0 },
            'movie:13': { f: true, v: 'french', n: 'NL - Synthetic Ghosts', t: 5 },
            'movie:14': { f: false, v: 'other', n: 'NL - Synthetic Polder', t: 5 },
            'movie:15': { f: true, v: 'french', n: 'DE - Synthetic Tatort', t: 5 },
        });
        const heardOn = await read();
        filter.registerContentLanguageFunctions(sqlite);
        const reloaded = await read();
        // Renamed by the provider: listened to again before it shows.
        sqlite.exec("UPDATE content SET title = 'NL - Synthetic Ghosts (1997)' WHERE id = 13");
        const renamed = await read();
        sqlite.exec("UPDATE content SET title = 'NL - Synthetic Ghosts' WHERE id = 13");
        // Its category shown by hand (C40 B): the title goes back home.
        const exceptionsKey = 'xtream-category-language-exceptions:synthetic-x';
        await playlists.setAppState(db, exceptionsKey, JSON.stringify({ version: 1, categories: [{ categoryType: 'movies', xtreamId: 102 }] }));
        const shownByHand = await read();
        await playlists.setAppState(db, exceptionsKey, '');
        filter.setFrenchContentOnlyFilter(false);
        const off = await read();
        filter.setFrenchContentOnlyFilter(true);
        await playlists.setAppState(db, heardKey, '');
        const cleared = await read();
        console.log(JSON.stringify({ before, heardOn, reloaded, renamed, shownByHand, off, cleared }));
        sqlite.close();
    `;
    const { before, heardOn, reloaded, renamed, shownByHand, off, cleared } =
        JSON.parse(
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
    const also = '2000000001 Aussi en français';

    expect(before.categories).toEqual(['1 VOD | Action']);
    expect(before.all).toEqual(['1 Synthetic Film One']);
    expect(before.search).toEqual(['Synthetic Film One']);

    // Heard: the dubbed title stays in its own shown category; the Dutch one
    // goes under « Aussi en français », first; the one Hugo's hidden
    // category holds stays hidden, and the one read in another language too.
    expect(heardOn.categories).toEqual([also, '1 VOD | Action']);
    expect(heardOn.all).toEqual([
        '1 EN - Synthetic Dubbed (MULTI)',
        '1 Synthetic Film One',
        '2000000001 NL - Synthetic Ghosts',
        '3 DE - Synthetic Tatort',
    ]);
    // The reads that leave out Hugo's hidden categories leave this one out too.
    const shown = [
        'EN - Synthetic Dubbed (MULTI)',
        'NL - Synthetic Ghosts',
        'Synthetic Film One',
    ];
    expect(heardOn.recent).toEqual(shown);
    // The account's search keeps them, as it does every title (unticked).
    const searched = [...shown, 'DE - Synthetic Tatort'].sort();
    expect(heardOn.search).toEqual(searched);
    expect(off.search).toContain('DE - Synthetic Tatort');
    // A restarted worker reads the same row.
    expect(reloaded).toEqual(heardOn);

    expect(renamed.categories).toEqual(['1 VOD | Action']);
    expect(renamed.all).toEqual([
        '1 EN - Synthetic Dubbed (MULTI)',
        '1 Synthetic Film One',
        '3 DE - Synthetic Tatort',
    ]);

    expect(shownByHand.categories).toEqual([
        '1 VOD | Action',
        '2 NL | Documentaire',
    ]);
    expect(shownByHand.all).toEqual([
        '1 EN - Synthetic Dubbed (MULTI)',
        '1 Synthetic Film One',
        '2 NL - Synthetic Ghosts',
        '2 NL - Synthetic Polder',
        '3 DE - Synthetic Tatort',
    ]);

    // Unticked: every category as it was, no « Aussi en français ».
    expect(off.categories).toEqual(['1 VOD | Action', '2 NL | Documentaire']);
    expect(off.all).toEqual([
        '1 EN - Synthetic Dubbed (MULTI)',
        '1 Synthetic Film One',
        '2 NL - Synthetic Ghosts',
        '2 NL - Synthetic Polder',
        '3 DE - Synthetic Tatort',
    ]);
    expect(cleared).toEqual(before);
});
