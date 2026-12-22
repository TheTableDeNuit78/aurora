import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Hugo, 20 Dec 2026 at 01:20: « il y a des titres etranger qui sont dans fr
// alors que pas de piste audio fr ? on peut eviter ce genre de truc »; his go
// at 01:25. On a real SQLite database, with the worker's functions: what the
// sound tracks of a title say shows it, or hides it, at once.
it('shows a title heard in French, and hides one whose file holds none', () => {
    const moduleUrl = (path: string) =>
        JSON.stringify(pathToFileURL(resolve(process.cwd(), path)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${moduleUrl('libs/shared/database/src/lib/connection.ts')});
        const filter = await import(${moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts')});
        const content = await import(${moduleUrl('apps/electron-backend/src/app/database/operations/content.operations.ts')});
        const listening = await import(${moduleUrl('apps/electron-backend/src/app/database/operations/french-audio-candidates.operations.ts')});
        const sounds = await import(${moduleUrl('apps/electron-backend/src/app/database/operations/sound-tracks.operations.ts')});
        const NOW = 1_800_000_000_000;
        const sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        hooks.runMigrations(sqlite);
        const db = drizzle(sqlite, { schema });
        const account = { name: 'Synthetic Source', type: 'xtream', serverUrl: 'http://synthetic.example:8080/', username: 'synthetic-user', password: 'synthetic-pass' };
        db.insert(schema.playlists).values([{ id: 'p1', ...account }]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'p1', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 2, playlistId: 'p1', xtreamId: 102, name: 'NL | Documentaire', type: 'movies' },
            { id: 3, playlistId: 'p1', xtreamId: 103, name: 'NL | Series', type: 'series' },
        ]).run();
        const film = (xtreamId, title, categoryId = 2) => ({ categoryId, xtreamId, title, type: 'movie', added: '17000000' + xtreamId });
        db.insert(schema.content).values([
            film(11, 'Synthetic Film One', 1),
            film(21, 'NL - Synthetic Hidden'),
            film(22, 'NL - Synthetic Kept'),
            film(23, 'NL - Synthetic Doubt'),
            film(24, 'NL - Synthetic Silent'),
            { categoryId: 3, xtreamId: 31, title: 'NL - Synthetic Saga', type: 'series', added: '1700000031' },
            { categoryId: 3, xtreamId: 32, title: 'NL - Synthetic Serial (MULTI)', type: 'series', added: '1700000032' },
        ]).run();
        const heard = (n, v = 'french') => ({ f: true, v, n, t: NOW - 1000 });
        listening.writeFrenchAudioVerdicts(db, 'p1', [
            ['movie:22', heard('NL - Synthetic Kept')],
            ['movie:23', heard('NL - Synthetic Doubt')],
            ['movie:24', heard('NL - Synthetic Silent')],
            ['series:31', heard('NL - Synthetic Saga')],
            ['series:32', heard('NL - Synthetic Serial (MULTI)', 'unknown')],
        ]);
        filter.registerContentLanguageFunctions(sqlite);
        filter.setFrenchContentOnlyFilter(true);
        const titles = async (type = 'movie') => (await content.getContent(db, 'p1', type)).map((r) => r.title).sort();
        const states = () => Object.fromEntries(sqlite.prepare('SELECT type, xtream_id AS id, state FROM heard_french_tracks ORDER BY type, xtream_id').all().map((r) => [r.type + ':' + r.id, r.state]));
        const changes = () => sqlite.prepare('SELECT total_changes() AS n').get().n;
        const tell = (type, xtreamId, languages, complete, playlistId = 'p1', at = NOW) =>
            sounds.noteSoundTracks(db, { playlistId, type, xtreamId, tracks: languages.map((language) => ({ language })), complete }, at);
        const out = {};
        out.before = await titles();

        // The player lists a French track of a hidden film: it shows.
        out.played = tell('movie', 21, ['eng', 'fre'], false);
        out.afterPlayed = await titles();
        const quiet = changes();
        out.playedAgain = tell('movie', 21, ['eng', 'fre'], false, 'p1', NOW + 5000);
        out.playedAgainWrites = changes() - quiet;

        // No French in the player's list: a doubt on a title kept, no verdict.
        out.doubt = tell('movie', 23, ['eng'], false);
        out.hiddenDoubt = tell('movie', 11, ['eng'], false);
        out.afterDoubt = await titles();
        out.doubtStates = states();

        // Its whole file without French: the title goes. A track that says
        // nothing decides nothing.
        out.whole = tell('movie', 23, ['eng', 'nld'], true);
        out.silent = tell('movie', 24, ['eng', 'und'], true);
        out.empty = tell('movie', 22, [], true);
        out.afterWhole = await titles();
        out.wholeStates = states();
        // Read: a later doubt writes nothing.
        const read = changes();
        tell('movie', 24, ['eng'], false);
        out.doubtAfterRead = changes() - read;

        // One episode: never against a sheet that read them all.
        out.seriesBefore = await titles('series');
        out.saga = tell('series', 31, ['eng'], true);
        out.serial = tell('series', 32, ['eng'], true);
        out.seriesAfter = await titles('series');

        // A title already ranged in French, one gone, an account gone.
        const none = changes();
        out.useless = [tell('movie', 11, ['eng', 'fre'], true), tell('movie', 999, ['fre'], true), tell('movie', 21, ['fre'], true, 'gone')];
        out.uselessWrites = changes() - none;

        // The account deleted then added again: its files are not read again.
        sqlite.prepare('DELETE FROM playlists').run();
        out.afterDelete = states();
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

    expect(out.before).toEqual([
        'NL - Synthetic Doubt',
        'NL - Synthetic Kept',
        'NL - Synthetic Silent',
        'Synthetic Film One',
    ]);
    expect(out.played).toBe(true);
    expect(out.afterPlayed).toContain('NL - Synthetic Hidden');
    // Each play tells the same: nothing more is written, nothing is sent.
    expect(out.playedAgain).toBe(false);
    expect(out.playedAgainWrites).toBe(0);

    expect([out.doubt, out.hiddenDoubt]).toEqual([false, false]);
    expect(out.afterDoubt).toContain('NL - Synthetic Doubt');
    expect(out.doubtStates).toEqual({ 'movie:23': 'doubt' });

    expect([out.whole, out.silent, out.empty]).toEqual([true, false, false]);
    expect(out.afterWhole).toEqual([
        'NL - Synthetic Hidden',
        'NL - Synthetic Kept',
        'NL - Synthetic Silent',
        'Synthetic Film One',
    ]);
    expect(out.wholeStates).toEqual({
        'movie:22': 'doubt',
        'movie:23': 'read',
        'movie:24': 'read',
    });
    expect(out.doubtAfterRead).toBe(0);

    expect(out.seriesBefore).toEqual([
        'NL - Synthetic Saga',
        'NL - Synthetic Serial (MULTI)',
    ]);
    expect([out.saga, out.serial]).toEqual([false, true]);
    expect(out.seriesAfter).toEqual(['NL - Synthetic Saga']);

    expect(out.useless).toEqual([false, false, false]);
    expect(out.uselessWrites).toBe(0);
    expect(out.afterDelete).toEqual({
        'movie:22': 'doubt',
        'movie:23': 'read',
        'movie:24': 'read',
        'series:31': 'read',
        'series:32': 'read',
    });
});
