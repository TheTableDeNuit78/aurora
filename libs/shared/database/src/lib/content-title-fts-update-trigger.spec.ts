import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * The title index reads `id` and `title` only; its update trigger fired on
 * every UPDATE of `content`, so writing a backdrop, a TMDB id or a category
 * deleted then re-inserted the row's title in the trigram index — 16 to 21 ms
 * for one row of the series backdrop fill (window 4, 27 Nov 2026, C158 a).
 * Run on SQLite, as the app runs it (better-sqlite3 is built for Electron).
 */

/** The trigger every database got before 27 Nov 2026. */
const LEGACY_UPDATE_TRIGGER = `CREATE TRIGGER IF NOT EXISTS content_title_fts_au AFTER UPDATE ON content BEGIN
      INSERT INTO content_title_fts(content_title_fts, rowid, title)
      VALUES ('delete', old.id, old.title);
      INSERT INTO content_title_fts(rowid, title)
      VALUES (new.id, new.title);
  END`;

/**
 * The title index of every database before 12 Dec 2026: on `content` itself,
 * its titles as they are (3R-RECHERCHE-PC-OE-I-SANS-POINT-F5 made it read
 * them folded).
 */
const LEGACY_INDEX = [
    `CREATE VIRTUAL TABLE IF NOT EXISTS content_title_fts USING fts5(title, content='content', content_rowid='id', tokenize='trigram')`,
    `CREATE TRIGGER IF NOT EXISTS content_title_fts_ai AFTER INSERT ON content BEGIN INSERT INTO content_title_fts(rowid, title) VALUES (new.id, new.title); END`,
    `CREATE TRIGGER IF NOT EXISTS content_title_fts_ad AFTER DELETE ON content BEGIN INSERT INTO content_title_fts(content_title_fts, rowid, title) VALUES ('delete', old.id, old.title); END`,
];

type Found = Record<string, number[]>;

function runOnSqlite<T>(body: string): T {
    const moduleUrl = (file: string) =>
        JSON.stringify(pathToFileURL(resolve(__dirname, file)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${moduleUrl('connection.ts')});
        const { contentTitleFoldSql } = await import(${moduleUrl('content-title-fold.ts')});
        const { foldSearchIndexLetters, SEARCH_INDEX_LETTER_FOLDS } = await import(${moduleUrl('../../../interfaces/src/lib/search-text-fold.util.ts')});
        console.log = () => undefined;
        console.warn = () => undefined;
        const LEGACY_UPDATE_TRIGGER = ${JSON.stringify(LEGACY_UPDATE_TRIGGER)};
        const LEGACY_INDEX = ${JSON.stringify(LEGACY_INDEX)};
        // legacy: the database as it was before the fold, its update trigger
        // the one before C158 a.
        const open = (legacy) => {
            const sqlite = new Database(':memory:');
            const statements = legacy
                ? [...hooks.createTableStatements.filter((statement) => !/content_title_f/.test(statement)), ...LEGACY_INDEX, LEGACY_UPDATE_TRIGGER]
                : hooks.createTableStatements;
            for (const statement of [...statements, ...hooks.columnMigrationStatements]) {
                try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            sqlite.exec("INSERT INTO playlists (id, name, type) VALUES ('p', 'p', 'xtream')");
            sqlite.exec("INSERT INTO categories (id, playlist_id, name, type, xtream_id) VALUES (1, 'p', 'Films', 'movies', 1), (2, 'p', 'Séries', 'series', 2)");
            const row = sqlite.prepare('INSERT INTO content (id, category_id, title, xtream_id, type, added) VALUES (?, ?, ?, ?, ?, ?)');
            row.run(1, 1, 'The Matrix', 1, 'movie', '1700000000000');
            row.run(2, 1, 'Breaking Point', 2, 'movie', '1700000000000');
            row.run(3, 2, 'Breaking Bad', 3, 'series', '1700000000');
            row.run(4, 2, 'Amélie Poulain', 4, 'series', '1700000000');
            row.run(5, 1, 'Annecy Story', 5, 'movie', '1700000000');
            return sqlite;
        };
        const index = (sqlite) => sqlite.prepare("SELECT count(*) AS n, group_concat(id || ':' || hex(block), ',') AS d FROM (SELECT id, block FROM content_title_fts_data ORDER BY id)").get();
        const find = (sqlite, words) => Object.fromEntries(words.map((word) => [word,
            sqlite.prepare('SELECT rowid FROM content_title_fts WHERE content_title_fts MATCH ? ORDER BY rowid').all('"' + word + '"').map((r) => r.rowid)]));
        const intact = (sqlite) => { sqlite.prepare("INSERT INTO content_title_fts(content_title_fts, rank) VALUES ('integrity-check', 1)").run(); return true; };
        const trigger = (sqlite, name) => sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(name)?.sql ?? null;
        const schemaVersion = (sqlite) => sqlite.pragma('schema_version', { simple: true });
        // Every statement a launch sends that creates, drops, alters or
        // rebuilds a piece of the title index (its view, table, triggers).
        const titleIndexWork = (sqlite, launch) => {
            const seen = [];
            const exec = sqlite.exec.bind(sqlite);
            const prepare = sqlite.prepare.bind(sqlite);
            const note = (sql) => {
                if (/content_title/i.test(sql) && /^\\s*(CREATE|DROP|ALTER)\\b|VALUES\\s*\\(\\s*'(rebuild|delete-all|optimize)'/i.test(sql)) {
                    seen.push(sql.replace(/\\s+/g, ' ').trim().slice(0, 120));
                }
            };
            sqlite.exec = (sql) => { note(sql); return exec(sql); };
            sqlite.prepare = (sql) => { note(sql); return prepare(sql); };
            try { launch(); } finally { delete sqlite.exec; delete sqlite.prepare; }
            return seen;
        };
        // What the backdrop fill, the detail page and the migrations write.
        const writeNonTitleColumns = (sqlite) => {
            sqlite.prepare("UPDATE content SET backdrop_url = 'https://img.invalid/' || id WHERE id = ?").run(3);
            sqlite.exec("UPDATE content SET tmdb_id = id, release_year = 1999, original_title = 'o' || id");
            sqlite.exec('UPDATE content SET category_id = category_id, added = added');
        };
        const WORDS = ['matrix', 'breaking', 'bad', 'amelie', 'annecy', 'point'];
        // Hugo's database until 12 Dec 2026: the index on content, folding
        // the accents since its tokenizer upgrade, both records written.
        const foldAccentsTheOldWay = (sqlite) => {
            sqlite.exec('DROP TABLE content_title_fts');
            sqlite.exec("CREATE VIRTUAL TABLE content_title_fts USING fts5(title, content='content', content_rowid='id', tokenize='trigram remove_diacritics 1')");
            sqlite.exec("INSERT INTO content_title_fts(content_title_fts) VALUES ('rebuild')");
            sqlite.exec("INSERT INTO app_state (key, value) VALUES ('migration:content-title-fts-remove-diacritics:v1', 'done'), ('migration:content-title-fts-trigram:v1', 'done')");
        };
        const out = {};
        ${body}
        process.stdout.write(JSON.stringify(out));
    `;
    return JSON.parse(
        execFileSync(
            createRequire(__filename)('electron') as string,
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

describe('the title index update trigger fires on id and title only (C158 a)', () => {
    it('leaves the index untouched when a backdrop, a TMDB id, a year, a category or an added date is written', () => {
        const out = runOnSqlite<{
            unchanged: boolean;
            rows: number;
            intact: boolean;
            found: Found;
        }>(`
            const sqlite = open();
            const before = index(sqlite);
            writeNonTitleColumns(sqlite);
            out.unchanged = JSON.stringify(index(sqlite)) === JSON.stringify(before);
            out.rows = before.n;
            out.intact = intact(sqlite);
            out.found = find(sqlite, WORDS);
        `);

        expect(out.unchanged).toBe(true);
        expect(out.rows).toBeGreaterThan(0);
        expect(out.intact).toBe(true);
        expect(out.found).toEqual({
            matrix: [1],
            breaking: [2, 3],
            bad: [3],
            amelie: [],
            annecy: [5],
            point: [2],
        });
    });

    it('still re-indexes a title or an id that changes', () => {
        const out = runOnSqlite<{ found: Found; intact: boolean }>(`
            const sqlite = open();
            sqlite.prepare('UPDATE content SET title = ? WHERE id = ?').run('Neo Genesis', 1);
            sqlite.prepare('UPDATE content SET id = ? WHERE id = ?').run(99, 5);
            out.found = find(sqlite, ['matrix', 'genesis', 'annecy']);
            out.intact = intact(sqlite);
        `);

        expect(out.found).toEqual({
            matrix: [],
            genesis: [1],
            annecy: [99],
        });
        expect(out.intact).toBe(true);
    });

    it("narrows an existing database's trigger once, and its searches find what they found before", () => {
        const out = runOnSqlite<{
            legacy: string;
            before: Found;
            after: Found;
            narrowed: string;
            unchangedSchemaOnSecondCall: boolean;
            untouchedIndex: boolean;
            intact: boolean;
        }>(`
            // Hugo's database: the index already folds diacritics, the trigger is the old one.
            const sqlite = open(true);
            foldAccentsTheOldWay(sqlite);
            out.legacy = trigger(sqlite, 'content_title_fts_au');
            out.before = find(sqlite, WORDS);
            hooks.runMigrations(sqlite);
            out.after = find(sqlite, WORDS);
            out.narrowed = trigger(sqlite, 'content_title_fts_au');
            const version = schemaVersion(sqlite);
            hooks.narrowContentTitleFtsUpdateTrigger(sqlite);
            out.unchangedSchemaOnSecondCall = schemaVersion(sqlite) === version;
            const indexBefore = index(sqlite);
            writeNonTitleColumns(sqlite);
            out.untouchedIndex = JSON.stringify(index(sqlite)) === JSON.stringify(indexBefore);
            out.intact = intact(sqlite);
        `);

        expect(out.legacy).toMatch(/AFTER UPDATE ON content/);
        expect(out.after).toEqual(out.before);
        expect(out.before).toEqual({
            matrix: [1],
            breaking: [2, 3],
            bad: [3],
            amelie: [4],
            annecy: [5],
            point: [2],
        });
        expect(out.narrowed).toMatch(/AFTER UPDATE OF id, title ON content/);
        expect(out.unchangedSchemaOnSecondCall).toBe(true);
        expect(out.untouchedIndex).toBe(true);
        expect(out.intact).toBe(true);
    });

    it('keeps all three triggers when the same launch also rebuilds the index with the folding tokenizer', () => {
        const out = runOnSqlite<{
            folded: boolean;
            insert: string;
            delete: string;
            update: string;
            found: Found;
            afterWrites: Found;
            intact: boolean;
        }>(`
            const sqlite = open(true);
            hooks.runMigrations(sqlite);
            out.folded = /remove_diacritics/.test(sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'content_title_fts'").get().sql);
            out.insert = trigger(sqlite, 'content_title_fts_ai');
            out.delete = trigger(sqlite, 'content_title_fts_ad');
            out.update = trigger(sqlite, 'content_title_fts_au');
            out.found = find(sqlite, WORDS);
            sqlite.prepare('DELETE FROM content WHERE id = ?').run(2);
            sqlite.prepare('INSERT INTO content (id, category_id, title, xtream_id, type) VALUES (6, 1, ?, 6, ?)').run('Point Break', 'movie');
            out.afterWrites = find(sqlite, ['point', 'break']);
            out.intact = intact(sqlite);
        `);

        expect(out.folded).toBe(true);
        expect(out.insert).toMatch(/AFTER INSERT ON content/);
        expect(out.delete).toMatch(/AFTER DELETE ON content/);
        expect(out.update).toMatch(/AFTER UPDATE OF id, title ON content/);
        // They write the titles folded, as the rebuilt index reads them.
        for (const trigger of [out.insert, out.delete, out.update]) {
            expect(trigger).toContain('replace(');
        }
        expect(out.found).toEqual({
            matrix: [1],
            breaking: [2, 3],
            bad: [3],
            amelie: [4],
            annecy: [5],
            point: [2],
        });
        expect(out.afterWrites).toEqual({ point: [6], break: [3, 6] });
        expect(out.intact).toBe(true);
    });
});

/**
 * 3R-RECHERCHE-PC-OE-I-SANS-POINT-F5 (Hugo, 9 Dec 2026: « si je mets pas
 * d'accent … il ne trouve pas »): the index reads its titles with the letters
 * the tokenizer cannot fold already folded, and the search folds its words
 * by the same table (`foldSearchIndexLetters`).
 */
describe('the title index reads the titles folded (3R-RECHERCHE-PC-OE-I-SANS-POINT-F5)', () => {
    const TITLES = `
        const TITLES = [
            [6, 'Le Cœur des hommes'],
            [7, 'UEFA | Białystok vs Lillestrøm'],
            [8, 'Mia und der weiße Löwe'],
            [9, '-====ΕΛΛΆΔΑ====-'],
            [10, "FR - L'ÉQUIPE LIVE ᴿᴬᵂ"],
            [11, 'Kafalar Karışık'],
            [12, 'Ёжик в тумане'],
        ];
        const addTitles = (sqlite) => {
            const row = sqlite.prepare('INSERT INTO content (id, category_id, title, xtream_id, type) VALUES (?, 1, ?, ?, ?)');
            for (const [id, title] of TITLES) row.run(id, title, id, 'movie');
        };
        const TYPED = ['coeur', 'cœur', 'bialystok', 'białystok', 'lillestrom', 'weisse', 'weiße', 'ελλαδα', 'raw', 'karisik', 'ежик', 'amelie'];
        // What the app asks for each word typed: the word folded by the table.
        const search = (sqlite, words) => Object.fromEntries(words.map((word) => {
            const folded = foldSearchIndexLetters(word);
            return [word, find(sqlite, [folded])[folded]];
        }));
    `;

    it("folds Hugo's database once at launch: both spellings find the title, and nothing else moves", () => {
        const out = runOnSqlite<{
            before: Found;
            after: Found;
            words: Found;
            intact: boolean;
            titleIndexWorkNextLaunch: string[];
            sameIndexNextLaunch: boolean;
        }>(`
            ${TITLES}
            const sqlite = open(true);
            foldAccentsTheOldWay(sqlite);
            addTitles(sqlite);
            out.before = find(sqlite, TYPED);
            hooks.runMigrations(sqlite);
            out.after = search(sqlite, TYPED);
            out.words = search(sqlite, WORDS);
            out.intact = intact(sqlite);
            const indexBefore = index(sqlite);
            out.titleIndexWorkNextLaunch = titleIndexWork(sqlite, () => hooks.runMigrations(sqlite));
            out.sameIndexNextLaunch = JSON.stringify(index(sqlite)) === JSON.stringify(indexBefore);
        `);

        // Before: the letters no accent comes off are found only as written.
        expect(out.before).toEqual({
            coeur: [],
            cœur: [6],
            bialystok: [],
            białystok: [7],
            lillestrom: [],
            weisse: [],
            weiße: [8],
            ελλαδα: [],
            raw: [],
            karisik: [],
            ежик: [],
            amelie: [4],
        });
        expect(out.after).toEqual({
            coeur: [6],
            cœur: [6],
            bialystok: [7],
            białystok: [7],
            lillestrom: [7],
            weisse: [8],
            weiße: [8],
            ελλαδα: [9],
            raw: [10],
            karisik: [11],
            ежик: [12],
            amelie: [4],
        });
        expect(out.words).toEqual({
            matrix: [1],
            breaking: [2, 3],
            bad: [3],
            amelie: [4],
            annecy: [5],
            point: [2],
        });
        expect(out.intact).toBe(true);
        // The next launch reads the live view and triggers, finds them
        // current, and neither recreates nor rebuilds anything of the title
        // index. (The schema version is no judge: the backup outbox drops and
        // recreates its own triggers at every launch.)
        expect(out.titleIndexWorkNextLaunch).toEqual([]);
        expect(out.sameIndexNextLaunch).toBe(true);
    });

    it('keeps the folded index right when a title is written, renamed or deleted', () => {
        const out = runOnSqlite<{ found: Found; intact: boolean }>(`
            ${TITLES}
            const sqlite = open(true);
            hooks.runMigrations(sqlite);
            addTitles(sqlite);
            sqlite.prepare('UPDATE content SET title = ? WHERE id = ?').run('Cœur fidèle', 6);
            sqlite.prepare('UPDATE content SET title = ? WHERE id = ?').run('Łowcy skarbów', 1);
            sqlite.prepare('DELETE FROM content WHERE id = ?').run(7);
            out.found = search(sqlite, ['coeur', 'hommes', 'fidele', 'lowcy', 'matrix', 'bialystok', 'weisse']);
            out.intact = intact(sqlite);
        `);

        expect(out.found).toEqual({
            coeur: [6],
            hommes: [],
            fidele: [6],
            lowcy: [1],
            matrix: [],
            bialystok: [],
            weisse: [8],
        });
        expect(out.intact).toBe(true);
    });

    it('folds in SQL exactly as the search folds in TypeScript', () => {
        const out = runOnSqlite<{ different: string[]; checked: number }>(`
            const sqlite = open(false);
            const fold = sqlite.prepare('SELECT ' + contentTitleFoldSql('v') + ' AS f FROM (SELECT ? AS v)');
            const letters = SEARCH_INDEX_LETTER_FOLDS.map(([letter]) => letter);
            const samples = [...letters, letters.join(' '), 'Le Cœur des hommes', 'ΕΛΛΆΔΑ Σήμερα', 'TF1 ᴴᴰ', 'Amélie', "Grey's Anatomy", 'Dragon Ball', ''];
            out.different = samples.filter((value) => fold.get(value).f !== foldSearchIndexLetters(value));
            out.checked = samples.length;
        `);

        expect(out.different).toEqual([]);
        expect(out.checked).toBeGreaterThan(100);
    });

    it('keeps a raw update trigger on a database whose index could not be folded', () => {
        // The tokenizer upgrade failed (or this SQLite refused it): the index
        // still reads content's raw titles. A narrowed trigger that wrote them
        // folded would 'delete' what the index never held, and corrupt it.
        const out = runOnSqlite<{
            update: string;
            intact: boolean;
            found: Found;
        }>(`
            const sqlite = open(true);
            hooks.narrowContentTitleFtsUpdateTrigger(sqlite);
            out.update = trigger(sqlite, 'content_title_fts_au');
            sqlite.prepare('UPDATE content SET title = ? WHERE id = ?').run('Cœur', 1);
            sqlite.prepare('UPDATE content SET title = ? WHERE id = ?').run('Łódź', 1);
            out.found = find(sqlite, ['łód', 'cœu']);
            out.intact = intact(sqlite);
        `);

        expect(out.update).toMatch(/AFTER UPDATE OF id, title ON content/);
        expect(out.update).not.toContain('replace(');
        expect(out.found).toEqual({ łód: [1], cœu: [] });
        expect(out.intact).toBe(true);
    });
});
