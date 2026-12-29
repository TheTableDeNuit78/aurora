import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const moduleUrl = (path: string) =>
    pathToFileURL(resolve(process.cwd(), path)).href;

/** The script's JSON, run in Electron's Node (its better-sqlite3 build). */
function runInElectron(script: string) {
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

// 3B-TITRES-TMDB-INVISIBLE (Hugo, 3 Dec 2026 at 13:57: « Je te donne mon go
// pour coder ta question 5 »): 2 of the 3 193 French names of his real base
// begin with an invisible U+200E (« FR - Battle of Oslo (2025) », « Laws of
// Man (2025) »). A card's name wears no direction mark, written now or before
// (cleaned on reading, no migration), and the search finds it like any other.
describe('a French name without its invisible direction marks', () => {
    interface Run {
        names: Array<[string, string]>;
        again: Array<[string, string]>;
        rows: Array<{
            media_type: string;
            lookup_key: string;
            tmdb_id: number | null;
            payload: string | null;
            fetched_at: string;
        }>;
        posters: unknown[];
        bataille: string[];
        justiciers: string[];
        search: string[];
        namesakes: Array<[string, string]>;
        plans: string[][];
        near: string[][];
        widerReads: string[];
    }
    let out: Run;

    beforeAll(() => {
        out = runInElectron(`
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
        ]).run();
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: 'FR - Battle of Oslo (2025)', type: 'movie', added: '1700000011' },
            { id: 12, categoryId: 1, xtreamId: 12, title: 'Laws of Man (2025)', type: 'movie', added: '1700000012' },
        ]).run();
        // Written before the change, as in Hugo's base: the marks stay on disk.
        const before = sqlite.prepare('insert into tmdb_metadata (media_type, lookup_key, language, tmdb_id, payload, fetched_at) values (?, ?, ?, ?, ?, ?)');
        before.run('movie', 'cardTitle:Laws of Man (2025)', 'fr-FR', 1300, "\\u200ELes Justiciers de l'Ombre", '2026-12-03T10:00:00.000Z');
        before.run('movie', 'cardTitle:FR - Synthetic Marks Before (2023)', 'fr-FR', 98, '\\u200E\\u200F', '2026-12-03T10:00:00.000Z');
        const verdicts = [
            { title: 'FR - Battle of Oslo (2025)', type: 'movie', tmdbId: 1200, name: '\\u200ELa Bataille d’Oslo', poster: '/oslo.jpg' },
            { title: 'FR - Synthetic Marks (2024)', type: 'movie', tmdbId: 99, name: '\\u200B\\u200E' },
            { title: 'FR - Synthetic Joiners (2022)', type: 'movie', tmdbId: 97, name: 'Mi\\u200Cnuit\\u200D' },
        ];
        await titles.setTmdbCardTitles(db, 'fr-FR', verdicts);
        const out = {};
        out.names = (await titles.getTmdbCardTitles(db, 'fr-FR')).sort();
        out.rows = sqlite.prepare('select media_type, lookup_key, tmdb_id, payload, fetched_at from tmdb_metadata order by lookup_key').all();
        out.posters = await titles.getTmdbCardPosters(db, 'fr-FR', [{ title: 'FR - Battle of Oslo (2025)', type: 'movie' }]);
        out.bataille = [...(await titles.providerTitlesNamedLike('la bataille')).keys()];
        out.justiciers = [...(await titles.providerTitlesNamedLike('les justiciers')).keys()];
        out.search = (await content.searchContent(db, 'synthetic-x', 'la bataille', ['movie'])).map((r) => r.title);
        await titles.setTmdbCardTitles(db, 'fr-FR', verdicts);
        out.again = (await titles.getTmdbCardTitles(db, 'fr-FR')).sort();
        before.run('tv', 'cardTitle:Laws of Man (2025)', 'fr-FR', 1301, 'La Loi des hommes', '2026-12-03T10:00:00.000Z');
        before.run('movie', 'cardTitle:Laws of Man (2025)', 'en-US', 1300, 'Laws of Man', '2026-12-03T10:00:00.000Z');
        const asked = [];
        const spy = new Proxy(db, {
            get(target, key) {
                if (key !== 'all') return Reflect.get(target, key);
                return async (query) => { asked.push(db.dialect.sqlToQuery(query)); return target.all(query); };
            },
        });
        out.namesakes = (await titles.getTmdbCardTitles(spy, 'fr-FR')).filter(([title]) => title === 'Laws of Man (2025)');
        out.plans = asked.map((query) => sqlite.prepare('EXPLAIN QUERY PLAN ' + query.sql).all(...query.params).map((row) => row.detail));
        // Idea 115: mistyped. This one also answers by the provider's name, « les » lacking there.
        db.insert(schema.content).values([{ id: 13, categoryId: 1, xtreamId: 13, title: 'Justiciers (2024)', type: 'movie', added: '1700000013' }]).run();
        await titles.setTmdbCardTitles(db, 'fr-FR', [{ title: 'Justiciers (2024)', type: 'movie', tmdbId: 1302, name: 'Les Justiciers' }]);
        let sent = [];
        const watched = drizzle(sqlite, { schema, logger: { logQuery: (query, params) => sent.push([query, params]) } });
        // How the titles are read, but by their number or their own name.
        const wideReads = () => sent.flatMap(([query, params]) => sqlite.prepare('EXPLAIN QUERY PLAN ' + query).all(...params))
            .map((row) => row.detail).filter((detail) => /^(SCAN|SEARCH) content\\b/.test(detail) && !/(rowid|title)=/.test(detail));
        const nearly = async (term, asks) => (await content.searchContent(watched, 'synthetic-x', term, ['movie'], false, undefined, asks)).map((row) => (row.nearMatch ? '~ ' : '') + row.title);
        await nearly('les justicires', false);
        const without = wideReads();
        sent = [];
        out.near = [await nearly('les justicires', true)];
        out.widerReads = wideReads().slice(without.length);
        out.near.push(await nearly('la batialle', true));
        console.log(JSON.stringify(out));
        sqlite.close();
    `);
    });

    it('1. writes TMDB’s name without its mark', () => {
        expect(out.names).toContainEqual([
            'FR - Battle of Oslo (2025)',
            'La Bataille d’Oslo',
        ]);
        expect(
            out.rows.find(
                (row) =>
                    row.lookup_key === 'cardTitle:FR - Battle of Oslo (2025)'
            )?.payload
        ).toBe('La Bataille d’Oslo');
    });

    it('2. reads a name written before without its mark, the base untouched', () => {
        expect(out.names).toContainEqual([
            'Laws of Man (2025)',
            "Les Justiciers de l'Ombre",
        ]);
        expect(
            out.rows.find(
                (row) => row.lookup_key === 'cardTitle:Laws of Man (2025)'
            )?.payload
        ).toBe("\u200ELes Justiciers de l'Ombre");
    });

    it('3. a name made only of marks is no name, its match kept', () => {
        const named = out.names.map(([title]) => title);
        expect(named).not.toContain('FR - Synthetic Marks (2024)');
        expect(named).not.toContain('FR - Synthetic Marks Before (2023)');
        expect(
            out.rows.find(
                (row) =>
                    row.lookup_key === 'cardTitle:FR - Synthetic Marks (2024)'
            )
        ).toMatchObject({ tmdb_id: 99, payload: null });
        // Every name read, exactly: no mark, no empty name; the joiners kept.
        expect(out.names).toEqual([
            ['FR - Battle of Oslo (2025)', 'La Bataille d’Oslo'],
            ['FR - Synthetic Joiners (2022)', 'Mi\u200Cnuit\u200D'],
            ['Laws of Man (2025)', "Les Justiciers de l'Ombre"],
        ]);
    });

    it('4. the search finds it by its French name', () => {
        expect(out.bataille).toContain('FR - Battle of Oslo (2025)');
        expect(out.justiciers).toContain('Laws of Man (2025)');
        expect(out.search).toEqual(['FR - Battle of Oslo (2025)']);
    });

    // Idea 115: « Une faute de frappe ne cache plus le film ».
    it('4 b. and by its French name mistyped, the nearest of its names kept, never reading the whole account', () => {
        expect(out.near).toEqual([
            ['~ Justiciers (2024)', '~ Laws of Man (2025)'],
            ['~ FR - Battle of Oslo (2025)'],
        ]);
        expect(out.widerReads).toEqual([]);
    });

    // 5-LANCEMENT-F4: the first read of every start, which Home waits behind:
    // never the whole table again (155,022 rows for 12,076 names on Hugo's).
    it('5. reads every name on their own index, a film’s after a series’', () => {
        expect(out.plans).toEqual([
            [
                'SEARCH tmdb_metadata USING COVERING INDEX tmdb_metadata_card_titles (language=?)',
            ],
        ]);
        expect(out.namesakes).toEqual([
            ['Laws of Man (2025)', 'La Loi des hommes'],
            ['Laws of Man (2025)', "Les Justiciers de l'Ombre"],
        ]);
    });

    it('keeps the poster, the match and the date; the same write twice reads the same', () => {
        expect(out.posters).toEqual([
            { path: '/oslo.jpg', askId: null, judged: true },
        ]);
        const oslo = out.rows.filter((row) =>
            row.lookup_key.endsWith(':FR - Battle of Oslo (2025)')
        );
        // C320 b: a match whose verdict says nothing of its original title
        // has its line all the same (none to search by), never asked for it.
        expect(oslo.map((row) => [row.lookup_key, row.tmdb_id])).toEqual([
            ['cardOriginal:FR - Battle of Oslo (2025)', 1200],
            ['cardPoster:FR - Battle of Oslo (2025)', 1200],
            ['cardTitle:FR - Battle of Oslo (2025)', 1200],
        ]);
        expect(oslo[0].payload).toBeNull();
        expect(oslo[1].payload).toBe('/oslo.jpg');
        expect(oslo[1].fetched_at).toBe(oslo[2].fetched_at);
        expect(oslo[0].fetched_at).toBe(oslo[2].fetched_at);
        expect(out.again).toEqual(out.names);
    });
});

// C144 a (Hugo, 25 Nov 2026 at 16:01: « tout les trucs dans RÉCEMMENT AJOUTER
// [FR] vont avec les titres francais » ; 16:22: « C144A »), on a real SQLite
// database with the worker's functions: the shown titles TMDB has not named
// yet, newest first; the verdicts written, read back, asked again once stale;
// and both searches find a title by its French name.
it('asks TMDB for the shown titles, keeps its French names, and searches by them', () => {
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
    const out = runInElectron(script);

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
