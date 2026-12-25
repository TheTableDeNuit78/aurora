import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const moduleUrl = (path: string) =>
    pathToFileURL(resolve(process.cwd(), path)).href;

/** A real in-memory base; `sent` holds each query asked of it. */
const SETUP = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { titlesToldApartByCountry } = await import(${JSON.stringify(moduleUrl('libs/shared/interfaces/src/lib/content-title-display.util.ts'))});
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const { titlesToldApartByCountryInPlaylist } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/title-countries.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const sent = [];
        const db = drizzle(sqlite, { schema, logger: { logQuery: (query, params) => sent.push([query, params]) } });
`;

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

// D798 (21 Nov 2026): the home page's cards compare a title with its own
// account's films or series, as the Films and Series grids list them — never
// with another account's, never with its channels, never with a type the
// account does not import.
it('reads, per type, the titles of one account that a closing country tells apart', () => {
    const results = runInElectron(`${SETUP}
        db.insert(schema.playlists).values([
            { id: 'synthetic-a', name: 'Synthetic Source A', type: 'xtream' },
            { id: 'synthetic-b', name: 'Synthetic Source B', type: 'xtream' },
            { id: 'synthetic-films', name: 'Films only', type: 'xtream', payload: JSON.stringify({ xtreamContentTypes: ['movie'] }) },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-a', xtreamId: 1, name: 'Films', type: 'movies' },
            { id: 2, playlistId: 'synthetic-a', xtreamId: 2, name: 'Series', type: 'series' },
            { id: 3, playlistId: 'synthetic-a', xtreamId: 3, name: 'Live', type: 'live' },
            { id: 4, playlistId: 'synthetic-b', xtreamId: 1, name: 'Films B', type: 'movies' },
            { id: 5, playlistId: 'synthetic-films', xtreamId: 1, name: 'Series', type: 'series' },
        ]).run();
        const films = ['FR - Love Island (US) (2019)', 'FR - Love Island (GB) (2019)', 'FR - Wild Cards (CA) (2024)'];
        const series = ['FR - Shameless (US)', 'FR - Shameless', 'FR - Ghosts (GB)'];
        db.insert(schema.content).values([
            ...films.map((title, i) => ({ categoryId: 1, xtreamId: 10 + i, title, type: 'movie' })),
            ...series.map((title, i) => ({ categoryId: 2, xtreamId: 20 + i, title, type: 'series' })),
            { categoryId: 3, xtreamId: 30, title: 'FR - Ghosts (US)', type: 'live' },
            { categoryId: 4, xtreamId: 10, title: 'FR - Wild Cards (US) (2024)', type: 'movie' },
            { categoryId: 5, xtreamId: 40, title: 'FR - Shameless (US)', type: 'series' },
            { categoryId: 5, xtreamId: 41, title: 'FR - Shameless', type: 'series' },
        ]).run();
        // #7: one category a page here; between two, another read runs.
        const between = [];
        const pause = async () => {
            between.push(sqlite.prepare('SELECT count(*) AS n FROM content').get().n);
        };
        const paged = await titlesToldApartByCountryInPlaylist(db, 'synthetic-a', 1, pause);
        console.log(JSON.stringify({
            paged,
            between,
            a: await titlesToldApartByCountryInPlaylist(db, 'synthetic-a'),
            b: await titlesToldApartByCountryInPlaylist(db, 'synthetic-b'),
            filmsOnly: await titlesToldApartByCountryInPlaylist(db, 'synthetic-films'),
            none: await titlesToldApartByCountryInPlaylist(db, 'synthetic-none'),
            expected: {
                movie: [...titlesToldApartByCountry(films)],
                series: [...titlesToldApartByCountry(series)],
            },
        }));
        sqlite.close();
    `);

    // « Love Island » and « Shameless » only: « Wild Cards (CA) » is alone of
    // its name in its account, and « Ghosts (US) » is a channel.
    expect(results.expected.movie).toHaveLength(1);
    expect(results.expected.series).toHaveLength(1);
    expect(results.a).toEqual(results.expected);
    // Another account's « Wild Cards (US) » tells nothing apart in this one.
    expect(results.b).toEqual({ movie: [], series: [] });
    // An account that does not import its series compares none of them.
    expect(results.filmsOnly).toEqual({ movie: [], series: [] });
    expect(results.none).toEqual({ movie: [], series: [] });
    // #7 (21 Dec 2026): read at once, the account held the worker's only
    // thread 218 to 231 ms at launch, and the favorites, then the newest
    // titles the showcase waits for, waited behind it. Read in pages, the
    // worker answers another read between two — its three categories, three
    // pages, two pauses — and the keys are the same.
    expect(results.between).toEqual([10, 10]);
    expect(results.paged).toEqual(results.expected);
});

// 5-ACCUEIL-PAYS-DES-TITRES-TOUT-LE-CATALOGUE-F6: every category was read, the
// filter dropping the titles of the others one by one (412 ms at the launch).
// The titles heard are found by their number: beside a bare type or account,
// SQLite reads every film of theirs again (5-VERROUS-CHEMIN-DES-ENTENDUS-F1).
it('with French content only, reads the categories shown and the titles heard in French, never the other categories', () => {
    const results = runInElectron(`${SETUP}
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        filter.registerContentLanguageFunctions(sqlite);
        db.insert(schema.playlists).values([{ id: 'synthetic-fr', name: 'Synthetic Source', type: 'xtream' }]).run();
        db.insert(schema.categories).values([
            { id: 101, playlistId: 'synthetic-fr', xtreamId: 1, name: 'FR | FILMS', type: 'movies' },
            { id: 102, playlistId: 'synthetic-fr', xtreamId: 2, name: 'DE | FILME', type: 'movies' },
            { id: 103, playlistId: 'synthetic-fr', xtreamId: 3, name: 'EN | MOVIES', type: 'movies' },
        ]).run();
        const shown = ['FR - Love Island (US) (2019)', 'FR - Love Island (GB) (2019)'];
        const foreign = ['DE - Wild Cards (US) (2024)', 'DE - Wild Cards (CA) (2024)'];
        const heard = ['EN - Big Night (US) (2018)', 'EN - Big Night (GB) (2018)'];
        const unheard = ['EN - Late Night (US) (2017)', 'EN - Late Night (GB) (2017)'];
        const films = (categoryId, from, titles) => titles.map((title, i) => ({ categoryId, xtreamId: from + i, title, type: 'movie' }));
        db.insert(schema.content).values([
            ...films(101, 10, shown),
            ...films(102, 20, foreign),
            ...films(103, 30, heard),
            ...films(103, 40, unheard),
        ]).run();
        filter.setFrenchContentOnlyFilter(true);
        filter.noteHeardFrenchWrite('aurora:heard-french:synthetic-fr', JSON.stringify(
            Object.fromEntries([
                ...heard.map((n, i) => ['movie:' + (30 + i), { f: true, v: 'french', n, t: 1 }]),
                // Heard, then gone from the account: SQLite weighs its way by how many numbers it is given.
                ...Array.from({ length: 20 }, (_, i) => ['movie:' + (900 + i), { f: true, v: 'french', n: 'Synthetic Gone', t: 1 }]),
            ])
        ));
        sent.length = 0;
        const { movie, series } = await titlesToldApartByCountryInPlaylist(db, 'synthetic-fr');
        const reads = sent.filter(([query]) => query.includes('"title"'));
        const params = reads.flatMap(([, given]) => given);
        const ways = reads.map(([query, given]) => sqlite.prepare('EXPLAIN QUERY PLAN ' + query).all(...given)
            .map((step) => step.detail).find((detail) => /^(SEARCH|SCAN) content\\b/.test(detail)));
        console.log(JSON.stringify({
            movie: [...movie].sort(),
            series: [...series],
            expected: [...titlesToldApartByCountry([...shown, ...heard])].sort(),
            categoriesRead: params.filter((id) => [101, 102, 103].includes(id)),
            ways,
        }));
        sqlite.close();
    `);

    expect(results.expected).toHaveLength(2);
    expect(results.movie).toEqual(results.expected);
    expect(results.series).toEqual([]);
    expect(results.categoriesRead).toEqual([101]);
    expect(results.ways).toEqual([
        expect.stringContaining('(category_id=?'),
        'SEARCH content USING INDEX idx_content_xtream (xtream_id=?)',
    ]);
});
