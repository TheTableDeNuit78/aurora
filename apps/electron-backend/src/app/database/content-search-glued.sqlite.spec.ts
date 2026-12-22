import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// 3R-RECHERCHE-SANS-ACCENTS-F5 — Hugo, 9 Dec 2026 at 14:30: « quand on
// recherche un film ou serie ou autre si je mets pas d'accent ou de ' par
// exemple a l'homme ect il ne trouve pas le film ou serie ». On a real SQLite
// database with the app's trigram index: a short first word typed without its
// accent (the anchored LIKE folds only ASCII), a word typed without its
// apostrophe or hyphen (glued), and the straight apostrophe typed for a curly
// one — each found, each once, and the noise still kept out by the ranking.
it('finds a title typed without its accents, apostrophe or hyphen, on SQLite', () => {
    const moduleUrl = (path: string) =>
        pathToFileURL(resolve(process.cwd(), path)).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(moduleUrl('libs/shared/database/src/lib/connection.ts'))});
        const filter = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/content-language-filter.ts'))});
        const content = await import(${JSON.stringify(moduleUrl('apps/electron-backend/src/app/database/operations/content.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        hooks.upgradeContentTitleFtsTokenizer(sqlite);
        filter.registerContentLanguageFunctions(sqlite);
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([{ id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream' }]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-x', xtreamId: 101, name: 'VOD | Films', type: 'movies' },
        ]).run();
        const titles = [
            'À l’homme qui rit',
            "FR - À l'homme de Rio",
            'Le Fils de l’Homme',
            'Planète de l’homme',
            "Grey's Anatomy",
            'Spider-Man: No Way Home',
            "L'Étranger",
            'À bout de souffle',
            'Homme de fer',
            'Voyage à l’homme',
            'Amour de soi',
        ];
        db.insert(schema.content).values(titles.map((title, at) => (
            { id: 10 + at, categoryId: 1, xtreamId: 10 + at, title, type: 'movie', added: String(1700000010 + at) }
        ))).run();
        const search = async (term) =>
            (await content.searchContent(db, 'synthetic-x', term, ['movie'])).map((row) => row.title ?? row.name);
        const terms = ["a l'homme", 'a l homme', 'a lhomme', 'lhomme', "l'homme", 'greys anatomy', 'spiderman', 'letranger', 'a bout de souffle', 'amour'];
        const found = {};
        for (const term of terms) found[term] = await search(term);
        // Without the index: the LIKE arm, as before (nothing more, no error).
        sqlite.exec('DROP TABLE content_title_fts');
        const scan = { glued: await search('lhomme'), accented: await search('a lhomme') };
        console.log(JSON.stringify({ found, scan }));
        sqlite.close();
    `;
    const { found, scan } = JSON.parse(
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
    const sorted = (list: string[]) => [...list].sort();
    const startsWithIt = ['À l’homme qui rit', "FR - À l'homme de Rio"];

    // « a » typed for « À », the apostrophe as a space, straight or glued:
    // the two names that start with it — the label's one as before — and
    // the one that holds the whole phrase (the ranking's rule for a short
    // first word); never « Le Fils de l’Homme » nor « Homme de fer ».
    for (const term of ["a l'homme", 'a l homme', 'a lhomme']) {
        expect(sorted(found[term])).toEqual(
            sorted([...startsWithIt, 'Voyage à l’homme'])
        );
    }
    // Glued alone: every title that holds « l'homme », in any apostrophe,
    // never « Homme de fer », which has no « l ».
    expect(sorted(found['lhomme'])).toEqual(
        sorted([
            ...startsWithIt,
            'Le Fils de l’Homme',
            'Planète de l’homme',
            'Voyage à l’homme',
        ])
    );
    // The straight apostrophe typed meets the curly one anywhere.
    expect(found["l'homme"]).toEqual(
        expect.arrayContaining(['Planète de l’homme', 'Voyage à l’homme'])
    );
    expect(found['greys anatomy']).toEqual(["Grey's Anatomy"]);
    expect(found['spiderman']).toEqual(['Spider-Man: No Way Home']);
    expect(found['letranger']).toEqual(["L'Étranger"]);
    expect(found['a bout de souffle']).toEqual(['À bout de souffle']);
    // A term found as typed keeps exactly its titles.
    expect(found['amour']).toEqual(['Amour de soi']);
    for (const list of Object.values(found) as string[][]) {
        expect(new Set(list).size).toBe(list.length);
    }
    // Without the index, the LIKE arm as before: no glued title, no error.
    expect(scan.glued).toEqual([]);
    expect(scan.accented).toEqual([]);
});
