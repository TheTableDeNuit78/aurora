import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// 3R-TEL-ACCUEIL-NOUVEAUTES-F5 (Hugo, 10 Dec 2026 at 14:52): the phone's
// « Nouveaux films » / « Nouvelles séries » are the PC's Home's own reads,
// « French only » ticked or not as the phone asks, whatever the PC's box —
// which stays as it was, for the PC's own screens.
it('reads the newest titles under the rule asked, whatever the PC box, on SQLite', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        const content = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content.operations.ts'))});
        const phone = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/phone-catalog.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        filter.registerContentLanguageFunctions(sqlite);
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([
            { id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream' },
            { id: 'synthetic-s', name: 'Synthetic Portal', type: 'stalker' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-x', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 2, playlistId: 'synthetic-x', xtreamId: 102, name: 'DE | Action', type: 'movies' },
            { id: 3, playlistId: 'synthetic-x', xtreamId: 103, name: 'FR | Séries', type: 'series' },
            { id: 4, playlistId: 'synthetic-x', xtreamId: 104, name: 'FR | Cachée', type: 'movies', hidden: true },
            { id: 5, playlistId: 'synthetic-s', xtreamId: 105, name: 'FR | Portail', type: 'movies' },
        ]).run();
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: 'FR - Synthetic Film One', type: 'movie', added: '1700000011', backdropUrl: 'http://synthetic.invalid/11.jpg' },
            { id: 12, categoryId: 2, xtreamId: 12, title: 'Synthetic Film Two', type: 'movie', added: '1700000012' },
            { id: 13, categoryId: 1, xtreamId: 13, title: 'DE - Synthetic Film Three', type: 'movie', added: '1700000013' },
            { id: 14, categoryId: 4, xtreamId: 14, title: 'FR - Synthetic Hidden', type: 'movie', added: '1700000014' },
            { id: 15, categoryId: 5, xtreamId: 15, title: 'FR - Synthetic Portal', type: 'movie', added: '1700000015' },
            { id: 16, categoryId: 1, xtreamId: 16, title: 'FR - Synthetic Undated', type: 'movie', added: '' },
            { id: 17, categoryId: 1, xtreamId: 17, title: 'FR - Synthetic Future', type: 'movie', added: '4102444800' },
            { id: 18, categoryId: 1, xtreamId: 18, title: 'DE - Synthetic Film Four', type: 'movie', added: '1700000013' },
            { id: 21, categoryId: 3, xtreamId: 21, title: 'Synthetic Series One', type: 'series', added: '1700000021' },
            { id: 22, categoryId: 1, xtreamId: 22, title: 'EN - Synthetic Series Two', type: 'series', added: '1700000022' },
        ]).run();
        const titles = (rows) => rows.map((row) => row.title);
        const read = async () => ({
            vodFr: titles(await phone.getPhoneRecentlyAdded(db, 'vod', 10, true)),
            vodAll: titles(await phone.getPhoneRecentlyAdded(db, 'vod', 10, false)),
            seriesFr: titles(await phone.getPhoneRecentlyAdded(db, 'series', 10, true)),
            seriesAll: titles(await phone.getPhoneRecentlyAdded(db, 'series', 10, false)),
            limited: titles(await phone.getPhoneRecentlyAdded(db, 'vod', 1, false)),
            box: filter.isFrenchContentOnlyFilterActive(),
            // The PC's own Home, under its own box, read right after.
            pc: titles(await content.getGlobalRecentlyAdded(db, 'vod', 10, 'xtream')),
        });
        const boxOff = await read();
        filter.setFrenchContentOnlyFilter(true);
        const boxOn = await read();
        const row = (await phone.getPhoneRecentlyAdded(db, 'vod', 10, true))[0];
        console.log(JSON.stringify({ boxOff, boxOn, row }));
        sqlite.close();
    `;
    const { boxOff, boxOn, row } = JSON.parse(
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
    // Newest first, and of one same second the last written first (the phone
    // without a PC keeps this order: `provider-recent`); never a hidden
    // category, an undated or future title, nor a Stalker portal's.
    const vodAll = [
        'DE - Synthetic Film Four',
        'DE - Synthetic Film Three',
        'Synthetic Film Two',
        'FR - Synthetic Film One',
    ];
    const vodFr = ['FR - Synthetic Film One'];
    for (const [box, read] of [
        [false, boxOff],
        [true, boxOn],
    ] as const) {
        expect(read.vodFr).toEqual(vodFr);
        expect(read.vodAll).toEqual(vodAll);
        expect(read.seriesFr).toEqual(['Synthetic Series One']);
        expect(read.seriesAll).toEqual([
            'EN - Synthetic Series Two',
            'Synthetic Series One',
        ]);
        expect(read.limited).toEqual([vodAll[0]]);
        // The PC's box is left as it was, and its Home reads under it.
        expect(read.box).toBe(box);
        expect(read.pc).toEqual(box ? vodFr : vodAll);
    }
    // The row the phone needs to show and open it, its wide image included.
    expect(row).toMatchObject({
        playlist_id: 'synthetic-x',
        playlist_name: 'Synthetic Source',
        xtream_id: 11,
        type: 'movie',
        added_at: '1700000011',
        backdrop_url: 'http://synthetic.invalid/11.jpg',
    });
});
