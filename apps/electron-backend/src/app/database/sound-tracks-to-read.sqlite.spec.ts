import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Hugo, 20 Dec 2026 at 01:21: « analyse les pistes audio pour chaque nouveau
// film nan? en arriere plan ». On a real SQLite database: which files are
// read next, and never twice.
it('gives the titles kept for their French, the doubted then the newest, until their file is read', () => {
    const moduleUrl = (path: string) =>
        JSON.stringify(pathToFileURL(resolve(process.cwd(), path)).href);
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${moduleUrl('libs/shared/database/src/lib/connection.ts')});
        const listening = await import(${moduleUrl('apps/electron-backend/src/app/database/operations/french-audio-candidates.operations.ts')});
        const sounds = await import(${moduleUrl('apps/electron-backend/src/app/database/operations/sound-tracks.operations.ts')});
        const filter = await import(${moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts')});
        const NOW = 1_800_000_000_000;
        const STARTED = Date.now();
        const sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        hooks.runMigrations(sqlite);
        const db = drizzle(sqlite, { schema });
        const account = { name: 'Synthetic Source', type: 'xtream', serverUrl: 'http://synthetic.example:8080/', username: 'synthetic-user', password: 'synthetic-pass', userAgent: 'Synthetic/1.0' };
        db.insert(schema.playlists).values([
            { id: 'p1', ...account },
            { id: 'p2', ...account, serverUrl: 'http://other.example', password: '' },
            { id: 'p3', ...account, serverUrl: 'http://third.example' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'p1', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 2, playlistId: 'p1', xtreamId: 102, name: 'NL | Documentaire', type: 'movies' },
            { id: 3, playlistId: 'p1', xtreamId: 103, name: 'NL | Series', type: 'series' },
            { id: 4, playlistId: 'p2', xtreamId: 102, name: 'NL | Documentaire', type: 'movies' },
        ]).run();
        const film = (xtreamId, title, categoryId = 2) => ({ categoryId, xtreamId, title, type: 'movie', added: '17000000' + xtreamId });
        const serie = (xtreamId, title) => ({ categoryId: 3, xtreamId, title, type: 'series', added: '17000000' + xtreamId });
        db.insert(schema.content).values([
            film(11, 'FR - Synthetic French', 1),
            film(21, 'NL - Kept'),
            film(22, 'NL - Kept Newer'),
            film(23, 'NL - Doubt'),
            film(24, 'NL - Read'),
            film(25, 'NL - Renamed Since'),
            film(26, 'NL - Hidden'),
            film(27, 'NL - Named (MULTI)'),
            serie(31, 'NL - Saga Its Sheet Says French'),
            serie(32, 'NL - Serial (MULTI)'),
            film(41, 'NL - No Password', 4),
        ]).run();
        const heard = (n, v = 'french', f = true) => ({ f, v, n, t: NOW - 1000 });
        listening.writeFrenchAudioVerdicts(db, 'p1', [
            ['movie:11', heard('FR - Synthetic French')],
            ['movie:21', heard('NL - Kept')],
            ['movie:22', heard('NL - Kept Newer')],
            ['movie:23', heard('NL - Doubt')],
            ['movie:24', heard('NL - Read')],
            ['movie:25', heard('NL - Its Old Name')],
            ['movie:26', heard('NL - Hidden', 'other', false)],
            ['movie:27', heard('NL - Named (MULTI)', 'unknown')],
            ['movie:28', heard('NL - Gone')],
            ['series:31', heard('NL - Saga Its Sheet Says French')],
            ['series:32', heard('NL - Serial (MULTI)', 'unknown')],
        ]);
        listening.writeFrenchAudioVerdicts(db, 'p2', [['movie:41', heard('NL - No Password')]]);
        const tell = (xtreamId, language, complete) =>
            sounds.noteSoundTracks(db, { playlistId: 'p1', type: 'movie', xtreamId, tracks: [{ language }], complete }, NOW);
        tell(23, 'eng', false);
        tell(24, 'und', true);
        const keys = (limit = 30, except = []) =>
            sounds.soundTracksToRead(db, limit, except).flatMap((a) => a.titles.map((t) => a.playlistId + ' ' + t.type + ':' + t.xtreamId));
        const out = {};
        out.first = sounds.soundTracksToRead(db, 30, []).map(({ titles, ...rest }) => rest);
        out.all = keys();
        out.two = keys(2);
        out.without = keys(30, ['movie:23', 'movie:27']);
        // Read, whatever it says: never asked again. Renamed: once more.
        tell(23, 'fre', true);
        tell(22, 'und', true);
        out.afterReading = keys();
        sqlite.prepare("UPDATE content SET title = 'NL - Read Again' WHERE xtream_id = 24").run();
        listening.writeFrenchAudioVerdicts(db, 'p1', [['movie:24', heard('NL - Read Again')]]);
        out.renamed = keys();
        // Its French copy is listed in its place: its file says nothing new.
        filter.registerContentLanguageFunctions(sqlite);
        filter.setFrenchContentOnlyFilter(true);
        db.insert(schema.content).values([film(51, 'FR - Kept', 1)]).run();
        out.beforeCopy = keys();
        await listening.getFrenchAudioCandidates(db);
        out.copied = keys();
        // A hidden title whose sheet says French is spoken: after the doubted,
        // the newest first among those shown, until its file is read.
        tell(27, 'eng', false);
        db.insert(schema.content).values([film(61, 'NL - Likely'), film(62, 'NL - Likely Newer'), film(63, 'NL - Silent')]).run();
        const silent = (n, likely) => ({ f: false, v: 'unknown', n, t: NOW - 1000, ...(likely ? { likely } : {}) });
        listening.writeFrenchAudioVerdicts(db, 'p1', [
            ['movie:61', silent('NL - Likely', true)],
            ['movie:62', silent('NL - Likely Newer', true)],
            ['movie:63', silent('NL - Silent')],
        ]);
        out.likely = keys();
        out.hidden = filter.leftOutXtreamIds('p1', 'movie');
        out.shown = tell(62, 'fre', true);
        tell(61, 'dut', true);
        out.likelyRead = keys();
        // Read again later, its sheet still says it: its file is not.
        listening.writeFrenchAudioVerdicts(db, 'p1', [['movie:61', silent('NL - Likely', true)]]);
        out.readAgain = keys();
        // Its first pass wrote when the languages spoken began to be kept; the
        // next ones read again the silent films of before, and only them.
        const SINCE = "key = 'aurora:spoken-languages-since'";
        const since = () => Number(sqlite.prepare('SELECT value FROM app_state WHERE ' + SINCE).get().value);
        out.sinceIsNow = since() >= STARTED && since() <= Date.now();
        sqlite.prepare('UPDATE app_state SET value = ? WHERE ' + SINCE).run('1700000000000');
        db.insert(schema.content).values([film(71, 'NL - Silent Before'), film(72, 'NL - Silent Since')]).run();
        listening.writeFrenchAudioVerdicts(db, 'p1', [
            ['movie:71', { ...silent('NL - Silent Before'), t: 1_699_999_999_999 }],
            ['movie:72', { ...silent('NL - Silent Since'), t: 1_700_000_000_000 }],
        ]);
        out.readOnceMore = (await listening.getFrenchAudioCandidates(db))
            .flatMap((a) => a.candidates).filter((c) => c.step === 5).map((c) => c.xtreamId);
        out.sinceKept = since();
        // Played in French, then without it: its file is now read first.
        db.insert(schema.content).values([film(73, 'NL - Likely Played')]).run();
        listening.writeFrenchAudioVerdicts(db, 'p1', [['movie:73', silent('NL - Likely Played', true)]]);
        const stateOf = (id) => sqlite.prepare('SELECT state FROM heard_french_tracks WHERE xtream_id = ?').get(id).state;
        tell(73, 'fre', false);
        out.played = [stateOf(73)];
        tell(73, 'eng', false);
        out.played.push(stateOf(73));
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

    // An account without its password cannot open a file; one with nothing
    // left is not asked for its place.
    expect(out.first).toEqual([
        {
            playlistId: 'p1',
            serverUrl: 'http://synthetic.example:8080/',
            username: 'synthetic-user',
            password: 'synthetic-pass',
            userAgent: 'Synthetic/1.0',
        },
    ]);
    expect(out.all).toEqual([
        'p1 movie:23',
        'p1 series:32',
        'p1 movie:27',
        'p1 movie:22',
        'p1 movie:21',
    ]);
    expect(out.two).toEqual(['p1 movie:23', 'p1 series:32']);
    expect(out.without).toEqual(['p1 series:32', 'p1 movie:22', 'p1 movie:21']);
    expect(out.afterReading).toEqual([
        'p1 series:32',
        'p1 movie:27',
        'p1 movie:21',
    ]);
    expect(out.renamed).toContain('p1 movie:24');
    expect(out.beforeCopy).toEqual(out.renamed);
    expect(out.copied).toEqual(
        out.renamed.filter((key: string) => key !== 'p1 movie:21')
    );
    const doubted = 'p1 movie:27';
    const others = out.copied.filter((key: string) => key !== doubted);
    expect(others).toHaveLength(out.copied.length - 1);
    expect(out.likely).toEqual([
        doubted,
        'p1 movie:62',
        'p1 movie:61',
        ...others,
    ]);
    // French in its file: it is shown from then on.
    expect(out.shown).toBe(true);
    expect(out.likelyRead).toEqual([doubted, ...others]);
    expect(out.readAgain).toEqual(out.likelyRead);
    expect(out.sinceIsNow).toBe(true);
    expect(out.readOnceMore).toEqual([71]);
    expect(out.sinceKept).toBe(1_700_000_000_000);
    expect(out.played).toEqual(['likely', 'doubt']);
});
