import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * 4-17: the guide's full-text index reads `title`, `description` and
 * `category`. Its update trigger fired on every UPDATE of `epg_programs`, and
 * every refresh of a guide writes one: the import's upsert (epg-database.ts)
 * sets `stop`, `description`, `category`, `icon_url`, `rating` and
 * `episode_num` on each programme it already holds — the past days a feed
 * repeats —, so each of them was deleted then re-inserted in the index even
 * when nothing it reads had changed; the source_url backfill did the same, row
 * by row. Narrowing the column list alone would not do: the upsert names
 * `description` and `category` in its SET, so the trigger also asks whether
 * one of the indexed values really changed. Run on SQLite, as the app runs it
 * (better-sqlite3 is built for Electron).
 */

/** The trigger every database got before 12 Dec 2026. */
const LEGACY_UPDATE_TRIGGER = `CREATE TRIGGER IF NOT EXISTS epg_programs_au AFTER UPDATE ON epg_programs BEGIN
      INSERT INTO epg_programs_fts(epg_programs_fts, rowid, title, description, category)
      VALUES ('delete', old.id, old.title, old.description, old.category);
      INSERT INTO epg_programs_fts(rowid, title, description, category)
      VALUES (new.id, new.title, new.description, new.category);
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
                updateTrigger && statement.includes('epg_programs_au') ? updateTrigger : statement
            );
            for (const statement of [...statements, ...hooks.columnMigrationStatements]) {
                try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
            }
            sqlite.exec("INSERT INTO epg_channels (id, display_name, source_url) VALUES ('tf1', 'TF1', 'https://guide.invalid/a.xml'), ('arte', 'Arte', 'https://guide.invalid/a.xml')");
            const row = sqlite.prepare('INSERT INTO epg_programs (id, channel_id, start, stop, title, description, category, source_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
            row.run(1, 'tf1', '2026-12-12 20:00', '2026-12-12 21:00', 'Journal de vingt heures', 'Les informations du soir', 'Actualités', 'https://guide.invalid/a.xml');
            row.run(2, 'tf1', '2026-12-12 21:00', '2026-12-12 23:00', 'Le Grand Bleu', 'Un plongeur en apnée', 'Film', 'https://guide.invalid/a.xml');
            row.run(3, 'arte', '2026-12-12 20:00', '2026-12-12 21:00', 'Les volcans', 'Documentaire sur les volcans', 'Documentaire', null);
            row.run(4, 'arte', '2026-12-12 21:00', '2026-12-12 22:00', 'Concert', null, null, null);
            return sqlite;
        };
        const index = (sqlite) => sqlite.prepare("SELECT count(*) AS n, group_concat(id || ':' || hex(block), ',') AS d FROM (SELECT id, block FROM epg_programs_fts_data ORDER BY id)").get();
        const find = (sqlite, words) => Object.fromEntries(words.map((word) => [word,
            sqlite.prepare('SELECT rowid FROM epg_programs_fts WHERE epg_programs_fts MATCH ? ORDER BY rowid').all('"' + word + '"').map((r) => r.rowid)]));
        const intact = (sqlite) => { sqlite.prepare("INSERT INTO epg_programs_fts(epg_programs_fts, rank) VALUES ('integrity-check', 1)").run(); return true; };
        const trigger = (sqlite, name) => sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(name)?.sql ?? null;
        const schemaVersion = (sqlite) => sqlite.pragma('schema_version', { simple: true });
        // What a refresh of the same guide writes (the import's upsert sets every column it carries, the indexed ones
        // with the same values) and what the source_url backfill writes.
        const writeUnchangedIndexedColumns = (sqlite) => {
            sqlite.exec("UPDATE epg_programs SET stop = stop, description = description, category = category, icon_url = 'https://img.invalid/' || id, rating = '12', episode_num = '1.2.'");
            sqlite.exec("UPDATE epg_programs SET source_url = (SELECT source_url FROM epg_channels WHERE epg_channels.id = epg_programs.channel_id) WHERE source_url IS NULL");
            sqlite.exec("UPDATE epg_programs SET start = start, channel_id = channel_id");
        };
        const WORDS = ['journal', 'bleu', 'plongeur', 'volcans', 'documentaire', 'concert', 'film', 'actualités'];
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

const FOUND_AT_START = {
    journal: [1],
    bleu: [2],
    plongeur: [2],
    volcans: [3],
    documentaire: [3],
    concert: [4],
    film: [2],
    actualités: [1],
};

describe('the guide index update trigger re-indexes only what changed (4-17)', () => {
    it('leaves the index untouched when a refresh rewrites a programme with the same title, description and category', () => {
        const out = runOnSqlite<{
            unchanged: boolean;
            rows: number;
            intact: boolean;
            found: Found;
        }>(`
            const sqlite = open();
            const before = index(sqlite);
            writeUnchangedIndexedColumns(sqlite);
            out.unchanged = JSON.stringify(index(sqlite)) === JSON.stringify(before);
            out.rows = before.n;
            out.intact = intact(sqlite);
            out.found = find(sqlite, WORDS);
        `);

        expect(out.unchanged).toBe(true);
        expect(out.rows).toBeGreaterThan(0);
        expect(out.intact).toBe(true);
        expect(out.found).toEqual(FOUND_AT_START);
    });

    it('still re-indexes a title, a description, a category or an id that changes, null included', () => {
        const out = runOnSqlite<{ found: Found; intact: boolean }>(`
            const sqlite = open();
            sqlite.prepare('UPDATE epg_programs SET title = ? WHERE id = ?').run('Le Journal du soir', 1);
            sqlite.prepare('UPDATE epg_programs SET description = ? WHERE id = ?').run('Un apnéiste en mer', 2);
            sqlite.prepare('UPDATE epg_programs SET category = ?, description = description WHERE id = ?').run('Science', 3);
            sqlite.prepare('UPDATE epg_programs SET description = ? WHERE id = ?').run('Musique classique', 4);
            sqlite.prepare('UPDATE epg_programs SET category = NULL WHERE id = ?').run(2);
            sqlite.prepare('UPDATE epg_programs SET id = ? WHERE id = ?').run(99, 1);
            out.found = find(sqlite, ['journal', 'soir', 'plongeur', 'apnéiste', 'documentaire', 'science', 'musique', 'film']);
            out.intact = intact(sqlite);
        `);

        expect(out.found).toEqual({
            journal: [99],
            soir: [99],
            plongeur: [],
            apnéiste: [2],
            documentaire: [3],
            science: [3],
            musique: [4],
            film: [],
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
            // Hugo's database (read on 12 Dec 2026 at 07:51): the old trigger, 545 915 programmes.
            const sqlite = open(LEGACY_UPDATE_TRIGGER);
            out.legacy = trigger(sqlite, 'epg_programs_au');
            out.before = find(sqlite, WORDS);
            hooks.runMigrations(sqlite);
            out.after = find(sqlite, WORDS);
            out.narrowed = trigger(sqlite, 'epg_programs_au');
            const version = schemaVersion(sqlite);
            hooks.narrowEpgProgramsFtsUpdateTrigger(sqlite);
            out.unchangedSchemaOnSecondCall = schemaVersion(sqlite) === version;
            const indexBefore = index(sqlite);
            writeUnchangedIndexedColumns(sqlite);
            out.untouchedIndex = JSON.stringify(index(sqlite)) === JSON.stringify(indexBefore);
            out.intact = intact(sqlite);
        `);

        expect(out.legacy).toMatch(/AFTER UPDATE ON epg_programs BEGIN/);
        expect(out.before).toEqual(FOUND_AT_START);
        expect(out.after).toEqual(out.before);
        expect(out.narrowed).toMatch(
            /AFTER UPDATE OF id, title, description, category ON epg_programs\s+WHEN/
        );
        expect(out.unchangedSchemaOnSecondCall).toBe(true);
        expect(out.untouchedIndex).toBe(true);
        expect(out.intact).toBe(true);
    });

    it('keeps the index right through a deleted then re-imported programme', () => {
        const out = runOnSqlite<{
            insert: string;
            delete: string;
            found: Found;
            intact: boolean;
        }>(`
            const sqlite = open(LEGACY_UPDATE_TRIGGER);
            hooks.runMigrations(sqlite);
            out.insert = trigger(sqlite, 'epg_programs_ai');
            out.delete = trigger(sqlite, 'epg_programs_ad');
            sqlite.prepare('DELETE FROM epg_programs WHERE id = ?').run(2);
            sqlite.prepare('INSERT INTO epg_programs (id, channel_id, start, stop, title, description, category) VALUES (5, ?, ?, ?, ?, ?, ?)')
                .run('tf1', '2026-12-12 21:00', '2026-12-12 23:00', 'Le Grand Bleu', 'Un plongeur en apnée', 'Film');
            out.found = find(sqlite, ['bleu', 'plongeur', 'film']);
            out.intact = intact(sqlite);
        `);

        expect(out.insert).toMatch(/AFTER INSERT ON epg_programs/);
        expect(out.delete).toMatch(/AFTER DELETE ON epg_programs/);
        expect(out.found).toEqual({ bleu: [5], plongeur: [5], film: [5] });
        expect(out.intact).toBe(true);
    });
});
