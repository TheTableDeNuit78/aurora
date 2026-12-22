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

/** A real in-memory base with the worker's functions, one account of two cards. */
const SETUP = `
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
        ]).run();
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: "FR - Les Figures de l'ombre (2016)", type: 'movie', added: '1700000011' },
            { id: 12, categoryId: 1, xtreamId: 12, title: 'FR - Synthetic Miss (2020)', type: 'movie', added: '1700000012' },
            { id: 13, categoryId: 1, xtreamId: 13, title: 'FR - Synthetic Untold (2021)', type: 'movie', added: '1700000013' },
            { id: 14, categoryId: 1, xtreamId: 14, title: 'FR - Synthetic Stale (2019)', type: 'movie', added: '1700000014' },
            { id: 21, categoryId: 2, xtreamId: 21, title: 'FR - FBI : Duo très spécial', type: 'series', added: '1700000021' },
        ]).run();
        const FIGURES = "FR - Les Figures de l'ombre (2016)";
        const COLLAR = 'FR - FBI : Duo très spécial';
        const keys = async (term) => [...(await titles.providerTitlesNamedLike(term)).keys()];
        const rowsOf = (title) => sqlite.prepare('select media_type, lookup_key, tmdb_id, payload from tmdb_metadata where lookup_key like ? order by lookup_key').all('%:' + title);
`;

// 3B-RECHERCHE-TITRE-ORIGINE (C320 b; Hugo, 3 Dec 2026 at 14:14: « Que si le
// nom a été traduit en français et que moi je cherche dans l'application avec
// le nom en anglais, j'imagine que je ne le trouverai pas. » ; 14:15 : « J'ai
// dit shelter, mais pareil pour tous les films ou séries. » ; 14:18 :
// « 320B »): a film or a series is found by its provider's name, its French
// name and its TMDB original title; the card keeps its own name.
describe('a card found by its TMDB original title', () => {
    interface Run {
        hidden: string[];
        collar: string[];
        search: string[];
        searchOwn: string[];
        cards: Array<[string, string]>;
        rows: Array<{
            lookup_key: string;
            tmdb_id: number | null;
            payload: string | null;
        }>;
        untold: string[];
        untoldRows: Array<{
            lookup_key: string;
            tmdb_id: number | null;
            payload: string | null;
        }>;
        again: string[];
        missed: string[];
        missedRows: Array<{
            lookup_key: string;
            tmdb_id: number | null;
            payload: string | null;
        }>;
        twice: unknown[];
        marks: string[];
        cleared: string[];
    }
    let out: Run;

    beforeAll(() => {
        out = runInElectron(`${SETUP}
        const out = {};
        await titles.setTmdbCardTitles(db, 'fr-FR', [
            { title: FIGURES, type: 'movie', tmdbId: 381284, name: null, original: 'Hidden Figures' },
            { title: COLLAR, type: 'series', tmdbId: 1, name: null, original: 'White Collar' },
        ]);
        out.hidden = await keys('hidden figures');
        out.collar = await keys('white collar');
        out.search = (await content.searchContent(db, 'synthetic-x', 'hidden figures', ['movie'])).map((r) => r.title);
        out.searchOwn = (await content.searchContent(db, 'synthetic-x', 'les figures', ['movie'])).map((r) => r.title);
        out.cards = await titles.getTmdbCardTitles(db, 'fr-FR');
        out.rows = rowsOf(FIGURES);
        // A verdict that says nothing of the original keeps the one before.
        await titles.setTmdbCardTitles(db, 'fr-FR', [{ title: FIGURES, type: 'movie', tmdbId: 381284, name: null }]);
        out.untold = await keys('hidden figures');
        out.untoldRows = rowsOf(FIGURES);
        // The same write twice: the same state.
        const before = sqlite.prepare('select media_type, lookup_key, language, tmdb_id, payload from tmdb_metadata order by lookup_key').all();
        await titles.setTmdbCardTitles(db, 'fr-FR', [{ title: COLLAR, type: 'series', tmdbId: 1, name: null, original: 'White Collar' }]);
        out.twice = [before, sqlite.prepare('select media_type, lookup_key, language, tmdb_id, payload from tmdb_metadata order by lookup_key').all()];
        out.again = await keys('white collar');
        // A miss keeps nothing.
        await titles.setTmdbCardTitles(db, 'fr-FR', [{ title: FIGURES, type: 'movie', tmdbId: null, name: null, original: null }]);
        out.missed = await keys('hidden figures');
        out.missedRows = rowsOf(FIGURES);
        // Written without its invisible marks.
        await titles.setTmdbCardTitles(db, 'fr-FR', [{ title: FIGURES, type: 'movie', tmdbId: 381284, name: null, original: '\\u200EHidden Figures\\u200F' }]);
        out.marks = rowsOf(FIGURES).filter((row) => row.lookup_key.startsWith('cardOriginal:')).map((row) => row.payload);
        // « Vider le cache TMDB »: the originals go with the other rows.
        sqlite.prepare('delete from tmdb_metadata').run();
        await titles.readFrenchNamesAgain(db);
        out.cleared = await keys('hidden figures');
        console.log(JSON.stringify(out));
        sqlite.close();
    `);
    });

    it('1. the names of the search hold the original title', () => {
        expect(out.hidden).toContain("FR - Les Figures de l'ombre (2016)");
        expect(out.collar).toContain('FR - FBI : Duo très spécial');
    });

    it('2. the whole search finds the card by it, and by its own name', () => {
        expect(out.search).toContain("FR - Les Figures de l'ombre (2016)");
        expect(out.searchOwn).toEqual(["FR - Les Figures de l'ombre (2016)"]);
    });

    it('3. no card wears an original title', () => {
        expect(out.cards).not.toContainEqual([
            "FR - Les Figures de l'ombre (2016)",
            'Hidden Figures',
        ]);
        expect(out.cards).toEqual([]);
        expect(out.rows).toContainEqual({
            media_type: 'movie',
            lookup_key: "cardOriginal:FR - Les Figures de l'ombre (2016)",
            tmdb_id: 381284,
            payload: 'Hidden Figures',
        });
    });

    it('4. a verdict without its original keeps the one before', () => {
        expect(out.untold).toContain("FR - Les Figures de l'ombre (2016)");
        expect(out.untoldRows).toEqual(out.rows);
    });

    it('5. the same write twice reads the same', () => {
        expect(out.twice[1]).toEqual(out.twice[0]);
        expect(out.again).toEqual(['FR - FBI : Duo très spécial']);
    });

    it('6. a miss keeps no original', () => {
        expect(out.missed).not.toContain("FR - Les Figures de l'ombre (2016)");
        expect(out.missedRows).toContainEqual({
            media_type: 'movie',
            lookup_key: "cardOriginal:FR - Les Figures de l'ombre (2016)",
            tmdb_id: null,
            payload: null,
        });
    });

    it('7. the original is written without its invisible marks', () => {
        expect(out.marks).toEqual(['Hidden Figures']);
    });

    it('8. « Vider le cache TMDB » takes the originals away', () => {
        expect(out.cleared).toEqual([]);
    });
});

// The matches already in the base (about 12 000 named cards of Hugo's) have no
// original title: each is asked once by its number, without waiting 30 days.
describe('the matches written before the original titles', () => {
    interface Run {
        before: Array<Record<string, unknown>>;
        after: Array<Record<string, unknown>>;
        untold: string[];
        stale: Array<Record<string, unknown>>;
    }
    let out: Run;

    beforeAll(() => {
        out = runInElectron(`${SETUP}
        const DAY = 24 * 60 * 60 * 1000;
        const written = Date.parse(titles.CARD_TITLE_MISSES_STALE_BEFORE) + 60 * 60 * 1000;
        const old = sqlite.prepare('insert into tmdb_metadata (media_type, lookup_key, language, tmdb_id, payload, fetched_at) values (?, ?, ?, ?, ?, ?)');
        // Written one day before, as the code before this change wrote them: a match, a miss, no original line.
        old.run('movie', 'cardTitle:' + FIGURES, 'fr-FR', 381284, null, new Date(written).toISOString());
        old.run('movie', 'cardTitle:FR - Synthetic Miss (2020)', 'fr-FR', null, null, new Date(written).toISOString());
        old.run('tv', 'cardTitle:' + COLLAR, 'fr-FR', 1, 'FBI : Duo très spécial', new Date(written).toISOString());
        // A match of more than 30 days: searched again, as before.
        old.run('movie', 'cardTitle:FR - Synthetic Stale (2019)', 'fr-FR', 77, null, new Date(written - 40 * DAY).toISOString());
        const out = {};
        out.before = await titles.getTmdbCardTitleCandidates(db, 'fr-FR', 10, written + DAY);
        await titles.setTmdbCardTitles(db, 'fr-FR', [
            { title: FIGURES, type: 'movie', tmdbId: 381284, name: null, original: 'Hidden Figures' },
            // Asked by its number, TMDB's original adds nothing: told so.
            { title: COLLAR, type: 'series', tmdbId: 1, name: 'FBI : Duo très spécial', original: null },
            // A verdict of a match that says nothing of its original.
            { title: 'FR - Synthetic Untold (2021)', type: 'movie', tmdbId: 55, name: null },
        ]);
        const now = Math.max(Date.now(), written) + DAY;
        out.after = await titles.getTmdbCardTitleCandidates(db, 'fr-FR', 10, now);
        out.untold = sqlite.prepare("select payload from tmdb_metadata where lookup_key = 'cardOriginal:FR - Synthetic Untold (2021)'").all().map((row) => String(row.payload));
        out.stale = out.after.filter((c) => c.title === 'FR - Synthetic Stale (2019)');
        console.log(JSON.stringify(out));
        sqlite.close();
    `);
    });

    it('1. a fresh match without its original is asked again, by its number', () => {
        const candidates = out.before;
        expect(candidates).toContainEqual(
            expect.objectContaining({
                title: "FR - Les Figures de l'ombre (2016)",
                tmdbId: 381284,
            })
        );
        expect(candidates).toContainEqual({
            title: 'FR - FBI : Duo très spécial',
            type: 'series',
            tmdbId: 1,
        });
    });

    it('2. once its original is written, it is no candidate for it', () => {
        const candidates = out.after;
        expect(candidates.map((c) => c.title)).not.toContain(
            "FR - Les Figures de l'ombre (2016)"
        );
        expect(candidates.map((c) => c.title)).not.toContain(
            'FR - FBI : Duo très spécial'
        );
        // Neither is a match whose verdict said nothing of it: never asked in a loop.
        expect(candidates.map((c) => c.title)).not.toContain(
            'FR - Synthetic Untold (2021)'
        );
        expect(out.untold).toEqual(['null']);
    });

    it('3. a fresh miss is never a candidate for it', () => {
        const candidates = out.before;
        expect(candidates.map((c) => c.title)).not.toContain(
            'FR - Synthetic Miss (2020)'
        );
    });

    it('4. a match of more than 30 days is searched again, without its number', () => {
        expect(out.before).toContainEqual({
            title: 'FR - Synthetic Stale (2019)',
            type: 'movie',
        });
        expect(out.stale).toEqual([
            { title: 'FR - Synthetic Stale (2019)', type: 'movie' },
        ]);
    });
});
