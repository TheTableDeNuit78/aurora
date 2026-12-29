import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// 3R-DIRECT-FR-TOUJOURS-F5 and 3R-FILMS-SERIES-FR-TOUT-F5 (Hugo, 8 Dec 2026 at
// 14:35: « direct peut importe si la case est coche ou non j'ai limpression
// quil y a que du fracnais » ; 14:50: « pour film et serie la case francais
// coche j'ai quand même tout les langues »): the catalog the PC sends the
// phone no longer depends on the PC's box — every row, each marked by the
// PC's rule (shown by hand, heard in French, « Aussi en français »), on a
// real SQLite database with the worker's functions.
it('gives the phone every row, marked by « French only », whatever the PC’s box', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        const phone = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/phone-catalog.operations.ts'))});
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
            { id: 4, playlistId: 'synthetic-x', xtreamId: 104, name: 'IT | Commedia', type: 'movies' },
            { id: 5, playlistId: 'synthetic-x', xtreamId: 201, name: 'EU | FRANCE', type: 'live' },
            { id: 6, playlistId: 'synthetic-x', xtreamId: 202, name: 'DE | SPORT', type: 'live' },
        ]).run();
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: 'Synthetic Film One', type: 'movie', added: '1700000011' },
            { id: 12, categoryId: 1, xtreamId: 12, title: 'EN - Synthetic Dubbed', type: 'movie', added: '1700000012' },
            { id: 13, categoryId: 2, xtreamId: 13, title: 'NL - Synthetic Ghosts', type: 'movie', added: '1700000013' },
            { id: 14, categoryId: 2, xtreamId: 14, title: 'NL - Synthetic Polder', type: 'movie', added: '1700000014' },
            { id: 15, categoryId: 3, xtreamId: 15, title: 'DE - Synthetic Tatort', type: 'movie', added: '1700000015' },
            { id: 16, categoryId: 4, xtreamId: 16, title: 'IT - Synthetic Roma', type: 'movie', added: '1700000016' },
            { id: 21, categoryId: 5, xtreamId: 21, title: 'FR: Synthetic Info', type: 'live', added: '1700000021' },
            { id: 22, categoryId: 6, xtreamId: 22, title: 'DE: Synthetic Sport', type: 'live', added: '1700000022' },
        ]).run();
        await playlists.setAppState(db, 'aurora:heard-french:synthetic-x', JSON.stringify({
            'movie:13': { f: true, v: 'french', n: 'NL - Synthetic Ghosts', t: 5 },
        }));
        await playlists.setAppState(db, 'xtream-category-language-exceptions:synthetic-x', JSON.stringify({
            version: 1, categories: [{ categoryType: 'movies', xtreamId: 104 }],
        }));
        const read = async () => ({
            // \`hidden\` a true boolean (drizzle's boolean mode), never SQLite's 1:
            // the phone reads only \`true\` (\`isHiddenRow\`).
            categories: (await phone.getPhoneCatalogCategories(db, 'synthetic-x', 'movies')).map((c) => c.fr + ' ' + c.id + ' ' + c.name + (c.hidden === true ? ' (cachée)' : c.hidden === false ? '' : ' hidden=' + JSON.stringify(c.hidden))),
            movies: (await phone.getPhoneCatalogContent(db, 'synthetic-x', 'movie')).map((r) => r.fr + ' ' + r.category_id + ' ' + r.title),
            live: (await phone.getPhoneCatalogContent(db, 'synthetic-x', 'live')).map((r) => r.fr + ' ' + r.category_id + ' ' + r.title),
            liveCategories: (await phone.getPhoneCatalogCategories(db, 'synthetic-x', 'live')).map((c) => c.fr + ' ' + c.name),
        });
        // Unticked first, as on a PC whose box is off from its start: the
        // shown-by-hand categories and the heard titles load all the same.
        filter.setFrenchContentOnlyFilter(false);
        const unticked = await read();
        const pcScreensUnticked = (await content.getContent(db, 'synthetic-x', 'movie')).map((r) => r.title).sort();
        const boxAfterUnticked = filter.isFrenchContentOnlyFilterActive();
        filter.setFrenchContentOnlyFilter(true);
        const ticked = await read();
        const pcScreensTicked = (await content.getContent(db, 'synthetic-x', 'movie')).map((r) => r.title).sort();
        const boxAfterTicked = filter.isFrenchContentOnlyFilterActive();
        // What the worker answers (5-CATALOGUE-TELEPHONE-BLOQUE-MOTEUR-F5): the same rows, as text.
        const textOf = async (type) => JSON.parse(Buffer.concat((await phone.getPhoneCatalogText(db, 'synthetic-x', type)).parts).toString());
        const same = async (type, categoryType) => {
            const text = await textOf(type);
            const rows = { categories: await phone.getPhoneCatalogCategories(db, 'synthetic-x', categoryType), items: await phone.getPhoneCatalogContent(db, 'synthetic-x', type) };
            return text.type === type && text.count === rows.items.length && text.count > 0 && JSON.stringify([text.categories, text.items]) === JSON.stringify([rows.categories, rows.items]);
        };
        const asText = { movie: await same('movie', 'movies'), live: await same('live', 'live') };
        console.log(JSON.stringify({ asText, ticked, unticked, pcScreensTicked, pcScreensUnticked, boxAfterTicked, boxAfterUnticked }));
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

    expect(out.asText).toEqual({ movie: true, live: true });
    // The PC's box changes nothing the phone receives.
    expect(out.unticked).toEqual(out.ticked);
    // Nor does the read leave the PC's box changed.
    expect(out.boxAfterTicked).toBe(true);
    expect(out.boxAfterUnticked).toBe(false);

    // « Aussi en français » first, only with the box ticked (2); the Dutch
    // category hidden (0), the Italian one shown by hand (1); Hugo's own
    // hidden category sent marked, for the phone's « Gérer les catégories »
    // (3R-TEL-CATEGORIES-GERER-F5) — the phone lists neither it nor its titles.
    expect(out.ticked.categories).toEqual([
        '2 2000000001 Aussi en français',
        '1 1 VOD | Action',
        '0 2 NL | Documentaire',
        '0 3 DE | Krimi (cachée)',
        '1 4 IT | Commedia',
    ]);
    // Every row, newest first, in its own category: the heard Dutch title
    // goes under « Aussi en français » with the box (2), the other Dutch one
    // and the English-tagged one are hidden (0), the one of the category
    // shown by hand stays (1).
    expect(out.ticked.movies).toEqual([
        '1 4 IT - Synthetic Roma',
        '0 3 DE - Synthetic Tatort',
        '0 2 NL - Synthetic Polder',
        '2 2 NL - Synthetic Ghosts',
        '0 1 EN - Synthetic Dubbed',
        '1 1 Synthetic Film One',
    ]);
    expect(out.ticked.liveCategories).toEqual([
        '1 EU | FRANCE',
        '0 DE | SPORT',
    ]);
    expect(out.ticked.live).toEqual([
        '1 5 FR: Synthetic Info',
        '0 6 DE: Synthetic Sport',
    ]);

    // The PC's own screens still follow its box.
    expect(out.pcScreensTicked).toEqual([
        'IT - Synthetic Roma',
        'NL - Synthetic Ghosts',
        'Synthetic Film One',
    ]);
    expect(out.pcScreensUnticked).toEqual([
        'DE - Synthetic Tatort',
        'EN - Synthetic Dubbed',
        'IT - Synthetic Roma',
        'NL - Synthetic Ghosts',
        'NL - Synthetic Polder',
        'Synthetic Film One',
    ]);
});
