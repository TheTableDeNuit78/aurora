import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const moduleUrl = (path: string) =>
    pathToFileURL(resolve(process.cwd(), path)).href;

// 3R-AUSSI-EN-FRANCAIS-TITRE-TMDB (Hugo, 20 Dec 2026 at 01:55: « voir si on
// peut pas mettre un titre français avec le TMDB »): the matcher now reads a
// title of another language in its own, and by its poster. The verdicts of the
// one before are asked again, once: its misses, and the titles heard in French
// it matched without a name — 17 of 213 were another film —, by a search:
// their number would only give that other film again.
describe('the titles heard in French, after a matcher change', () => {
    let out: {
        year: number;
        candidates: Array<Record<string, unknown>>;
        box: string[];
        after: string[];
    };

    beforeAll(() => {
        const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        const playlists = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/playlist.operations.ts'))});
        const titles = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/tmdb-card-titles.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        filter.registerContentLanguageFunctions(sqlite);
        filter.setFrenchContentOnlyFilter(true);
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([{ id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream' }]).run();
        db.insert(schema.categories).values([{ id: 1, playlistId: 'synthetic-x', xtreamId: 101, name: 'VOD | Action', type: 'movies' }]).run();
        const HOUR = 60 * 60 * 1000;
        const change = Date.parse(titles.CARD_TITLE_MISSES_STALE_BEFORE);
        const now = change + 2 * HOUR;
        const year = new Date(now).getUTCFullYear();
        // [title, TMDB's number, its name, hours from the change, heard in French]
        const cards = [
            ['PL - Synthetic Cisza (2020)', 1, null, -1, true],
            ['PL - Synthetic Recent (' + year + ')', 2, null, -100, true],
            ['PL - Synthetic Named (2020)', 3, 'Nommé', -1, true],
            ['PL - Synthetic Read Since (2020)', 4, null, 1, true],
            ['PL - Synthetic Miss (2020)', null, null, -1, true],
            ['PL - Synthetic New Miss (2020)', null, null, 1, true],
            ['FR - Synthetic Same Name (2020)', 5, null, -1, false],
            ['FR - Synthetic Recent (' + year + ')', 6, null, -100, false],
        ];
        const write = sqlite.prepare('insert or replace into tmdb_metadata (media_type, lookup_key, language, tmdb_id, payload, fetched_at) values (?, ?, ?, ?, ?, ?)');
        const judged = (title, tmdbId, name, hours) => {
            const at = new Date(change + hours * HOUR).toISOString();
            write.run('movie', 'cardTitle:' + title, 'fr-FR', tmdbId, name, at);
            write.run('movie', 'cardOriginal:' + title, 'fr-FR', tmdbId, null, at);
        };
        const heard = {};
        cards.forEach(([title, tmdbId, name, hours, inFrench], index) => {
            const xtreamId = 11 + index;
            db.insert(schema.content).values([{ id: xtreamId, categoryId: 1, xtreamId, title, type: 'movie', added: String(1700000000 + index) }]).run();
            judged(title, tmdbId, name, hours);
            if (inFrench) heard['movie:' + xtreamId] = { f: true, v: 'french', n: title, t: 5 };
        });
        await playlists.setAppState(db, 'aurora:heard-french:synthetic-x', JSON.stringify(heard));
        const read = () => titles.getTmdbCardTitleCandidates(db, 'fr-FR', 20, now);
        const out = { year, candidates: await read() };
        // « Seulement le français » off: the whole catalogue shows, and only
        // the misses are asked again — thousands of matches have no name.
        filter.setFrenchContentOnlyFilter(false);
        out.box = (await read()).map((c) => c.title).sort();
        filter.setFrenchContentOnlyFilter(true);
        for (const { title } of out.candidates) judged(title, 9, null, 1.5);
        out.after = (await read()).map((c) => c.title);
        console.log(JSON.stringify(out));
        sqlite.close();
    `;
        out = JSON.parse(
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
        // Electron's Node, started for the run: a loaded machine takes long.
    }, 120_000);

    const asked = (title: string) =>
        out.candidates.find((candidate) => candidate['title'] === title);

    it('searches again the matches without a name, never by their number', () => {
        for (const title of [
            'PL - Synthetic Cisza (2020)',
            `PL - Synthetic Recent (${out.year})`,
        ]) {
            expect(asked(title)).toEqual({ title, type: 'movie' });
        }
    });

    it('and the misses, as after every matcher change', () => {
        expect(asked('PL - Synthetic Miss (2020)')).toBeDefined();
        expect(asked('PL - Synthetic New Miss (2020)')).toBeUndefined();
    });

    it('not the named ones, those read since, nor the French titles', () => {
        expect(asked('PL - Synthetic Named (2020)')).toBeUndefined();
        expect(asked('PL - Synthetic Read Since (2020)')).toBeUndefined();
        expect(asked('FR - Synthetic Same Name (2020)')).toBeUndefined();
        // C419 B, as before: a recent French title, by its number.
        const recent = `FR - Synthetic Recent (${out.year})`;
        expect(asked(recent)).toEqual({
            title: recent,
            type: 'movie',
            tmdbId: 6,
        });
    });

    it('once: their new verdict is kept as any other', () => {
        expect(out.after).toEqual([]);
    });

    it('the misses alone when every language shows', () => {
        expect(out.box).toEqual(
            [
                'PL - Synthetic Miss (2020)',
                `FR - Synthetic Recent (${out.year})`,
                `PL - Synthetic Recent (${out.year})`,
            ].sort()
        );
    });
});
