import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * H26 4-8 (27 Nov 2026): under Electron a sheet's head drew its backdrop and
 * year only once the provider's detail came. A series' list sends its
 * backdrop: the import keeps it, and one row read on its own carries it, with
 * the year a detail kept — the catalog read whole does not (25,435 series of
 * one account). Against an initialized SQLite, through the real import.
 */
describe('a title row, imported then read on its own (real SQLite)', () => {
    const SQLITE_MAX_VARIABLE_NUMBER = 32_766;

    function run(): {
        rows: Array<{
            id: number;
            type: string;
            backdrop: string | null;
            year: number | null;
        }>;
        favorites: Array<{ id: number; conflict: number }>;
        insert: { maxPerRow: number; maxTotal: number; maxTuples: number };
        seriesRow: Record<string, unknown>;
        filmRow: Record<string, unknown>;
        listKeys: string[];
    } {
        const url = (file: string) => pathToFileURL(resolve(file)).href;
        const script = `
            const { default: Database } = await import('better-sqlite3');
            const { drizzle } = await import('drizzle-orm/better-sqlite3');
            const schema = await import('@iptvnator/shared/database/schema');
            const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(url('libs/shared/database/src/lib/connection.ts'))});
            const { saveContent, getContent } = await import(${JSON.stringify(url(join(__dirname, 'content.operations.ts')))});
            const { saveCategories } = await import(${JSON.stringify(url(join(__dirname, 'category.operations.ts')))});
            const { getContentByXtreamId } = await import(${JSON.stringify(url(join(__dirname, 'content-identity-lookup.ts')))});
            const { reconcileCompletedFavoriteCatalog } = await import(${JSON.stringify(url(join(__dirname, 'favorite-catalog.ts')))});
            const sqlite = new Database(':memory:');
            for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
                try { sqlite.exec(statement); } catch (error) {
                    if (!String(error).includes('duplicate column name')) throw error;
                }
            }
            // Every content INSERT: the parameters each row binds, and all.
            const inserts = [];
            const prepare = sqlite.prepare.bind(sqlite);
            sqlite.prepare = (source) => {
                if (/^\\s*insert into "content"/i.test(source)) {
                    const tuples = source.slice(source.search(/ values /i) + 8).split(/\\)\\s*,\\s*\\(/);
                    const counts = tuples.map((tuple) => (tuple.match(/\\?/g) || []).length);
                    inserts.push({ perRow: Math.max(...counts), total: counts.reduce((a, b) => a + b, 0), tuples: tuples.length });
                }
                return prepare(source);
            };
            const db = drizzle(sqlite, { schema });
            db.insert(schema.playlists).values({ id: 'p', name: 'Synthetic source', type: 'xtream' }).run();
            await saveCategories(db, 'p', [{ category_id: '1', category_name: 'Synthetic series' }], 'series');
            await saveCategories(db, 'p', [{ category_id: '2', category_name: 'Synthetic films' }], 'movies');
            await saveCategories(db, 'p', [{ category_id: '3', category_name: 'Synthetic channels' }], 'live');
            // Two favorites saved before the import: one without a year, one
            // with the year its detail gave (2019) where the list says 2018.
            db.insert(schema.favorites).values([
                { playlistId: 'p', xtreamId: 1, type: 'series', title: 'Synthetic Series 1' },
                { playlistId: 'p', xtreamId: 2, type: 'series', title: 'Synthetic Series 2', releaseYear: 2019 },
            ]).run();
            const backdrop = (i) =>
                i === 3 ? '  https://img.example/b-text.jpg  '
                : i === 4 ? ['', '  ', 'https://img.example/b-third.jpg']
                : i === 5 ? []
                : i === 6 ? [42, null]
                : ['https://img.example/b' + i + '.jpg', 'https://img.example/other.jpg'];
            const series = Array.from({ length: 5000 }, (_, at) => ({
                category_id: '1', series_id: at + 1, name: 'Synthetic Series ' + (at + 1),
                cover: 'https://img.example/p' + (at + 1) + '.jpg',
                backdrop_path: backdrop(at + 1), releaseDate: '2018-05-01', year: '2018',
            }));
            await saveContent(db, 'p', series, 'series');
            await saveContent(db, 'p', [{ category_id: '2', stream_id: 7, name: 'Synthetic Film', stream_icon: 'https://img.example/f.jpg', backdrop_path: ['https://img.example/film.jpg'], year: '2018' }], 'movie');
            await saveContent(db, 'p', [{ category_id: '3', stream_id: 8, name: 'Synthetic Channel', stream_icon: 'https://img.example/c.jpg', backdrop_path: ['https://img.example/live.jpg'] }], 'live');
            for (const type of ['series', 'movie', 'live']) {
                await reconcileCompletedFavoriteCatalog(db, 'xtream-import-status:p:' + type, 'completed');
            }
            // What a detail opened before kept on the film's row.
            sqlite.prepare("UPDATE content SET backdrop_url = 'https://img.example/kept.jpg', release_year = 2017 WHERE xtream_id = 7 AND type = 'movie'").run();
            const rows = sqlite.prepare(
                'SELECT xtream_id AS id, type, backdrop_url AS backdrop, release_year AS year FROM content WHERE xtream_id <= 8 ORDER BY type, xtream_id'
            ).all();
            const favorites = sqlite.prepare('SELECT xtream_id AS id, identity_conflict AS conflict FROM favorites ORDER BY xtream_id').all();
            const insert = inserts.reduce((max, one) => one.total > max.maxTotal
                ? { maxPerRow: Math.max(max.maxPerRow, one.perRow), maxTotal: one.total, maxTuples: one.tuples }
                : { ...max, maxPerRow: Math.max(max.maxPerRow, one.perRow) }, { maxPerRow: 0, maxTotal: 0, maxTuples: 0 });
            const seriesRow = await getContentByXtreamId(db, 1, 'p', 'series');
            const filmRow = await getContentByXtreamId(db, 7, 'p', 'movie');
            const listKeys = Object.keys((await getContent(db, 'p', 'series'))[0] ?? {});
            sqlite.close();
            console.log(JSON.stringify({ rows, favorites, insert, seriesRow, filmRow, listKeys }));
        `;
        return JSON.parse(
            execFileSync(
                createRequire(__filename)('electron'),
                ['--import', 'tsx', '--eval', script],
                {
                    cwd: process.cwd(),
                    encoding: 'utf8',
                    stdio: 'pipe',
                    timeout: 60_000,
                    env: {
                        ...process.env,
                        ELECTRON_RUN_AS_NODE: '1',
                        TSX_TSCONFIG_PATH: resolve('tsconfig.base.json'),
                    },
                }
            )
        );
    }

    let result: ReturnType<typeof run>;
    beforeAll(() => {
        result = run();
    }, 65_000);

    it("keeps a series' list backdrop — the first non-empty one — and no list year", () => {
        expect(result.rows.filter((row) => row.type === 'series')).toEqual([
            {
                id: 1,
                type: 'series',
                backdrop: 'https://img.example/b1.jpg',
                year: null,
            },
            {
                id: 2,
                type: 'series',
                backdrop: 'https://img.example/b2.jpg',
                year: null,
            },
            {
                id: 3,
                type: 'series',
                backdrop: 'https://img.example/b-text.jpg',
                year: null,
            },
            {
                id: 4,
                type: 'series',
                backdrop: 'https://img.example/b-third.jpg',
                year: null,
            },
            { id: 5, type: 'series', backdrop: null, year: null },
            { id: 6, type: 'series', backdrop: null, year: null },
            {
                id: 7,
                type: 'series',
                backdrop: 'https://img.example/b7.jpg',
                year: null,
            },
            {
                id: 8,
                type: 'series',
                backdrop: 'https://img.example/b8.jpg',
                year: null,
            },
        ]);
    });

    it('keeps no list backdrop for a film or a channel', () => {
        expect(result.rows.filter((row) => row.type !== 'series')).toEqual([
            { id: 8, type: 'live', backdrop: null, year: null },
            // Kept by « a detail opened before », not by the list.
            {
                id: 7,
                type: 'movie',
                backdrop: 'https://img.example/kept.jpg',
                year: 2017,
            },
        ]);
    });

    it('leaves both saved favorites confirmed: no list year can contradict them', () => {
        expect(result.favorites).toEqual([
            { id: 1, conflict: 0 },
            { id: 2, conflict: 0 },
        ]);
    });

    it("binds each row's parameters, every statement under SQLite's limit", () => {
        // The backdrop is the twelfth column a series row supplies.
        expect(result.insert.maxPerRow).toBe(12);
        expect(result.insert.maxTotal).toBe(
            result.insert.maxPerRow * result.insert.maxTuples
        );
        expect(result.insert.maxTotal).toBeLessThan(SQLITE_MAX_VARIABLE_NUMBER);
    });

    it('reads one row with its backdrop and year, the whole catalog without them', () => {
        expect(result.seriesRow).toEqual(
            expect.objectContaining({
                xtream_id: 1,
                backdrop_url: 'https://img.example/b1.jpg',
                release_year: null,
            })
        );
        expect(result.filmRow).toEqual(
            expect.objectContaining({
                xtream_id: 7,
                backdrop_url: 'https://img.example/kept.jpg',
                release_year: 2017,
            })
        );
        expect(result.listKeys).toEqual(
            expect.arrayContaining(['xtream_id', 'title', 'poster_url'])
        );
        expect(result.listKeys).not.toContain('backdrop_url');
        expect(result.listKeys).not.toContain('release_year');
    });
});
