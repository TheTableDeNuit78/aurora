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
// Idea 118 (Hugo, 23 Dec 2026): the search shows a film listed twice once, and
// the same « Sources » offer its other copies — each one left out is there.
it('offers in the sources the copies of the open film the lists or the search leave out', () => {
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
        const whole = hooks.upgradeContentTitleFtsTokenizer(sqlite);
        // Every statement asked, for the plans at the end.
        const asked = new Set();
        const prepare = sqlite.prepare.bind(sqlite);
        const said = [];
        sqlite.prepare = (text) => { asked.add(text); said.push(text); return prepare(text); };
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
            { id: 7, playlistId: 'synthetic-x', xtreamId: 107, name: 'FR | Series', type: 'series' },
            { id: 8, playlistId: 'synthetic-x', xtreamId: 108, name: 'NL | Series', type: 'series' },
            { id: 9, playlistId: 'synthetic-y', xtreamId: 209, name: 'FR | Series', type: 'series' },
        ]).run();
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: 'FR - Synthetic Heat (1995)', type: 'movie', added: '1700000011' },
            { id: 12, categoryId: 6, xtreamId: 12, title: 'FR - Synthetic Heat (1995)', type: 'movie', added: '1700000012' },
            { id: 13, categoryId: 2, xtreamId: 13, title: 'NL - Synthetic Heat (1995)', type: 'movie', added: '1700000013' },
            { id: 14, categoryId: 2, xtreamId: 14, title: 'NL - Synthetic Ghosts', type: 'movie', added: '1700000014' },
            { id: 17, categoryId: 4, xtreamId: 17, title: 'AR - Synthetic Twin (2001)', type: 'movie', added: '1700000017' },
            { id: 18, categoryId: 2, xtreamId: 18, title: 'NL - Synthetic Twin (2001)', type: 'movie', added: '1700000018' },
            { id: 31, categoryId: 5, xtreamId: 31, title: 'FR - Synthetic Heat (1995)', type: 'movie', added: '1700000031' },
            // A series under the numbers of the films, and a film of its name.
            { id: 71, categoryId: 7, xtreamId: 11, title: 'FR - Synthetic Saga (2003)', type: 'series', added: '1700000071' },
            { id: 72, categoryId: 7, xtreamId: 12, title: 'FR - Synthetic Saga (2003)', type: 'series', added: '1700000072' },
            { id: 73, categoryId: 8, xtreamId: 13, title: 'NL - Synthetic Saga (2003)', type: 'series', added: '1700000073' },
            { id: 74, categoryId: 9, xtreamId: 41, title: 'FR - Synthetic Saga (2003)', type: 'series', added: '1700000074' },
            { id: 75, categoryId: 5, xtreamId: 42, title: 'FR - Synthetic Saga (2003)', type: 'movie', added: '1700000075' },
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
            ['series:13', heard('NL - Synthetic Saga (2003)')],
        ]);
        const out = { whole };
        // Heard, the copies not looked for yet: every title is in the lists.
        out.beforePass = { films: await films(), heat: await sources(heat, 11) };
        out.pass = (await candidates.getFrenchAudioCandidates(db)).map((account) => account.playlistId + ' ' + account.copiesChanged).sort();
        out.films = await films();
        out.heat = await sources(heat, 11);
        out.saga = await sources('FR - Synthetic Saga (2003)', 11, { kind: 'series' });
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
        filter.setFrenchContentOnlyFilter(false);
        db.insert(schema.playlists).values([
            { id: 'synthetic-z', name: 'Synthetic Twice', type: 'xtream', serverUrl: 'http://synthetic-z.example', username: 'u', password: 'p' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 21, playlistId: 'synthetic-z', xtreamId: 301, name: 'VOD | Films', type: 'movies' },
            { id: 22, playlistId: 'synthetic-z', xtreamId: 302, name: 'EN | Films', type: 'movies' },
            { id: 23, playlistId: 'synthetic-z', xtreamId: 303, name: 'FR | Films', type: 'movies' },
            { id: 24, playlistId: 'synthetic-z', xtreamId: 304, name: 'VOD | Hidden', type: 'movies', hidden: true },
            { id: 25, playlistId: 'synthetic-z', xtreamId: 305, name: 'Series', type: 'series' },
            { id: 26, playlistId: 'synthetic-z', xtreamId: 306, name: 'Series 4K', type: 'series' },
        ]).run();
        const row = (id, categoryId, xtreamId, title, type = 'movie') => ({ id, categoryId, xtreamId, title, type, added: '1700000000' });
        db.insert(schema.content).values([
            row(41, 21, 41, 'Synthetic Dune (2021) FHD'),
            row(42, 21, 42, 'Synthetic Dune (2021) 4K'),
            row(43, 22, 43, 'Synthetic Dune (2021)'),
            row(44, 21, 44, 'Synthetic Dune (1984)'),
            row(45, 21, 45, 'Synthetic Dune (2021) VOSTFR'),
            row(46, 24, 46, 'Synthetic Dune (2021) HD'),
            row(47, 21, 47, 'Synthetic Dune'),
            row(48, 21, 48, 'Synthetic DUNE 4K'),
            row(49, 21, 49, 'Synthetic Dunes'),
            row(50, 23, 41, 'Synthetic Dune (2021) FHD'),
            row(51, 25, 51, 'Synthetic Dune Prophecy', 'series'),
            row(52, 26, 51, 'Synthetic Dune Prophecy', 'series'),
            row(53, 25, 53, 'Synthetic Dune Prophecy', 'series'),
            row(54, 21, 54, 'فيلم العائلة الكريمة'),
            row(55, 21, 55, 'فيلم العائلة الكريمة 4K'),
            row(56, 21, 56, '킹덤: 아신전 (2021)'),
            row(57, 21, 57, '킹덤: 아신전 (2021) FHD'),
            row(58, 5, 58, '킹덤: 아신전 (2021)'),
        ]).run();
        const found = async (excludeHidden = true) =>
            (await content.searchContent(db, 'synthetic-z', 'synthetic dune', ['movie', 'series'], excludeHidden)).map((r) => r.id);
        const twice = async (title, xtreamId) =>
            (await findTitleSources(db, { title, excludePlaylistId: 'synthetic-z', currentContentId: xtreamId }))
                .map((s) => s.playlistId + ':' + s.xtreamId + ' ' + s.matchConfidence + ' [' + s.categoryNames.join(', ') + ']');
        out.found = await found();
        // Mistyped (idea 115): one copy of each film too.
        out.near = (await content.searchContent(db, 'synthetic-z', 'synthetic dnue', ['movie', 'series'], true, undefined, true)).map((r) => r.id).sort((a, b) => a - b);
        out.foundWithHidden = await found(false);
        out.fields = Object.keys((await content.searchContent(db, 'synthetic-z', 'synthetic dune', ['movie'], true))[0]);
        out.copies = {
            41: await twice('Synthetic Dune (2021) FHD', 41),
            42: await twice('Synthetic Dune (2021) 4K', 42),
            43: await twice('Synthetic Dune (2021)', 43),
            47: await twice('Synthetic Dune', 47),
            54: await twice('فيلم العائلة الكريمة', 54),
            57: await twice('킹덤: 아신전 (2021) FHD', 57),
        };
        // One Xtream account alone, then beside others: how often the library is searched.
        const searches = async () => {
            said.length = 0;
            const copies = await twice('Synthetic Dune (2021) FHD', 41);
            return { copies, searched: said.filter((text) => text.includes('AS category_names')).length };
        };
        sqlite.exec("UPDATE playlists SET type = 'm3u-url' WHERE id <> 'synthetic-z'");
        out.alone = await searches();
        sqlite.exec("UPDATE playlists SET type = 'xtream' WHERE id <> 'synthetic-z'");
        out.beside = await searches();
        // His copy goes first: a favorite, the place kept in a film, the last played.
        sqlite.exec("INSERT INTO favorites (content_id, playlist_id, xtream_id, type, title) VALUES (48, 'synthetic-z', 48, 'movie', 'Synthetic DUNE 4K')");
        sqlite.exec("INSERT INTO playback_positions (playlist_id, content_xtream_id, content_type, position_seconds, updated_at) VALUES ('synthetic-z', 42, 'vod', 600, '2026-12-01 20:00:00')");
        out.his = await found();
        sqlite.exec("INSERT INTO recently_viewed (content_id, playlist_id, viewed_at) VALUES (41, 'synthetic-z', '2026-12-02 20:00:00')");
        out.hisLast = await found();
        // Without the title index, the sheet finds no copy: the search leaves none out.
        sqlite.exec('DROP TABLE content_title_fts');
        out.withoutIndex = (await found()).sort((a, b) => a - b);
        const plans = (mark, without = 'no such text') => [...asked].filter((text) => text.includes(mark) && !text.includes(without)).map((text) =>
            prepare('EXPLAIN QUERY PLAN ' + text).all(...Array(text.split('?').length - 1).fill(null)).map((row) => row.detail).find((detail) => /^(SEARCH|SCAN) (c|content) /.test(detail)));
        out.namesPlans = plans('SELECT DISTINCT c.title AS title');
        out.rowsPlans = plans('cat.name AS category_name', 'CROSS JOIN playlists');
        out.openPlans = plans('SELECT c.title AS title, cat.name AS category');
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

    // The other French copy of its own account: both are in the lists, the
    // search shows one.
    const twelve = 'synthetic-x:12 exact FR - Synthetic Heat (1995) [VOD | HD]';
    const eleven =
        'synthetic-x:11 exact FR - Synthetic Heat (1995) [VOD | Action]';

    expect(out.whole).toBe(true);
    // Nothing hidden yet: the Dutch copy is in the lists.
    expect(out.beforePass).toEqual({
        films: [11, 12, 13, 14, 17, 18],
        heat: [other, twelve],
    });

    // The pass hides the Dutch copy beside its French ones, and the second
    // twin beside the first: their sheets offer them, proven the same film
    // (no « ~ »), with their category for the language.
    expect(out.pass).toEqual(['synthetic-x true', 'synthetic-y false']);
    expect(out.films).toEqual([11, 12, 14, 17]);
    expect(out.heat).toEqual([other, dutch, twelve]);
    expect(out.heatHd).toEqual([other, dutch, eleven]);
    // « Changer de source tout seul » for the series (Hugo, 31 Dec 2026): the
    // same three places, the series alone — never the film of its name, nor
    // the films under its numbers.
    expect(out.saga).toEqual([
        'synthetic-y:41 exact FR - Synthetic Saga (2003) [FR | Series]',
        'synthetic-x:13 exact NL - Synthetic Saga (2003) [NL | Series]',
        'synthetic-x:12 exact FR - Synthetic Saga (2003) [FR | Series]',
    ]);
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
    expect(out.hiddenReused).toEqual([other, twelve]);

    // In a category Hugo hid, or with the option off: not offered.
    expect(out.categoryHidden).toEqual([other, twelve]);
    expect(out.off).toEqual([other, twelve]);
    expect(out.back).toEqual([other, dutch, twelve]);

    // The search: one row for 41, 42 and 50 (the stream of 41 in a second
    // category), one for 47 and 48, one for 51 and 52. The English one, the
    // subtitled one, another year, another name, another series stay.
    expect(out.found).toEqual([41, 43, 44, 45, 47, 49, 51, 53]);
    // « Dunes » is one typo further.
    expect(out.near).toEqual([41, 43, 44, 45, 47, 51, 53]);
    // A row of a category he hid is offered by no sheet: it stays too.
    expect(out.foundWithHidden).toEqual([41, 43, 44, 45, 46, 47, 49, 51, 53]);
    expect(out.fields).not.toContain('hidden');
    // Each copy left out is on the sheet of the one that stays, in letters
    // whose words the name's folding cuts too, and in the other accounts.
    expect(out.copies).toEqual({
        41: ['synthetic-z:42 exact [VOD | Films]'],
        42: ['synthetic-z:41 exact [VOD | Films, FR | Films]'],
        43: [],
        47: ['synthetic-z:48 exact [VOD | Films]'],
        54: ['synthetic-z:55 exact [VOD | Films]'],
        57: [
            'synthetic-y:58 exact [FR | Films]',
            'synthetic-z:56 exact [VOD | Films]',
        ],
    });
    // 5-FICHES-AUTRES-VERSIONS-POUR-RIEN-F4: alone, the account's own copies
    // are still offered, and nothing is searched in accounts that do not exist.
    expect(out.alone).toEqual({ copies: out.copies[41], searched: 0 });
    expect(out.beside).toEqual({ copies: out.copies[41], searched: 1 });
    // The copy he keeps or played takes the place of the first.
    expect(out.his).toEqual([42, 43, 44, 45, 48, 49, 51, 53]);
    expect(out.hisLast).toEqual([41, 43, 44, 45, 48, 49, 51, 53]);
    expect(out.withoutIndex).toEqual([
        41, 42, 43, 44, 45, 47, 48, 49, 50, 51, 52, 53,
    ]);

    // Both reads start from the ids asked for, never from every film, nor
    // from every series.
    expect(out.namesPlans).toHaveLength(2);
    expect(out.rowsPlans).toHaveLength(2);
    expect(out.openPlans).toHaveLength(2);
    for (const plan of [...out.namesPlans, ...out.rowsPlans, ...out.openPlans])
        expect(plan).toContain('USING INDEX idx_content_xtream (xtream_id=?)');
});
