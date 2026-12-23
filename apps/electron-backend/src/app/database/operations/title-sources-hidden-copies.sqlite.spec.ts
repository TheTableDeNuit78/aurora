import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// C614 A (Hugo, 21 Dec 2026 at 22:11: « sil y a un choix ou autre vous prenez
// le meilleurs »), the half of 3R-DEUX-COPIES-ETRANGERES-EN-FRANCAIS-F4 never
// made (« les autres dans « Autres versions » »): under « N'afficher que le
// français », the copy a film heard in French leaves the lists for is offered
// in the « Sources » of the one that stays. On a real SQLite database with the
// worker's functions, the copies found by the listening's own pass.
it('offers in the sources the copy the French-only option hides beside the open film', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const store = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/heard-french-store.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        const candidates = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/french-audio-candidates.operations.ts'))});
        const content = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content.operations.ts'))});
        const { findTitleSources } = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/title-sources.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        store.ensureHeardFrenchTable(sqlite);
        // Every statement asked, for the plans at the end.
        const asked = new Set();
        const prepare = sqlite.prepare.bind(sqlite);
        sqlite.prepare = (text) => { asked.add(text); return prepare(text); };
        filter.registerContentLanguageFunctions(sqlite);
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([
            { id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream', serverUrl: 'http://synthetic-x.example', username: 'u', password: 'p' },
            { id: 'synthetic-y', name: 'Synthetic Other', type: 'xtream', serverUrl: 'http://synthetic-y.example', username: 'u', password: 'p' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-x', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 2, playlistId: 'synthetic-x', xtreamId: 102, name: 'NL | Documentaire', type: 'movies' },
            { id: 4, playlistId: 'synthetic-x', xtreamId: 104, name: 'AR | Films', type: 'movies' },
            { id: 6, playlistId: 'synthetic-x', xtreamId: 106, name: 'VOD | HD', type: 'movies' },
            { id: 5, playlistId: 'synthetic-y', xtreamId: 201, name: 'FR | Films', type: 'movies' },
        ]).run();
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: 'FR - Synthetic Heat (1995)', type: 'movie', added: '1700000011' },
            { id: 12, categoryId: 6, xtreamId: 12, title: 'FR - Synthetic Heat (1995)', type: 'movie', added: '1700000012' },
            { id: 13, categoryId: 2, xtreamId: 13, title: 'NL - Synthetic Heat (1995)', type: 'movie', added: '1700000013' },
            { id: 14, categoryId: 2, xtreamId: 14, title: 'NL - Synthetic Ghosts', type: 'movie', added: '1700000014' },
            { id: 17, categoryId: 4, xtreamId: 17, title: 'AR - Synthetic Twin (2001)', type: 'movie', added: '1700000017' },
            { id: 18, categoryId: 2, xtreamId: 18, title: 'NL - Synthetic Twin (2001)', type: 'movie', added: '1700000018' },
            { id: 31, categoryId: 5, xtreamId: 31, title: 'FR - Synthetic Heat (1995)', type: 'movie', added: '1700000031' },
        ]).run();
        filter.setFrenchContentOnlyFilter(true);
        // What the sheet of the film \`xtreamId\` of synthetic-x is offered.
        const sources = async (title, xtreamId, extra = {}) =>
            (await findTitleSources(db, { title, excludePlaylistId: 'synthetic-x', currentContentId: xtreamId, ...extra }))
                .map((s) => s.playlistId + ':' + s.xtreamId + ' ' + s.matchConfidence + ' ' + s.title + ' [' + s.categoryNames.join(', ') + ']');
        const films = async () => (await content.getContent(db, 'synthetic-x', 'movie')).map((r) => r.xtream_id).sort((a, b) => a - b);
        const heat = 'FR - Synthetic Heat (1995)';
        const twin = 'AR - Synthetic Twin (2001)';
        const heard = (n) => ({ f: true, v: 'french', n, t: 5 });
        candidates.writeFrenchAudioVerdicts(db, 'synthetic-x', [
            ['movie:13', heard('NL - Synthetic Heat (1995)')],
            ['movie:14', heard('NL - Synthetic Ghosts')],
            ['movie:17', heard(twin)],
            ['movie:18', heard('NL - Synthetic Twin (2001)')],
        ]);
        const out = {};
        // Heard, the copies not looked for yet: every title is in the lists.
        out.beforePass = { films: await films(), heat: await sources(heat, 11) };
        out.pass = (await candidates.getFrenchAudioCandidates(db)).map((account) => account.playlistId + ' ' + account.copiesChanged).sort();
        out.films = await films();
        out.heat = await sources(heat, 11);
        out.heatHd = await sources(heat, 12);
        out.twin = await sources(twin, 17);
        out.ghosts = await sources('NL - Synthetic Ghosts', 14);
        out.noFilm = (await findTitleSources(db, { title: heat, excludePlaylistId: 'synthetic-x' })).map((s) => s.playlistId + ':' + s.xtreamId);
        // Pinned, the same copy comes back once.
        out.pinned = await sources(heat, 11, { keepContentId: 13 });
        // The provider gave number 12 to another film: its sheet hides nothing.
        sqlite.exec("UPDATE content SET title = 'FR - Synthetic Canal (2010)' WHERE id = 12");
        out.numberReused = await sources('FR - Synthetic Canal (2010)', 12);
        out.heatAfterReuse = await sources(heat, 11);
        sqlite.exec("UPDATE content SET title = '" + heat + "' WHERE id = 12");
        // The hidden copy's own number given to another film, not heard yet.
        sqlite.exec("UPDATE content SET title = 'NL - Synthetic Canal (2010)' WHERE id = 13");
        out.hiddenReused = await sources(heat, 11);
        sqlite.exec("UPDATE content SET title = 'NL - Synthetic Heat (1995)' WHERE id = 13");
        // The hidden copy's category hidden by Hugo: it stays hidden.
        sqlite.exec('UPDATE categories SET hidden = 1 WHERE id = 2');
        out.categoryHidden = await sources(heat, 11);
        sqlite.exec('UPDATE categories SET hidden = 0 WHERE id = 2');
        // Unticked: the copy is in the lists, the sources as before.
        filter.setFrenchContentOnlyFilter(false);
        out.off = await sources(heat, 11);
        filter.setFrenchContentOnlyFilter(true);
        out.back = await sources(heat, 11);
        const plans = (mark) => [...asked].filter((text) => text.includes(mark)).map((text) =>
            prepare('EXPLAIN QUERY PLAN ' + text).all(...Array(text.split('?').length - 1).fill(null)).map((row) => row.detail).find((detail) => /^(SEARCH|SCAN) (c|content) /.test(detail)));
        out.namesPlans = plans('SELECT DISTINCT c.title AS title');
        out.rowsPlans = plans('cat.name AS category_name');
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
    const other =
        'synthetic-y:31 exact FR - Synthetic Heat (1995) [FR | Films]';
    const dutch =
        'synthetic-x:13 exact NL - Synthetic Heat (1995) [NL | Documentaire]';

    // Nothing hidden yet: the other account's copy only, as before.
    expect(out.beforePass).toEqual({
        films: [11, 12, 13, 14, 17, 18],
        heat: [other],
    });

    // The pass hides the Dutch copy beside its French ones, and the second
    // twin beside the first: their sheets offer them, proven the same film
    // (no « ~ »), with their category for the language.
    expect(out.pass).toEqual(['synthetic-x true', 'synthetic-y false']);
    expect(out.films).toEqual([11, 12, 14, 17]);
    expect(out.heat).toEqual([other, dutch]);
    expect(out.heatHd).toEqual([other, dutch]);
    expect(out.twin).toEqual([
        'synthetic-x:18 exact NL - Synthetic Twin (2001) [NL | Documentaire]',
    ]);

    // A film that hides nothing, or no film named: nothing more.
    expect(out.ghosts).toEqual([]);
    expect(out.noFilm).toEqual(['synthetic-y:31']);

    // Pinned and hidden: one row.
    expect(
        out.pinned.filter((row: string) => row.startsWith('synthetic-x:13'))
    ).toHaveLength(1);

    // Its number given to another film, a copy's sheet offers nothing; the
    // French copy still shown keeps offering it.
    expect(out.numberReused).toEqual([]);
    expect(out.heatAfterReuse).toEqual([other, dutch]);
    // The hidden copy's own number given to another film: that one is not
    // offered, whatever the row of copies still says.
    expect(out.hiddenReused).toEqual([other]);

    // In a category Hugo hid, or with the option off: not offered.
    expect(out.categoryHidden).toEqual([other]);
    expect(out.off).toEqual([other]);
    expect(out.back).toEqual([other, dutch]);

    // Both reads start from the ids asked for, never from every film.
    expect(out.namesPlans).toHaveLength(1);
    expect(out.rowsPlans).toHaveLength(1);
    for (const plan of [...out.namesPlans, ...out.rowsPlans])
        expect(plan).toContain('USING INDEX idx_content_xtream (xtream_id=?)');
});
