import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const moduleUrl = (path: string) =>
    pathToFileURL(resolve(process.cwd(), path)).href;

/**
 * Runs `body` in Electron as node (its better-sqlite3), on an in-memory
 * database with the app's tables and indexes and the worker's functions, one
 * synthetic Xtream source with a film and a series category; `body` prints
 * its JSON answer.
 */
function onWorkerDatabase(body: string): Record<string, unknown> {
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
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
        ]).run();
        ${body}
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

// S2-17 (Hugo, 28 Nov 2026 at 21:36: « Il faudrait corriger le fait que TMDB
// ne trouve pas ou n'arrive pas à identifier »), on a real SQLite database
// with the worker's functions: each candidate brings the provider's TMDB
// poster (it parts namesakes), and a miss written before the S2-17 matcher is
// asked again at once, while a newer miss keeps its 7 days and a match its 30.
it('gives the pass the provider poster and asks the older misses again once', () => {
    const out = onWorkerDatabase(`
        const TMDB = 'https://image.tmdb.org/t/p/w600_and_h900_bestv2/b0z3ViIC5AkbJoqxmTpqyjgmoJs.jpg';
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: 'FR - The Odyssey (2026)', type: 'movie', added: '1700000011', posterUrl: 'https://provider.example/odyssey.jpg' },
            { id: 12, categoryId: 1, xtreamId: 12, title: 'FR - The Odyssey (2026)', type: 'movie', added: '1700000010', posterUrl: TMDB },
            { id: 13, categoryId: 1, xtreamId: 13, title: 'FR - Dune (2021)', type: 'movie', added: '1700000009', posterUrl: 'https://provider.example/dune.jpg' },
            { id: 14, categoryId: 1, xtreamId: 14, title: 'FR - Old Miss (2020)', type: 'movie', added: '1700000008' },
            { id: 15, categoryId: 1, xtreamId: 15, title: 'FR - New Miss (2020)', type: 'movie', added: '1700000007' },
            { id: 16, categoryId: 1, xtreamId: 16, title: 'FR - Old Match (2020)', type: 'movie', added: '1700000006' },
            { id: 21, categoryId: 2, xtreamId: 21, title: 'The Ark', type: 'series', added: '1700000021', posterUrl: 'http://image.tmdb.org/t/p/w500/6pGiYwbSAscG6YyNzxTR6FNtLnO.jpg' },
        ]).run();
        const DAY = 24 * 60 * 60 * 1000;
        const MIN = 60 * 1000;
        const stale = Date.parse(titles.CARD_TITLE_MISSES_STALE_BEFORE);
        const out = { staleBefore: titles.CARD_TITLE_MISSES_STALE_BEFORE };
        out.first = await titles.getTmdbCardTitleCandidates(db, 'fr-FR', 10, stale + DAY);
        await titles.setTmdbCardTitles(db, 'fr-FR', [
            { title: 'FR - The Odyssey (2026)', type: 'movie', tmdbId: 1698863, name: null },
            { title: 'FR - Dune (2021)', type: 'movie', tmdbId: 438631, name: null },
            { title: 'FR - Old Miss (2020)', type: 'movie', tmdbId: null, name: null },
            { title: 'FR - New Miss (2020)', type: 'movie', tmdbId: null, name: null },
            { title: 'FR - Old Match (2020)', type: 'movie', tmdbId: 5, name: null },
            { title: 'The Ark', type: 'series', tmdbId: 47663, name: null },
        ]);
        const fetchedAt = (title, at) => sqlite.prepare("update tmdb_metadata set fetched_at = ? where lookup_key = ?").run(new Date(at).toISOString(), 'cardTitle:' + title);
        // The old matcher's miss and match, written one day before the S2-17 one; a miss of the new one, a minute after.
        fetchedAt('FR - Old Miss (2020)', stale - DAY);
        fetchedAt('FR - Old Match (2020)', stale - DAY);
        fetchedAt('FR - New Miss (2020)', stale + MIN);
        for (const title of ['FR - The Odyssey (2026)', 'FR - Dune (2021)', 'The Ark']) fetchedAt(title, stale + MIN);
        const ask = async (now) => (await titles.getTmdbCardTitleCandidates(db, 'fr-FR', 10, now)).map((c) => c.title);
        out.dayAfter = await ask(stale + DAY);
        out.eightDaysAfter = await ask(stale + 8 * DAY + 2 * MIN);
        console.log(JSON.stringify(out));
    `);

    expect(Number.isNaN(Date.parse(out['staleBefore'] as string))).toBe(false);
    // S2-17-hq, -ligature, -sigle, 3B-TITRES-TMDB (every poster, the English
    // search; its code done at 09:15 UTC on 3 Dec 2026), then 3B-P1P2-RECHERCHE
    // (the part mark left out of the search; its code done at 04:28 UTC on
    // 4 Dec 2026): the misses of the matcher before them are asked again too.
    expect(Date.parse(out['staleBefore'] as string)).toBeGreaterThanOrEqual(
        Date.parse('2026-12-04T04:28:00.000Z')
    );
    // The TMDB poster of any of the title's rows, whatever the row order;
    // none at all (not a null) when the provider has only its own.
    expect(out['first']).toEqual([
        {
            title: 'The Ark',
            type: 'series',
            providerPoster:
                'http://image.tmdb.org/t/p/w500/6pGiYwbSAscG6YyNzxTR6FNtLnO.jpg',
        },
        {
            title: 'FR - The Odyssey (2026)',
            type: 'movie',
            providerPoster:
                'https://image.tmdb.org/t/p/w600_and_h900_bestv2/b0z3ViIC5AkbJoqxmTpqyjgmoJs.jpg',
        },
        { title: 'FR - Dune (2021)', type: 'movie' },
        { title: 'FR - Old Miss (2020)', type: 'movie' },
        { title: 'FR - New Miss (2020)', type: 'movie' },
        { title: 'FR - Old Match (2020)', type: 'movie' },
    ]);
    // Only the old matcher's miss is asked again before its 7 days; its match
    // keeps its 30, the new miss its 7. C419 B (3R-RECHERCHE-NOM-FR-FICHE-F5):
    // but a match of this year or the last left without a name — « The
    // Odyssey (2026) » — is asked again after 3 days, not 30.
    expect(out['dayAfter']).toEqual(['FR - Old Miss (2020)']);
    expect(out['eightDaysAfter']).toEqual([
        'FR - The Odyssey (2026)',
        'FR - Old Miss (2020)',
        'FR - New Miss (2020)',
    ]);
});

// S2-17-garde (Hugo, 28 Nov 2026 at 21:36: « Il faudrait voir si ça ajoute
// pas des temps de réponse »), the cause's lock: the batch is cut without
// reading a single poster (on a copy of Hugo's profile, testing every row's
// took that query from 270 to 343 ms, 29 Nov 2026), and the batch's posters
// come from the title index, out of the same shown rows only.
it('reads the batch posters through the title index, from the shown rows only', () => {
    const out = onWorkerDatabase(`
        db.insert(schema.categories).values([
            { id: 3, playlistId: 'synthetic-x', xtreamId: 103, name: 'VOD | Cachée', type: 'movies', hidden: true },
        ]).run();
        const TMDB = (file) => 'https://image.tmdb.org/t/p/w500/' + file + '.jpg';
        db.insert(schema.content).values([
            { id: 31, categoryId: 1, xtreamId: 31, title: 'FR - Shown (2024)', type: 'movie', added: '1700000031', posterUrl: TMDB('shown') },
            { id: 32, categoryId: 1, xtreamId: 32, title: 'FR - Twice (2024)', type: 'movie', added: '1700000030', posterUrl: 'https://provider.example/twice.jpg' },
            // The same name in a category hidden by hand: its poster is not the shown film's.
            { id: 33, categoryId: 3, xtreamId: 33, title: 'FR - Twice (2024)', type: 'movie', added: '1700000029', posterUrl: TMDB('hidden') },
            // A name the batch leaves out (limit 2): its poster is never read.
            { id: 34, categoryId: 1, xtreamId: 34, title: 'FR - Later (2024)', type: 'movie', added: '1700000001', posterUrl: TMDB('later') },
        ]).run();
        const asked = [];
        const spy = new Proxy(db, {
            get(target, key) {
                if (key !== 'all') return Reflect.get(target, key);
                return async (query) => { asked.push(db.dialect.sqlToQuery(query)); return target.all(query); };
            },
        });
        const out = {};
        out.batch = await titles.getTmdbCardTitleCandidates(spy, 'fr-FR', 2, Date.parse('2026-12-01T00:00:00.000Z'));
        out.queries = asked.length;
        out.batchSql = asked[0].sql;
        out.posterParams = asked[1]?.params ?? null;
        out.posterPlan = asked[1] ? sqlite.prepare('EXPLAIN QUERY PLAN ' + asked[1].sql).all(...asked[1].params).map((row) => row.detail) : [];
        asked.length = 0;
        out.emptyBatch = await titles.getTmdbCardTitleCandidates(spy, 'fr-FR', 0, Date.parse('2026-12-01T00:00:00.000Z'));
        out.emptyQueries = asked.length;
        console.log(JSON.stringify(out));
    `);

    expect(out['batch']).toEqual([
        {
            title: 'FR - Shown (2024)',
            type: 'movie',
            providerPoster: 'https://image.tmdb.org/t/p/w500/shown.jpg',
        },
        { title: 'FR - Twice (2024)', type: 'movie' },
    ]);
    expect(out['queries']).toBe(2);
    expect(out['batchSql']).not.toContain('poster_url');
    expect(out['posterParams']).toContain(
        JSON.stringify(['FR - Shown (2024)', 'FR - Twice (2024)'])
    );
    expect(out['posterPlan']).toEqual(
        expect.arrayContaining([
            expect.stringContaining('USING INDEX idx_content_title'),
        ])
    );
    expect(out['posterPlan']).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/SCAN c\b/)])
    );
    // An empty batch asks nothing more.
    expect(out['emptyBatch']).toEqual([]);
    expect(out['emptyQueries']).toBe(1);
});
