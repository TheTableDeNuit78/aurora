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

// 5-LANCEMENT-NOMS-RECHERCHE-TOUTE-LA-TABLE-F6: the whole table was walked for
// these names at every start, before its first request was answered, and again
// after each batch the background pass writes.
describe('how the searches’ names are read', () => {
    interface Run {
        same: boolean;
        names: string[];
        whole: string[];
        asked: number;
        batch: string[];
        after: Record<string, string[]>;
        order: string[];
        named: string[];
        namedRead: string[];
    }
    let out: Run;

    beforeAll(() => {
        out = runInElectron(`${SETUP}
        const originals = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/tmdb-card-originals.operations.ts'))});
        const row = sqlite.prepare("insert into tmdb_metadata (media_type, lookup_key, language, tmdb_id, payload, fetched_at) values (?, ?, ?, 1, ?, '2026-12-23')");
        for (let i = 0; i < 400; i++) row.run('movie', 'title:other ' + i + '|v2', 'fr-FR', '{}');
        row.run('tv', 'cardTitle:Zorro', 'fr-FR', 'Le Renard');
        row.run('movie', 'cardOriginal:Alpha', 'fr-FR', 'First');
        row.run('movie', 'cardPoster:Alpha', 'fr-FR', '/alpha.jpg');
        row.run('movie', 'cardTitle:Alpha', 'en-US', 'Alpha One');
        row.run('movie', 'cardTitle:Alpha', 'fr-FR', 'Le Premier');
        row.run('movie', 'cardTitle:Unnamed', 'fr-FR', null);
        row.run('movie', 'cardTitle:Omega', 'fr-FR', 'Le Dernier');
        const sent = [];
        const watched = drizzle(sqlite, { schema, logger: { logQuery: (query, params) => sent.push([query, params]) } });
        const plansOf = (queries) => queries.filter(([query]) => /^\\s*select/i.test(query))
            .flatMap(([query, params]) => sqlite.prepare('EXPLAIN QUERY PLAN ' + query).all(...params)).map((step) => step.detail)
            .filter((detail) => detail.includes('tmdb_metadata'));
        const rows = await originals.searchedNameRows(watched);
        // What was read before, in the order it came.
        const before = sqlite.prepare("select id, substr(lookup_key, instr(lookup_key, ':') + 1) as title, payload as name from tmdb_metadata not indexed where (lookup_key like 'cardTitle:%' or lookup_key like 'cardOriginal:%') and payload is not null order by id").all();
        const out = { same: JSON.stringify(rows) === JSON.stringify(before), names: rows.map(({ name }) => name), whole: plansOf(sent) };
        titles.readFrenchNamesOnce(watched);
        await keys('renard');
        sent.length = 0;
        // Alpha renamed, its original forgotten; Beta is new.
        await titles.setTmdbCardTitles(watched, 'fr-FR', [
            { title: 'Alpha', type: 'movie', tmdbId: 2, name: 'Le Tout Premier', original: null },
            { title: 'Beta', type: 'movie', tmdbId: 3, name: 'Le Second', original: 'The Second' },
        ]);
        const reads = sent.filter(([query]) => /^\\s*select/i.test(query));
        out.asked = reads.length;
        out.batch = plansOf(reads);
        out.after = {};
        for (const term of ['le premier', 'tout premier', 'first', 'alpha one', 'second', 'renard']) out.after[term] = await keys(term);
        out.order = await keys('le');
        // 5-RECHERCHE-NOMS-FRANCAIS-TOUS-LES-TITRES-F6: two titles of the account, searched by that name.
        await titles.setTmdbCardTitles(watched, 'fr-FR', [
            { title: FIGURES, type: 'movie', tmdbId: 5, name: 'Un zèbre', original: null },
            { title: COLLAR, type: 'series', tmdbId: 6, name: 'Le zèbre bleu', original: null },
        ]);
        sent.length = 0;
        out.named = (await content.searchContent(watched, 'synthetic-x', 'zebre', ['movie', 'series'])).map(({ title }) => title).sort();
        out.namedRead = sent.filter(([query]) => query.includes('"title" in ('))
            .flatMap(([query, params]) => sqlite.prepare('EXPLAIN QUERY PLAN ' + query).all(...params)).map((step) => step.detail);
        console.log(JSON.stringify(out));
        sqlite.close();
    `);
    });

    it('1. all of them through the indexes, the same ones in the same order', () => {
        expect(out.names).toEqual([
            'Le Renard',
            'First',
            'Alpha One',
            'Le Premier',
            'Le Dernier',
        ]);
        expect(out.same).toBe(true);
        expect(out.whole).toEqual([
            'SCAN tmdb_metadata USING COVERING INDEX tmdb_metadata_card_titles',
            'SEARCH tmdb_metadata USING INDEX tmdb_metadata_lookup_unique (media_type=? AND lookup_key>? AND lookup_key<?)',
        ]);
    });

    it('2. after a batch, its own names alone, through their keys', () => {
        expect(out.asked).toBe(1);
        expect(out.batch).toEqual([
            'SEARCH tmdb_metadata USING INDEX tmdb_metadata_lookup_unique (media_type=? AND lookup_key=?)',
        ]);
    });

    it('3. a batch changes its names, and leaves every other one', () => {
        expect(out.after).toEqual({
            'le premier': ['Alpha'],
            'tout premier': ['Alpha'],
            first: [],
            'alpha one': ['Alpha'],
            second: ['Beta'],
            renard: ['Zorro'],
        });
        // As the table holds them, as a whole read gives them.
        expect(out.order).toEqual(['Zorro', 'Alpha', 'Omega', 'Beta']);
    });

    it('4. a search reads the rows they name by their titles, not every one of their types', () => {
        expect(out.named).toEqual([
            'FR - FBI : Duo très spécial',
            "FR - Les Figures de l'ombre (2016)",
        ]);
        expect(out.namedRead).toContain(
            'SEARCH content USING COVERING INDEX idx_content_title (title=?)'
        );
        expect(
            out.namedRead.filter((step) => step.endsWith('(type=?)'))
        ).toEqual([]);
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

// 3R-RECHERCHE-NOM-FR-FICHE-F5 (C419 B; Hugo, 8 Dec 2026 at 22:16: « le defaut
// en lien avec crawler corrige le mtn , car il se peut que d'autre films ou
// serie soient touche » ; 22:37 : « 419 ca serait pas mieux B A? »): a film or
// a series of this year or the last, matched before TMDB had its French name
// (« FR - Crawlers (2026) »), is asked again by its number after 3 days, not
// 30 — its original line written or not —, until it has a name.
describe('a recent match TMDB left without a name (C419 B)', () => {
    let out: {
        candidates: Array<Record<string, unknown>>;
        afterNamed: string[];
        year: number;
    };

    beforeAll(() => {
        out = runInElectron(`${SETUP}
        const DAY = 24 * 60 * 60 * 1000;
        const now = Math.max(Date.now(), Date.parse(titles.CARD_TITLE_MISSES_STALE_BEFORE)) + 10 * DAY;
        const year = new Date(now).getUTCFullYear();
        const at = (days) => new Date(now - days * DAY).toISOString();
        const CRAWLERS = 'FR - Crawlers (' + year + ')';
        const FRESH = 'FR - Synthetic Fresh (' + year + ')';
        const NAMED = 'FR - Synthetic Named (' + year + ')';
        const OLDER = 'FR - Synthetic Older (' + (year - 2) + ')';
        const LOST = 'FR - Synthetic Lost (' + year + ')';
        const SHOW = 'FR - Synthetic Show (' + (year - 1) + ')';
        db.insert(schema.content).values([
            { id: 31, categoryId: 1, xtreamId: 31, title: CRAWLERS, type: 'movie', added: '1700000031' },
            { id: 32, categoryId: 1, xtreamId: 32, title: FRESH, type: 'movie', added: '1700000032' },
            { id: 33, categoryId: 1, xtreamId: 33, title: NAMED, type: 'movie', added: '1700000033' },
            { id: 34, categoryId: 1, xtreamId: 34, title: OLDER, type: 'movie', added: '1700000034' },
            { id: 35, categoryId: 1, xtreamId: 35, title: LOST, type: 'movie', added: '1700000035' },
            { id: 36, categoryId: 2, xtreamId: 36, title: SHOW, type: 'series', added: '1700000036' },
        ]).run();
        const row = sqlite.prepare('insert into tmdb_metadata (media_type, lookup_key, language, tmdb_id, payload, fetched_at) values (?, ?, ?, ?, ?, ?)');
        const judged = (media, title, tmdbId, name, days, original) => {
            row.run(media, 'cardTitle:' + title, 'fr-FR', tmdbId, name, at(days));
            if (original !== undefined) row.run(media, 'cardOriginal:' + title, 'fr-FR', tmdbId, original, at(days));
        };
        judged('movie', CRAWLERS, 1376400, null, 4, 'Crawlers'); // (1) recent, no name, 4 days: by its number
        judged('movie', FRESH, 88, null, 1, 'Fresh'); // (2) recent, no name, 1 day: not yet
        judged('movie', NAMED, 89, 'Nommé', 4, 'Named'); // (3) recent, named: 30 days
        judged('movie', OLDER, 90, null, 4, 'Older'); // (4) two years old, no name: 30 days
        judged('movie', LOST, null, null, 4); // (5) a recent miss: its 7 days
        judged('tv', SHOW, 91, null, 4, 'Show'); // (6) a series of last year, no name, 4 days
        // The setup's other cards, judged the day before: no candidates.
        for (const title of [FIGURES, 'FR - Synthetic Miss (2020)', 'FR - Synthetic Untold (2021)', 'FR - Synthetic Stale (2019)']) {
            judged('movie', title, null, null, 1);
        }
        judged('tv', COLLAR, 1, 'FBI : Duo très spécial', 1, null);
        const out = { year };
        out.candidates = await titles.getTmdbCardTitleCandidates(db, 'fr-FR', 20, now);
        // Its French name found (written now): not asked again before 30 days.
        await titles.setTmdbCardTitles(db, 'fr-FR', [{ title: CRAWLERS, type: 'movie', tmdbId: 1376400, name: 'Venimeuses', original: 'Crawlers' }]);
        out.afterNamed = (await titles.getTmdbCardTitleCandidates(db, 'fr-FR', 20, Math.max(Date.now(), now) + 4 * DAY)).map((c) => c.title);
        console.log(JSON.stringify(out));
        sqlite.close();
    `);
        // Electron's Node, started for the run: a loaded machine takes long.
    }, 120_000);

    const titleOf = (name: string, yearsBefore = 0) =>
        `FR - ${name} (${out.year - yearsBefore})`;

    it('1. a recent match without a name is asked again after 3 days, by its number', () => {
        expect(out.candidates).toContainEqual({
            title: titleOf('Crawlers'),
            type: 'movie',
            tmdbId: 1376400,
        });
        expect(out.candidates).toContainEqual({
            title: titleOf('Synthetic Show', 1),
            type: 'series',
            tmdbId: 91,
        });
    });

    it('2. not before 3 days, nor a named one, nor an older one, nor a recent miss', () => {
        expect(out.candidates.map((c) => c.title).sort()).toEqual(
            [titleOf('Crawlers'), titleOf('Synthetic Show', 1)].sort()
        );
    });

    it('3. once named, it is no candidate for 30 days', () => {
        expect(out.afterNamed).not.toContain(titleOf('Crawlers'));
    });
});
