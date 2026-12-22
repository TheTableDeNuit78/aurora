import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Window 5, 30 Nov 2026: with the search across every account gone (R3,
// C215 a), the account's search is the only one left, and its LIKE folds
// only ASCII case: "amelie" never reached "Amélie". Each word of 3 letters or
// more now also goes through the trigram FTS index, which folds accents —
// on a real SQLite database, with the account, the ticked types, the hidden
// categories and « français seulement » still applied, each title once.
it('finds an accented title typed without its accents, with every filter kept, on SQLite', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        const content = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        // As the app opens its database (connection.ts): the title index is
        // rebuilt with the accent-folding tokenizer.
        const folded = hooks.upgradeContentTitleFtsTokenizer(sqlite);
        filter.registerContentLanguageFunctions(sqlite);
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([
            { id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream' },
            { id: 'synthetic-y', name: 'Other Source', type: 'xtream' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-x', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 2, playlistId: 'synthetic-x', xtreamId: 102, name: 'DE | Action', type: 'movies' },
            { id: 3, playlistId: 'synthetic-x', xtreamId: 103, name: 'FR | Hidden', type: 'movies', hidden: true },
            { id: 4, playlistId: 'synthetic-x', xtreamId: 104, name: 'FR | Séries', type: 'series' },
            { id: 5, playlistId: 'synthetic-y', xtreamId: 105, name: 'FR | Films', type: 'movies' },
        ]).run();
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: 'Le Fabuleux Destin d’Amélie Poulain', type: 'movie', added: '1700000011' },
            { id: 12, categoryId: 2, xtreamId: 12, title: 'Amélie (DE)', type: 'movie', added: '1700000012' },
            { id: 13, categoryId: 3, xtreamId: 13, title: 'Amélie Hidden', type: 'movie', added: '1700000013' },
            { id: 14, categoryId: 4, xtreamId: 14, title: 'Amélie la série', type: 'series', added: '1700000014' },
            { id: 15, categoryId: 5, xtreamId: 15, title: 'Amélie Other Account', type: 'movie', added: '1700000015' },
            { id: 16, categoryId: 1, xtreamId: 16, title: 'Café de Flore', type: 'movie', added: '1700000016' },
            { id: 17, categoryId: 1, xtreamId: 17, title: 'Amelie Plain', type: 'movie', added: '1700000017' },
        ]).run();
        const search = async (term, types = ['movie'], excludeHidden = false) =>
            (await content.searchContent(db, 'synthetic-x', term, types, excludeHidden)).map((row) => row.title ?? row.name);
        const read = async () => ({
            bare: await search('amelie'),
            accented: await search('Amélie'),
            upper: await search('AMELIE'),
            twoWords: await search('amelie poulain'),
            cafe: await search('cafe de flore'),
            withSeries: await search('amelie', ['movie', 'series']),
            noHidden: await search('amelie', ['movie'], true),
        });
        const off = await read();
        filter.setFrenchContentOnlyFilter(true);
        const on = await read();
        filter.setFrenchContentOnlyFilter(false);
        // Without the FTS table, the same search on LIKE alone (a database
        // that cannot read it): the accented spelling still finds.
        sqlite.exec('DROP TABLE content_title_fts');
        const scan = { bare: await search('amelie'), accented: await search('Amélie') };
        console.log(JSON.stringify({ folded, off, on, scan }));
        sqlite.close();
    `;
    const { folded, off, on, scan } = JSON.parse(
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
    const sorted = (titles: string[]) => [...titles].sort();
    const moviesHere = [
        'Amelie Plain',
        'Amélie (DE)',
        'Amélie Hidden',
        'Le Fabuleux Destin d’Amélie Poulain',
    ];

    expect(folded).toBe(true);
    // Typed without accents, in any case: the same titles as with them.
    expect(sorted(off.bare)).toEqual(moviesHere);
    expect(sorted(off.accented)).toEqual(moviesHere);
    expect(sorted(off.upper)).toEqual(moviesHere);
    // Each title once, though both arms reach "Amélie" typed with its accents.
    expect(new Set(off.accented).size).toBe(off.accented.length);
    expect(new Set(off.bare).size).toBe(off.bare.length);
    // Every word still required; a 2-letter word ("de") stays on LIKE.
    expect(off.twoWords).toEqual(['Le Fabuleux Destin d’Amélie Poulain']);
    expect(off.cafe).toEqual(['Café de Flore']);
    // The ticked types, the hidden categories, this account only.
    expect(sorted(off.withSeries)).toEqual(
        sorted([...moviesHere, 'Amélie la série'])
    );
    expect(sorted(off.noHidden)).toEqual(
        moviesHere.filter((title) => title !== 'Amélie Hidden')
    );
    expect(off.bare).not.toContain('Amélie Other Account');
    // « Français seulement »: the German category stays out on the FTS arm too.
    expect(sorted(on.bare)).toEqual(
        moviesHere.filter((title) => title !== 'Amélie (DE)')
    );
    expect(sorted(on.accented)).toEqual(sorted(on.bare));
    // Without the FTS table: LIKE alone, the accented spelling still finds
    // every accented title (the bare one only reaches its own spelling).
    expect(sorted(scan.accented)).toEqual(moviesHere);
    expect(scan.bare).toEqual(['Amelie Plain']);
});
