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

type Found = Record<string, number[]>;

function runOnSqlite<T>(body: string): T {
    const connectionUrl = pathToFileURL(
        resolve(__dirname, 'connection.ts')
    ).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(connectionUrl)});
        console.log = () => undefined;
        console.warn = () => undefined;
        const LEGACY_UPDATE_TRIGGER = ${JSON.stringify(LEGACY_UPDATE_TRIGGER)};
        const open = (updateTrigger) => {
            const sqlite = new Database(':memory:');
            const statements = hooks.createTableStatements.map((statement) =>
                updateTrigger && statement.includes('content_title_fts_au') ? updateTrigger : statement
            );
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
        // What the backdrop fill, the detail page and the migrations write.
        const writeNonTitleColumns = (sqlite) => {
            sqlite.prepare("UPDATE content SET backdrop_url = 'https://img.invalid/' || id WHERE id = ?").run(3);
            sqlite.exec("UPDATE content SET tmdb_id = id, release_year = 1999, original_title = 'o' || id");
            sqlite.exec('UPDATE content SET category_id = category_id, added = added');
        };
        const WORDS = ['matrix', 'breaking', 'bad', 'amelie', 'annecy', 'point'];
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
            const sqlite = open(LEGACY_UPDATE_TRIGGER);
            hooks.upgradeContentTitleFtsTokenizer(sqlite);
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
            const sqlite = open(LEGACY_UPDATE_TRIGGER);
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
