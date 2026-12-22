import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// C144 a (Hugo, 25 Nov 2026 at 16:01: « tout les trucs dans RÉCEMMENT AJOUTER
// [FR] vont avec les titres francais » ; 16:22: « C144A »), on a real SQLite
// database with the worker's functions: the shown titles TMDB has not named
// yet, newest first; the verdicts written, read back, asked again once stale;
// and both searches find a title by its French name.
it('asks TMDB for the shown titles, keeps its French names, and searches by them', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        const content = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content.operations.ts'))});
        const titles = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/tmdb-card-titles.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        filter.registerContentLanguageFunctions(sqlite);
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([{ id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream' }]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-x', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 2, playlistId: 'synthetic-x', xtreamId: 102, name: 'SERIES | Drame', type: 'series' },
            { id: 3, playlistId: 'synthetic-x', xtreamId: 103, name: 'VOD | Cachée', type: 'movies', hidden: true },
            { id: 4, playlistId: 'synthetic-x', xtreamId: 104, name: 'NL | Documentaire', type: 'movies' },
        ]).run();
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: 'FR - The Odyssey (2026)', type: 'movie', added: '1700000011' },
            { id: 12, categoryId: 1, xtreamId: 12, title: 'FR - Dune (2021)', type: 'movie', added: '1700000012' },
            { id: 13, categoryId: 1, xtreamId: 13, title: 'FR - Inconnu (2020)', type: 'movie', added: '1700000013' },
            { id: 14, categoryId: 1, xtreamId: 14, title: 'FR - Dune (2021)', type: 'movie', added: '1700000009' },
            { id: 15, categoryId: 3, xtreamId: 15, title: 'FR - Synthetic Hidden (2019)', type: 'movie', added: '1700000030' },
            { id: 16, categoryId: 4, xtreamId: 16, title: 'NL - Spookhuis (2018)', type: 'movie', added: '1700000040' },
            { id: 21, categoryId: 2, xtreamId: 21, title: 'The Bear', type: 'series', added: '1700000021' },
        ]).run();
        const DAY = 24 * 60 * 60 * 1000;
        const ask = async (now = Date.now()) => (await titles.getTmdbCardTitleCandidates(db, 'fr-FR', 10, now)).map((c) => c.type + ' ' + c.title);
        const search = async (term, types) => ({
            own: (await content.searchContent(db, 'synthetic-x', term, types)).map((r) => r.title),
        });
        const out = {};
        out.first = await ask();
        out.firstTwo = (await titles.getTmdbCardTitleCandidates(db, 'fr-FR', 2)).map((c) => c.title);
        filter.setFrenchContentOnlyFilter(true);
        out.frenchOnly = await ask();
        filter.setFrenchContentOnlyFilter(false);
        out.searchBefore = await search('Odyssée', ['movie']);
        out.saved = await titles.setTmdbCardTitles(db, 'fr-FR', [
            { title: 'FR - The Odyssey (2026)', type: 'movie', tmdbId: 11, name: "L'Odyssée" },
            { title: 'FR - Dune (2021)', type: 'movie', tmdbId: 438631, name: null },
            { title: 'FR - Inconnu (2020)', type: 'movie', tmdbId: null, name: null },
            { title: 'The Bear', type: 'series', tmdbId: 136315, name: 'The Bear : Sur le grill' },
            { title: 'NL - Spookhuis (2018)', type: 'movie', tmdbId: 77, name: '  ' },
        ]);
        out.names = (await titles.getTmdbCardTitles(db, 'fr-FR')).sort();
        out.otherLanguage = await titles.getTmdbCardTitles(db, 'en-US');
        // Verdicts of the current matcher, written after CARD_TITLE_MISSES_STALE_BEFORE whatever the clock of the run
        // (S2-17-sigle moved it on: run before it, this test saw its fresh miss asked again).
        const NOW = Math.max(Date.now(), Date.parse(titles.CARD_TITLE_MISSES_STALE_BEFORE) + 60 * 1000);
        sqlite.prepare('update tmdb_metadata set fetched_at = ?').run(new Date(NOW).toISOString());
        out.afterWrite = await ask(NOW);
        out.eightDays = await ask(NOW + 8 * DAY);
        out.monthLater = await ask(NOW + 31 * DAY);
        out.byFrench = await search('Odyssée', ['movie']);
        out.byFrenchFolded = await search('odyssee', ['movie']);
        out.byOwn = await search('Odyssey', ['movie']);
        out.seriesByFrench = await search('Sur le grill', ['series']);
        out.wrongType = await search('Odyssée', ['series']);
        await titles.setTmdbCardTitles(db, 'fr-FR', [
            { title: 'FR - The Odyssey (2026)', type: 'movie', tmdbId: 11, name: 'Le Retour d’Ulysse' },
        ]);
        out.renamedOld = await search('Odyssée', ['movie']);
        out.renamedNew = await search('Ulysse', ['movie']);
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

    // Shown titles only (not Hugo's hidden category), one per name and type,
    // the most recently added first.
    expect(out.first).toEqual([
        'movie NL - Spookhuis (2018)',
        'series The Bear',
        'movie FR - Inconnu (2020)',
        'movie FR - Dune (2021)',
        'movie FR - The Odyssey (2026)',
    ]);
    expect(out.firstTwo).toEqual(['NL - Spookhuis (2018)', 'The Bear']);
    // « Seulement le français » on: what Films and Séries no longer show is not asked.
    expect(out.frenchOnly).not.toContain('movie NL - Spookhuis (2018)');
    expect(out.frenchOnly).toContain('movie FR - The Odyssey (2026)');
    expect(out.searchBefore).toEqual({ own: [] });

    // Every verdict written, a found name or not; a blank name is no name.
    expect(out.saved).toEqual({ success: true, saved: 5 });
    expect(out.names).toEqual([
        ['FR - The Odyssey (2026)', "L'Odyssée"],
        ['The Bear', 'The Bear : Sur le grill'],
    ]);
    expect(out.otherLanguage).toEqual([]);
    // Fresh verdicts are not asked again; a miss after 7 days, a match after 30.
    expect(out.afterWrite).toEqual([]);
    expect(out.eightDays).toEqual(['movie FR - Inconnu (2020)']);
    expect(out.monthLater).toEqual(out.first);

    // The account's search finds it by its French name, accents or not, and
    // once (the search across every account left the app: R3, C215 a).
    const odyssey = { own: ['FR - The Odyssey (2026)'] };
    expect(out.byFrench).toEqual(odyssey);
    expect(out.byFrenchFolded).toEqual(odyssey);
    expect(out.byOwn).toEqual(odyssey);
    expect(out.seriesByFrench).toEqual({ own: ['The Bear'] });
    expect(out.wrongType).toEqual({ own: [] });
    // A new verdict replaces the old name at the next search.
    expect(out.renamedOld).toEqual({ own: [] });
    expect(out.renamedNew).toEqual(odyssey);
});
