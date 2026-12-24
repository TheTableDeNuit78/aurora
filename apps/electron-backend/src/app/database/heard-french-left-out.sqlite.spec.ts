import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Hugo, 20 Dec 2026 at 01:16 (« car si d'autres films ou serie plus tard
// arrivent ») and 01:25 (« fait tout ton plan »): a title of another language
// heard in French leaves the lists while its French copy is there, and comes
// back the moment it is not. On a real SQLite database with the worker's
// functions, the copies found by the listening's own choice.
it('lists a title heard in French only while its French copy is not there', () => {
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
        const categories = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/category.operations.ts'))});
        const content = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content.operations.ts'))});
        const phone = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/phone-catalog.operations.ts'))});
        const { mkdtempSync, rmSync } = await import('node:fs');
        const { join } = await import('node:path');
        // A file: a second connection writes to it below.
        const folder = mkdtempSync(join((await import('node:os')).tmpdir(), 'heard-french-'));
        const sqlite = new Database(join(folder, 'base.db'));
        sqlite.pragma('synchronous = OFF');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        store.ensureHeardFrenchTable(sqlite);
        // Every statement asked, for the plans at the end.
        const asked = new Set();
        const prepare = sqlite.prepare.bind(sqlite);
        let copiesAsked = 0;
        sqlite.prepare = (text) => {
            asked.add(text);
            const statement = prepare(text);
            if (!text.includes('json_each(?)') || !text.includes('k.hidden = 0')) return statement;
            const all = statement.all.bind(statement);
            statement.all = (...values) => { copiesAsked += 1; return all(...values); };
            return statement;
        };
        filter.registerContentLanguageFunctions(sqlite);
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([{ id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream', serverUrl: 'http://synthetic.example', username: 'u', password: 'p' }]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-x', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 2, playlistId: 'synthetic-x', xtreamId: 102, name: 'NL | Documentaire', type: 'movies' },
            { id: 3, playlistId: 'synthetic-x', xtreamId: 103, name: 'NL | Series', type: 'series' },
        ]).run();
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: 'FR - Synthetic Heat (1995)', type: 'movie', added: '1700000011' },
            { id: 13, categoryId: 2, xtreamId: 13, title: 'NL - Synthetic Heat (1995)', type: 'movie', added: '1700000013' },
            { id: 14, categoryId: 2, xtreamId: 14, title: 'NL - Synthetic Ghosts', type: 'movie', added: '1700000014' },
            { id: 15, categoryId: 2, xtreamId: 15, title: 'NL - Synthetic Polder', type: 'movie', added: '1700000015' },
            { id: 21, categoryId: 3, xtreamId: 13, title: 'NL - Synthetic Heat (1995)', type: 'series', added: '1700000021' },
        ]).run();
        filter.setFrenchContentOnlyFilter(true);
        const read = async () => ({
            categories: (await categories.getCategories(db, 'synthetic-x', 'movies')).map((c) => c.name),
            films: (await content.getContent(db, 'synthetic-x', 'movie')).map((r) => r.title).sort(),
            series: (await content.getContent(db, 'synthetic-x', 'series')).map((r) => r.title),
            recent: (await content.getGlobalRecentlyAdded(db, 'vod', 10)).map((r) => r.title).sort(),
            search: (await content.searchContent(db, 'synthetic-x', 'Synthetic', ['movie'])).map((r) => r.title).sort(),
            phone: (await phone.getPhoneCatalogContent(db, 'synthetic-x', 'movie')).map((r) => r.fr + ' ' + r.title),
        });
        const heard = (n) => ({ f: true, v: 'french', n, t: 5 });
        candidates.writeFrenchAudioVerdicts(db, 'synthetic-x', [
            ['movie:13', heard('NL - Synthetic Heat (1995)')],
            ['movie:14', heard('NL - Synthetic Ghosts')],
            ['series:13', heard('NL - Synthetic Heat (1995)')],
        ]);
        const out = { heardOnly: await read() };
        // The titles whose label says « FR », read as the renderer asks them.
        out.labels = filter.heardFrenchTitles().sort();
        const pass = async () => (await candidates.getFrenchAudioCandidates(db)).map((account) => account.copiesChanged);
        out.firstPass = await pass();
        out.leftOut = await read();
        out.secondPass = await pass();
        // A restarted worker reads the same row.
        filter.registerContentLanguageFunctions(sqlite);
        out.labelsReloaded = filter.heardFrenchTitles().sort();
        out.reloaded = await read();
        // 5-FILTRE-FRANCAIS-REDEMANDE-A-CHAQUE-LECTURE-F1: the copies are asked
        // again after a write, this connection's or another's, and only then.
        const asks = async () => { copiesAsked = 0; await read(); return copiesAsked; };
        const left = () => filter.leftOutXtreamIds('synthetic-x', 'movie');
        const hide = (base, hidden) => base.prepare('UPDATE categories SET hidden = ? WHERE id = 1').run(hidden);
        out.asksNothingWritten = await asks();
        hide(sqlite, 0);
        out.asksWritten = await asks();
        const other = new Database(join(folder, 'base.db'));
        hide(other, 1);
        out.hiddenElsewhere = left();
        hide(other, 0);
        out.shownElsewhere = left();
        other.close();
        sqlite.exec('BEGIN');
        hide(sqlite, 1);
        out.hiddenInside = left();
        sqlite.exec('ROLLBACK');
        out.rolledBack = left();
        // Told of what is heard before the base is written.
        filter.noteHeardFrenchWrite('aurora:heard-french:synthetic-x', JSON.stringify({ 'movie:14': heard('NL - Synthetic Ghosts') }));
        out.heardNoMore = left();
        filter.registerContentLanguageFunctions(sqlite);
        // The provider gave the number to another film, heard since: the row of
        // the copies still names the old one.
        sqlite.exec("UPDATE content SET title = 'NL - Synthetic Canal' WHERE xtream_id = 13 AND type = 'movie'");
        candidates.writeFrenchAudioVerdicts(db, 'synthetic-x', [['movie:13', heard('NL - Synthetic Canal')]]);
        out.numberReused = await read();
        sqlite.exec("UPDATE content SET title = 'NL - Synthetic Heat (1995)' WHERE xtream_id = 13 AND type = 'movie'");
        candidates.writeFrenchAudioVerdicts(db, 'synthetic-x', [['movie:13', heard('NL - Synthetic Heat (1995)')]]);
        // No pass from here: each read sees the copy as it is.
        sqlite.exec("UPDATE categories SET hidden = 1 WHERE id = 1");
        out.copyHidden = await read();
        sqlite.exec("UPDATE categories SET hidden = 0 WHERE id = 1");
        sqlite.exec("UPDATE content SET title = 'FR - Synthetic Heat 2 (1997)' WHERE id = 11");
        out.copyRenamed = await read();
        sqlite.exec("UPDATE content SET title = 'FR - Synthetic Heat (1995)' WHERE id = 11");
        out.copyBack = await read();
        sqlite.exec("DELETE FROM content WHERE id = 11");
        out.copyGone = await read();
        out.passCopyGone = await pass();
        out.passAfter = await pass();
        // The only heard title left has its copy: no « Aussi en français ».
        sqlite.exec("UPDATE categories SET name = 'FR | Action' WHERE id = 1");
        db.insert(schema.content).values([{ id: 12, categoryId: 1, xtreamId: 12, title: 'Synthetic Heat', type: 'movie', added: '1700000012' }]).run();
        sqlite.exec("DELETE FROM content WHERE id = 14");
        out.passNewCopy = await pass();
        out.alone = await read();
        // A copy under its French name: known once the cards' search says so.
        db.insert(schema.content).values([
            { id: 16, categoryId: 1, xtreamId: 16, title: 'FR - Le Polder Synthétique', type: 'movie', added: '1700000016' },
        ]).run();
        candidates.writeFrenchAudioVerdicts(db, 'synthetic-x', [['movie:15', heard('NL - Synthetic Polder')]]);
        out.passNoNumber = await pass();
        out.frenchNameUnknown = await read();
        db.insert(schema.tmdbMetadata).values([
            { mediaType: 'movie', lookupKey: 'cardTitle:NL - Synthetic Polder', language: 'fr-FR', tmdbId: 77, fetchedAt: 'x' },
            { mediaType: 'movie', lookupKey: 'cardTitle:FR - Le Polder Synthétique', language: 'fr-FR', tmdbId: 77, fetchedAt: 'x' },
            { mediaType: 'tv', lookupKey: 'cardTitle:NL - Synthetic Heat (1995)', language: 'fr-FR', tmdbId: 77, fetchedAt: 'x' },
        ]).run();
        out.passFrenchName = await pass();
        out.frenchName = await read();
        // Two titles heard, one film, no French copy: one of them.
        db.insert(schema.categories).values([{ id: 4, playlistId: 'synthetic-x', xtreamId: 104, name: 'AR | Films', type: 'movies' }]).run();
        db.insert(schema.content).values([
            { id: 17, categoryId: 4, xtreamId: 17, title: 'AR - Synthetic Twin (2001)', type: 'movie', added: '1700000017' },
            { id: 18, categoryId: 2, xtreamId: 18, title: 'NL - Synthetic Twin (2001)', type: 'movie', added: '1700000018' },
        ]).run();
        const twins = async () => { const now = await read(); return { films: now.films.filter((title) => title.includes('Twin')), recent: now.recent.filter((title) => title.includes('Twin')), phone: now.phone.filter((title) => title.includes('Twin')) }; };
        candidates.writeFrenchAudioVerdicts(db, 'synthetic-x', [
            ['movie:17', heard('AR - Synthetic Twin (2001)')],
            ['movie:18', heard('NL - Synthetic Twin (2001)')],
        ]);
        out.passTwins = await pass();
        out.twins = await twins();
        sqlite.exec("UPDATE categories SET hidden = 1 WHERE id = 4");
        out.firstHidden = await twins();
        sqlite.exec("UPDATE categories SET hidden = 0 WHERE id = 4");
        // Its file read whole since: no French in it.
        candidates.writeFrenchAudioVerdicts(db, 'synthetic-x', [['movie:17', { f: false, v: 'other', n: 'AR - Synthetic Twin (2001)', t: 6 }]]);
        out.firstNotFrench = await twins();
        sqlite.exec("DELETE FROM content WHERE id IN (17, 18)");
        filter.setFrenchContentOnlyFilter(false);
        out.labelsOff = filter.heardFrenchTitles();
        out.off = (await content.getContent(db, 'synthetic-x', 'movie')).map((r) => r.title).sort();
        const plans = (mark) => [...asked].filter((text) => text.includes(mark)).map((text) =>
            prepare('EXPLAIN QUERY PLAN ' + text).all(...Array(text.split('?').length - 1).fill(null)).map((row) => row.detail).find((detail) => /^(SEARCH|SCAN) (c|content) /.test(detail)));
        out.copiesPlans = plans('c.xtream_id IN (SELECT value FROM json_each(?))');
        out.categoryPlans = plans('CROSS JOIN "categories"');
        console.log(JSON.stringify(out));
        sqlite.close();
        rmSync(folder, { recursive: true, force: true });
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
    const french = 'FR - Synthetic Heat (1995)';
    const dutch = 'NL - Synthetic Heat (1995)';
    const ghosts = 'NL - Synthetic Ghosts';
    const also = 'Aussi en français';

    // Heard, its copy not looked for yet: both, as before.
    const both = [french, ghosts, dutch];
    expect(out.heardOnly).toMatchObject({
        categories: [also, 'VOD | Action'],
        films: both,
        series: [dutch],
        recent: both,
        search: both,
    });

    // Their labels say « FR » (Hugo, 20 Dec 2026 at 01:55): each name once,
    // the one left out beside its copy too, the first to ask after a restart,
    // and none with the option off.
    expect(out.labels).toEqual([ghosts, dutch]);
    expect(out.labelsReloaded).toEqual([ghosts, dutch]);
    expect(out.labelsOff).toEqual([]);

    // The pass finds the copy: the Dutch one leaves every list. The one with
    // no copy stays, and the series of the same name and number too.
    const one = [french, ghosts];
    expect(out.firstPass).toEqual([true]);
    expect(out.leftOut).toEqual({
        categories: [also, 'VOD | Action'],
        films: one,
        series: [dutch],
        recent: one,
        search: one,
        // The phone receives it marked apart (3), never as hidden (0).
        phone: [
            '0 NL - Synthetic Polder',
            `2 ${ghosts}`,
            `3 ${dutch}`,
            `1 ${french}`,
        ],
    });
    expect(out.secondPass).toEqual([false]);
    expect(out.reloaded).toEqual(out.leftOut);

    // Six reads, nothing written: not asked once; one write: asked once for
    // them all. Hidden by another connection, or in a transaction taken back:
    // as the base is, at once.
    expect(out.asksNothingWritten).toBe(0);
    expect(out.asksWritten).toBe(1);
    expect(out.hiddenElsewhere).toEqual([]);
    expect(out.shownElsewhere).toEqual([13]);
    expect(out.hiddenInside).toEqual([]);
    expect(out.rolledBack).toEqual([13]);
    expect(out.heardNoMore).toEqual([]);

    // Another film under the same number: listed.
    expect(out.numberReused.films).toEqual([
        french,
        'NL - Synthetic Canal',
        ghosts,
    ]);

    // Its category hidden, its name changed, or gone: the title is back at
    // once, in the same read.
    expect(out.copyHidden.categories).toEqual([also]);
    expect(out.copyHidden.recent).toEqual([ghosts, dutch]);
    expect(out.copyHidden.phone).toContain(`2 ${dutch}`);
    expect(out.copyRenamed.films).toEqual([
        'FR - Synthetic Heat 2 (1997)',
        ghosts,
        dutch,
    ]);
    expect(out.copyBack).toEqual(out.leftOut);
    expect(out.copyGone.films).toEqual([ghosts, dutch]);
    expect(out.copyGone.phone).toContain(`2 ${dutch}`);
    expect(out.passCopyGone).toEqual([true]);
    expect(out.passAfter).toEqual([false]);

    // A copy that names no year, in a French category: the same film.
    expect(out.passNewCopy).toEqual([true]);
    expect(out.alone).toMatchObject({
        categories: ['FR | Action'],
        films: ['Synthetic Heat'],
    });
    expect(out.alone.phone).toContain(`3 ${dutch}`);

    // « AR - An Easy Girl » beside « FR - Une fille facile »: TMDB's number
    // says they are the same film, their names do not.
    const frenchName = 'FR - Le Polder Synthétique';
    expect(out.passNoNumber).toEqual([false]);
    expect(out.frenchNameUnknown.films).toEqual([
        frenchName,
        'NL - Synthetic Polder',
        'Synthetic Heat',
    ]);
    expect(out.passFrenchName).toEqual([true]);
    expect(out.frenchName.films).toEqual([frenchName, 'Synthetic Heat']);

    // « AR - … » and « NF - … », the same film heard twice, no French copy
    // (Hugo, 20 Dec 2026 at 16:19): the first one only, and the other at once
    // when the first is hidden or not French after all.
    const arabic = 'AR - Synthetic Twin (2001)';
    const other = 'NL - Synthetic Twin (2001)';
    expect(out.passTwins).toEqual([true]);
    expect(out.twins).toEqual({
        films: [arabic],
        recent: [arabic],
        phone: [`3 ${other}`, `2 ${arabic}`],
    });
    expect(out.firstHidden.recent).toEqual([other]);
    expect(out.firstNotFrench.films).toEqual([other]);

    // Unticked: every title, as it was.
    expect(out.off).toEqual([
        frenchName,
        'NL - Synthetic Heat (1995)',
        'NL - Synthetic Polder',
        'Synthetic Heat',
    ]);

    // Both questions start from the ids asked for, never from every film of
    // the base: asked at each read of the catalog, they took 20 ms each.
    expect(out.copiesPlans).toHaveLength(1);
    expect(out.categoryPlans.length).toBeGreaterThan(0);
    for (const plan of [...out.copiesPlans, ...out.categoryPlans])
        expect(plan).toContain('USING INDEX idx_content_xtream (xtream_id=?)');
});
