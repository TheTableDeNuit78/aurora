import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    getTmdbCardProviderPosters,
    getTmdbCardTitlesOfMatch,
} from './tmdb-card-title-copies.operations';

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

// 3B-C204D-COPIES-SANS-NOM-F1 (C204 d; Hugo, C260 1: « son choix gardé, la
// carte et la fiche suivent »), on a real SQLite database with the worker's
// function: the provider's names TMDB left without a name to wear that the
// cards still show — read when a sheet's choice is saved, so these copies
// follow it at once too, not at their next pass.
describe('the shown copies TMDB left without a name (C204 d)', () => {
    interface Run {
        movies: string[];
        series: string[];
        more: string[];
        frenchOnly: string[];
        otherType: string[];
    }
    let out: Run;

    beforeAll(() => {
        out = runInElectron(`
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        const copies = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/tmdb-card-title-copies.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        filter.registerContentLanguageFunctions(sqlite);
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([
            { id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream' },
            { id: 'synthetic-y', name: 'Synthetic Other', type: 'xtream' },
            { id: 'synthetic-off', name: 'Synthetic Series Only', type: 'xtream', payload: JSON.stringify({ xtreamContentTypes: ['series'] }) },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-x', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 2, playlistId: 'synthetic-x', xtreamId: 102, name: 'SERIES | Drame', type: 'series' },
            { id: 3, playlistId: 'synthetic-x', xtreamId: 103, name: 'VOD | Cachée', type: 'movies', hidden: true },
            { id: 4, playlistId: 'synthetic-y', xtreamId: 201, name: 'VOD | Films', type: 'movies' },
            { id: 5, playlistId: 'synthetic-off', xtreamId: 301, name: 'VOD | Coupée', type: 'movies' },
            { id: 6, playlistId: 'synthetic-x', xtreamId: 104, name: 'NL | Documentaire', type: 'movies' },
        ]).run();
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: 'A (2026)', type: 'movie', added: '1700000011' },
            { id: 12, categoryId: 1, xtreamId: 12, title: 'B (2026)', type: 'movie', added: '1700000012' },
            { id: 13, categoryId: 2, xtreamId: 13, title: 'A (2026)', type: 'series', added: '1700000013' },
            { id: 14, categoryId: 1, xtreamId: 14, title: 'C (2026)', type: 'movie', added: '1700000014' },
            { id: 15, categoryId: 3, xtreamId: 15, title: 'D (2026)', type: 'movie', added: '1700000015' },
            { id: 17, categoryId: 1, xtreamId: 17, title: 'F (2026)', type: 'movie', added: '1700000017' },
            { id: 18, categoryId: 1, xtreamId: 18, title: 'G (2026)', type: 'movie', added: '1700000018' },
        ]).run();
        const judged = sqlite.prepare('insert into tmdb_metadata (media_type, lookup_key, language, tmdb_id, payload, fetched_at) values (?, ?, ?, ?, ?, ?)');
        const at = '2026-12-04T06:00:00.000Z';
        judged.run('movie', 'cardTitle:A (2026)', 'fr-FR', null, null, at); // (1) a miss, shown
        judged.run('movie', 'cardTitle:B (2026)', 'fr-FR', 21, 'Bé', at); // (2) a name worn
        judged.run('tv', 'cardTitle:A (2026)', 'fr-FR', null, null, at); // (3) a series' miss
        judged.run('movie', 'cardTitle:C (2026)', 'en-US', null, null, at); // (4) another language
        judged.run('movie', 'cardTitle:D (2026)', 'fr-FR', null, null, at); // (5) only in a hidden category
        judged.run('movie', 'cardTitle:E (2026)', 'fr-FR', null, null, at); // (6) no content row
        // (7) F (2026): shown, never judged.
        judged.run('movie', 'cardPoster:G (2026)', 'fr-FR', null, null, at); // (8) a poster's row only
        const out = {};
        out.movies = await copies.getTmdbCardTitlesUnnamed(db, 'fr-FR', 'movie');
        out.series = await copies.getTmdbCardTitlesUnnamed(db, 'fr-FR', 'series');
        // Then: a match whose name is the provider's own, A on a second account,
        // a catalog whose films are switched off, a Dutch title and a French one.
        db.insert(schema.content).values([
            { id: 19, categoryId: 1, xtreamId: 19, title: 'H (2026)', type: 'movie', added: '1700000019' },
            { id: 20, categoryId: 4, xtreamId: 20, title: 'A (2026)', type: 'movie', added: '1700000020' },
            { id: 21, categoryId: 5, xtreamId: 21, title: 'I (2026)', type: 'movie', added: '1700000021' },
            { id: 22, categoryId: 6, xtreamId: 22, title: 'NL - J (2026)', type: 'movie', added: '1700000022' },
            { id: 23, categoryId: 1, xtreamId: 23, title: 'FR - K (2026)', type: 'movie', added: '1700000023' },
        ]).run();
        judged.run('movie', 'cardTitle:H (2026)', 'fr-FR', 31, null, at);
        judged.run('movie', 'cardTitle:I (2026)', 'fr-FR', null, null, at);
        judged.run('movie', 'cardTitle:NL - J (2026)', 'fr-FR', null, null, at);
        judged.run('movie', 'cardTitle:FR - K (2026)', 'fr-FR', 32, null, at);
        out.more = await copies.getTmdbCardTitlesUnnamed(db, 'fr-FR', 'movie');
        filter.setFrenchContentOnlyFilter(true);
        out.frenchOnly = await copies.getTmdbCardTitlesUnnamed(db, 'fr-FR', 'movie');
        filter.setFrenchContentOnlyFilter(false);
        out.otherType = await copies.getTmdbCardTitlesUnnamed(db, 'fr-FR', 'tv');
        console.log(JSON.stringify(out));
        sqlite.close();
    `);
        // Electron's Node, started for the run: a loaded machine takes long.
    }, 120_000);

    it('G. reads the shown misses of one language and type, nothing else', () => {
        const { movies, series } = out;
        expect(movies.sort()).toEqual(['A (2026)']);
        expect(series).toEqual(['A (2026)']);
    });

    it('reads a match left on the provider’s name too, once per name, in an enabled catalog only', () => {
        expect(out.more.sort()).toEqual([
            'A (2026)',
            'FR - K (2026)',
            'H (2026)',
            'NL - J (2026)',
        ]);
    });

    it('follows « Seulement le français » as Films and Séries read it', () => {
        expect(out.frenchOnly).toContain('FR - K (2026)');
        expect(out.frenchOnly).not.toContain('NL - J (2026)');
    });

    it('reads nothing for a type that is no film nor series', () => {
        expect(out.otherType).toEqual([]);
    });
});

// 3B-C204D-AUTO-AFFICHE-F1 (C204 d; Hugo, C260 1: « les homonymes avec leur
// affiche, leur année ET leur réalisateur »): the provider's TMDB poster of
// each title « Automatique » follows, read as the pass reads it, so the
// namesakes only that poster parts take the right name at once.
describe('the provider posters of the titles a choice follows (C204 d)', () => {
    interface Poster {
        title: string;
        providerPoster: string;
    }
    let out: { movies: Poster[]; series: Poster[] };

    beforeAll(() => {
        out = runInElectron(`
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        const copies = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/tmdb-card-title-copies.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        filter.registerContentLanguageFunctions(sqlite);
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([
            { id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-x', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 2, playlistId: 'synthetic-x', xtreamId: 102, name: 'SERIES | Drame', type: 'series' },
            { id: 3, playlistId: 'synthetic-x', xtreamId: 103, name: 'VOD | Cachée', type: 'movies', hidden: true },
        ]).run();
        const tmdb = (file) => 'https://image.tmdb.org/t/p/w500/' + file;
        db.insert(schema.content).values([
            // (1) a film shown, with TMDB's poster
            { id: 11, categoryId: 1, xtreamId: 11, title: 'A (2026)', type: 'movie', added: '1700000011', posterUrl: tmdb('a.jpg') },
            // (2) a film shown, with the provider's own poster
            { id: 12, categoryId: 1, xtreamId: 12, title: 'B (2026)', type: 'movie', added: '1700000012', posterUrl: 'http://provider.example/b.jpg' },
            // (3) a series of the same title, shown, with TMDB's poster
            { id: 13, categoryId: 2, xtreamId: 13, title: 'A (2026)', type: 'series', added: '1700000013', posterUrl: tmdb('s.jpg') },
            // (4) a film only in a hidden category, with TMDB's poster
            { id: 14, categoryId: 3, xtreamId: 14, title: 'D (2026)', type: 'movie', added: '1700000014', posterUrl: tmdb('d.jpg') },
            // (5) a film shown, with TMDB's poster, not asked
            { id: 15, categoryId: 1, xtreamId: 15, title: 'E (2026)', type: 'movie', added: '1700000015', posterUrl: tmdb('e.jpg') },
        ]).run();
        const asked = ['A (2026)', 'B (2026)', 'D (2026)'];
        const out = {};
        out.movies = await copies.getTmdbCardProviderPosters(db, 'movie', asked);
        out.series = await copies.getTmdbCardProviderPosters(db, 'series', asked);
        console.log(JSON.stringify(out));
        sqlite.close();
    `);
        // Electron's Node, started for the run: a loaded machine takes long.
    }, 120_000);

    it('H. reads the TMDB poster of each title asked, shown, of one type only', () => {
        const { movies, series } = out;
        expect(movies).toEqual([
            {
                title: 'A (2026)',
                providerPoster: 'https://image.tmdb.org/t/p/w500/a.jpg',
            },
        ]);
        expect(series).toEqual([
            {
                title: 'A (2026)',
                providerPoster: 'https://image.tmdb.org/t/p/w500/s.jpg',
            },
        ]);
    });

    it('asks nothing for no title, nor for a type that is no film nor series', async () => {
        const all = jest.fn();
        const db = { all } as unknown as Parameters<
            typeof getTmdbCardProviderPosters
        >[0];
        await expect(
            getTmdbCardProviderPosters(db, 'movie', [])
        ).resolves.toEqual([]);
        await expect(
            getTmdbCardProviderPosters(db, 'tv' as unknown as 'movie', [
                'A (2026)',
            ])
        ).resolves.toEqual([]);
        expect(all).not.toHaveBeenCalled();
    });
});

// 3R-RECHERCHE-NOM-FR-FICHE-F5 (C419 A; Hugo, 8 Dec 2026 at 22:05: « pk c'est
// ecrit venimeuses sur la fiche mais le nom du titre est crawlers »): the
// provider's names TMDB matched to one number and left without a name — the
// cards a sheet's French name of that number names at once.
describe('the unnamed copies of one TMDB match (C419 A)', () => {
    let out: { movie: string[]; series: string[]; english: string[] };

    beforeAll(() => {
        out = runInElectron(`
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const copies = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/tmdb-card-title-copies.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        const row = sqlite.prepare('insert into tmdb_metadata (media_type, lookup_key, language, tmdb_id, payload, fetched_at) values (?, ?, ?, ?, ?, ?)');
        const at = '2026-12-05T13:35:00.000Z';
        row.run('movie', 'cardTitle:FR - Crawlers (2026)', 'fr-FR', 1376400, null, at); // (1) unnamed
        row.run('movie', 'cardTitle:Crawlers (2026)', 'fr-FR', 1376400, null, at); // (2) unnamed
        row.run('movie', 'cardTitle:DE - Crawlers (2026)', 'fr-FR', 1376400, 'Venimeuses', at); // (3) named
        row.run('movie', 'cardTitle:EN - Crawlers (2026)', 'en-US', 1376400, null, at); // (4) another language
        row.run('tv', 'cardTitle:FR - Crawlers (2026)', 'fr-FR', 1376400, null, at); // (5) a series of that number
        row.run('movie', 'cardPoster:FR - Crawlers (2026)', 'fr-FR', 1376400, null, at); // (6) a poster's line
        row.run('movie', 'cardOriginal:FR - Crawlers (2026)', 'fr-FR', 1376400, null, at); // (7) an original's line
        row.run('movie', 'cardTitles:FR - Crawlers (2026)', 'fr-FR', 1376400, null, at); // (8) past the keys' end
        row.run('movie', 'cardTitle:FR - Autre (2026)', 'fr-FR', 99, null, at); // (9) another number
        const out = {};
        out.movie = await copies.getTmdbCardTitlesOfMatch(db, 'fr-FR', 'movie', 1376400);
        out.series = await copies.getTmdbCardTitlesOfMatch(db, 'fr-FR', 'series', 1376400);
        out.english = await copies.getTmdbCardTitlesOfMatch(db, 'en-US', 'movie', 1376400);
        console.log(JSON.stringify(out));
        sqlite.close();
    `);
        // Electron's Node, started for the run: a loaded machine takes long.
    }, 120_000);

    it('reads the unnamed names of one number, type and language, nothing else', () => {
        expect(out.movie.sort()).toEqual([
            'Crawlers (2026)',
            'FR - Crawlers (2026)',
        ]);
        expect(out.series).toEqual(['FR - Crawlers (2026)']);
        expect(out.english).toEqual(['EN - Crawlers (2026)']);
    });

    it('asks nothing for a type that is no film nor series, nor a number that is none', async () => {
        const all = jest.fn();
        const db = { all } as unknown as Parameters<
            typeof getTmdbCardTitlesOfMatch
        >[0];
        for (const tmdbId of [0, -3, 1.5, Number.NaN]) {
            await expect(
                getTmdbCardTitlesOfMatch(db, 'fr-FR', 'movie', tmdbId)
            ).resolves.toEqual([]);
        }
        await expect(
            getTmdbCardTitlesOfMatch(
                db,
                'fr-FR',
                'tv' as unknown as 'movie',
                1376400
            )
        ).resolves.toEqual([]);
        expect(all).not.toHaveBeenCalled();
    });

    // In Jest's own Node, so Stryker sees it too (the base above runs in
    // Electron, where its mutants are never switched on).
    it('asks a film and a series once each, by their TMDB type and number', async () => {
        const { SQLiteSyncDialect } = await import('drizzle-orm/sqlite-core');
        const dialect = new SQLiteSyncDialect();
        const all = jest.fn(async () => [{ title: 'FR - Crawlers (2026)' }]);
        const db = { all } as unknown as Parameters<
            typeof getTmdbCardTitlesOfMatch
        >[0];
        await expect(
            getTmdbCardTitlesOfMatch(db, 'fr-FR', 'movie', 1376400)
        ).resolves.toEqual(['FR - Crawlers (2026)']);
        await expect(
            getTmdbCardTitlesOfMatch(db, 'fr-FR', 'series', 1376400)
        ).resolves.toEqual(['FR - Crawlers (2026)']);
        expect(all).toHaveBeenCalledTimes(2);
        const params = all.mock.calls.map(
            (call) => dialect.sqlToQuery((call as unknown as [never])[0]).params
        );
        expect(params[0]).toEqual([
            'cardTitle:'.length + 1,
            'movie',
            'cardTitle:',
            'cardTitle;',
            'fr-FR',
            1376400,
        ]);
        expect(params[1][1]).toBe('tv');
    });
});
