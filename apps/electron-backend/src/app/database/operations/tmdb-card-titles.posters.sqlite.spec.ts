import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// C161 c (Hugo, 28 Nov 2026 at 01:30: « 161 C »), on a real SQLite database
// with the worker's functions: the poster of a confident match is kept beside
// its name (`cardPoster:`), read back for the cards left on their letters, in
// their order; a title matched before posters were kept is asked by its TMDB
// number; one never judged waits; a miss takes a stale poster away.
it('keeps the poster of each confident match and tells each dead card what it knows', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const titles = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/tmdb-card-titles.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        const NEMO = { title: 'FR - Le Monde de Nemo (2003)', type: 'movie' };
        const DUNE = { title: 'FR - Dune (2021)', type: 'movie' };
        const MISS = { title: 'FR - Inconnu (2020)', type: 'movie' };
        const BEAR = { title: 'The Bear', type: 'series' };
        const NEVER = { title: 'FR - Jamais vu (2020)', type: 'movie' };
        const NEMO_SERIES = { title: NEMO.title, type: 'series' };
        const out = {};
        out.saved = await titles.setTmdbCardTitles(db, 'fr-FR', [
            { ...NEMO, tmdbId: 12, name: null, poster: '/nemo.jpg' },
            { ...DUNE, tmdbId: 438631, name: null, poster: null },
            { ...MISS, tmdbId: null, name: null, poster: null },
            // Written before posters were kept: no poster word at all.
            { ...BEAR, tmdbId: 136315, name: 'The Bear : Sur le grill' },
        ]);
        const read = async (language = 'fr-FR') =>
            titles.getTmdbCardPosters(db, language, [NEMO, DUNE, MISS, BEAR, NEVER, NEMO_SERIES]);
        out.first = await read();
        out.otherLanguage = await read('en-US');
        out.none = await titles.getTmdbCardPosters(db, 'fr-FR', []);
        out.names = (await titles.getTmdbCardTitles(db, 'fr-FR')).sort();
        // A verdict without a poster word keeps the poster written before.
        await titles.setTmdbCardTitles(db, 'fr-FR', [{ ...NEMO, tmdbId: 12, name: 'Le Monde de Nemo' }]);
        out.kept = (await titles.getTmdbCardPosters(db, 'fr-FR', [NEMO]))[0];
        // Asked by its number: its poster joins its name.
        await titles.setTmdbCardTitles(db, 'fr-FR', [{ ...BEAR, tmdbId: 136315, name: 'The Bear : Sur le grill', poster: '/bear.jpg' }]);
        out.asked = (await titles.getTmdbCardPosters(db, 'fr-FR', [BEAR]))[0];
        // Matched to another film, its poster not told: never the old one,
        // the new number is asked instead.
        await titles.setTmdbCardTitles(db, 'fr-FR', [{ ...NEMO, tmdbId: 13, name: null }]);
        out.otherFilm = (await titles.getTmdbCardPosters(db, 'fr-FR', [NEMO]))[0];
        // No longer a confident match a month later: its poster goes with it.
        await titles.setTmdbCardTitles(db, 'fr-FR', [{ ...NEMO, tmdbId: null, name: null }]);
        out.missLater = (await titles.getTmdbCardPosters(db, 'fr-FR', [NEMO]))[0];
        out.namesAfter = (await titles.getTmdbCardTitles(db, 'fr-FR')).sort();
        out.many = (await titles.getTmdbCardPosters(db, 'fr-FR', Array.from({ length: 450 }, (_, index) => ({ title: 'FR - Synthetic ' + index + ' (2020)', type: 'movie' })))).length;
        console.log(JSON.stringify(out));
        sqlite.close();
    `;
    const out = JSON.parse(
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

    // Four verdicts saved, whatever their poster.
    expect(out.saved).toEqual({ success: true, saved: 4 });
    const poster = (path: string) => ({ path, askId: null, judged: true });
    const none = { path: null, askId: null, judged: true };
    const waits = { path: null, askId: null, judged: false };
    expect(out.first).toEqual([
        poster('/nemo.jpg'),
        // TMDB has no poster for it, or no confident match: the letters.
        none,
        none,
        // Matched before posters were kept: asked by its number, once.
        { path: null, askId: 136315, judged: true },
        // Never judged, or judged only as the other type: the pass decides.
        waits,
        waits,
    ]);
    expect(out.otherLanguage).toEqual([
        waits,
        waits,
        waits,
        waits,
        waits,
        waits,
    ]);
    expect(out.none).toEqual([]);
    // The posters are no names: the cards' names and the searches skip them.
    expect(out.names).toEqual([['The Bear', 'The Bear : Sur le grill']]);
    expect(out.kept).toEqual(poster('/nemo.jpg'));
    expect(out.asked).toEqual(poster('/bear.jpg'));
    expect(out.otherFilm).toEqual({ path: null, askId: 13, judged: true });
    expect(out.missLater).toEqual(none);
    expect(out.namesAfter).toEqual([['The Bear', 'The Bear : Sur le grill']]);
    // At most 200 titles a call: the cards ask no more at once.
    expect(out.many).toBe(200);
});
