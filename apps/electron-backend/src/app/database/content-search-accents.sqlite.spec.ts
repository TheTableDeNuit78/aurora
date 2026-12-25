import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Window 5, 30 Nov 2026: with the search across every account gone (R3,
// C215 a), the account's search is the only one left, and its LIKE folds
// only ASCII case: "amelie" never reached "Amélie". Each word of 3 letters or
// more now also goes through the trigram FTS index, which folds accents —
// on a real SQLite database, with the account, the ticked types, the hidden
// categories and « français seulement » still applied, each title once.
// And mistyped (idea 115: « Une faute de frappe ne cache plus le film »), under
// the same filters, only for the search page, which asks for it.
it('finds an accented title typed without its accents, with every filter kept, on SQLite', () => {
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
        // As the app opens its database (connection.ts): the title index is
        // rebuilt with the accent-folding tokenizer.
        const folded = hooks.upgradeContentTitleFtsTokenizer(sqlite);
        filter.registerContentLanguageFunctions(sqlite);
        const db = drizzle(sqlite, { schema });
        db.insert(schema.playlists).values([
            { id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream' },
            { id: 'synthetic-y', name: 'Other Source', type: 'xtream' },
        ]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-x', xtreamId: 101, name: 'VOD | Action', type: 'movies' },
            { id: 2, playlistId: 'synthetic-x', xtreamId: 102, name: 'DE | Action', type: 'movies' },
            { id: 3, playlistId: 'synthetic-x', xtreamId: 103, name: 'FR | Hidden', type: 'movies', hidden: true },
            { id: 4, playlistId: 'synthetic-x', xtreamId: 104, name: 'FR | Séries', type: 'series' },
            { id: 5, playlistId: 'synthetic-y', xtreamId: 105, name: 'FR | Films', type: 'movies' },
        ]).run();
        db.insert(schema.content).values([
            { id: 11, categoryId: 1, xtreamId: 11, title: 'Le Fabuleux Destin d’Amélie Poulain', type: 'movie', added: '1700000011' },
            { id: 12, categoryId: 2, xtreamId: 12, title: 'Amélie (DE)', type: 'movie', added: '1700000012' },
            { id: 13, categoryId: 3, xtreamId: 13, title: 'Amélie Hidden', type: 'movie', added: '1700000013' },
            { id: 14, categoryId: 4, xtreamId: 14, title: 'Amélie la série', type: 'series', added: '1700000014' },
            { id: 15, categoryId: 5, xtreamId: 15, title: 'Amélie Other Account', type: 'movie', added: '1700000015' },
            { id: 16, categoryId: 1, xtreamId: 16, title: 'Café de Flore', type: 'movie', added: '1700000016' },
            { id: 17, categoryId: 1, xtreamId: 17, title: 'Amelie Plain', type: 'movie', added: '1700000017' },
        ]).run();
        const search = async (term, types = ['movie'], excludeHidden = false) =>
            (await content.searchContent(db, 'synthetic-x', term, types, excludeHidden)).map((row) => row.title ?? row.name);
        const read = async () => ({
            bare: await search('amelie'),
            accented: await search('Amélie'),
            upper: await search('AMELIE'),
            twoWords: await search('amelie poulain'),
            cafe: await search('cafe de flore'),
            withSeries: await search('amelie', ['movie', 'series']),
            noHidden: await search('amelie', ['movie'], true),
        });
        const near = async (term, types = ['movie'], excludeHidden = false) =>
            (await content.searchContent(db, 'synthetic-x', term, types, excludeHidden, undefined, true)).map((row) => (row.nearMatch ? '~ ' : '') + row.title);
        const off = await read();
        const typo = {
            found: await near('amelei'),
            notAsked: await search('amelei'),
            asTyped: await near('amelie'),
            withSeries: await near('amelei', ['movie', 'series']),
            noHidden: await near('amelei', ['movie'], true),
            nothing: await near('zorglub'),
        };
        filter.setFrenchContentOnlyFilter(true);
        const on = await read();
        typo.frenchOnly = await near('amelei');
        filter.setFrenchContentOnlyFilter(false);
        // Without the FTS table, the same search on LIKE alone (a database
        // that cannot read it): the accented spelling still finds.
        sqlite.exec('DROP TABLE content_title_fts');
        const scan = { bare: await search('amelie'), accented: await search('Amélie') };
        typo.withoutIndex = await near('amelei');
        console.log(JSON.stringify({ folded, off, on, scan, typo }));
        sqlite.close();
    `;
    const { folded, off, on, scan, typo } = JSON.parse(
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
    const sorted = (titles: string[]) => [...titles].sort();
    const moviesHere = [
        'Amelie Plain',
        'Amélie (DE)',
        'Amélie Hidden',
        'Le Fabuleux Destin d’Amélie Poulain',
    ];

    expect(folded).toBe(true);
    // Typed without accents, in any case: the same titles as with them.
    expect(sorted(off.bare)).toEqual(moviesHere);
    expect(sorted(off.accented)).toEqual(moviesHere);
    expect(sorted(off.upper)).toEqual(moviesHere);
    // Each title once, though both arms reach "Amélie" typed with its accents.
    expect(new Set(off.accented).size).toBe(off.accented.length);
    expect(new Set(off.bare).size).toBe(off.bare.length);
    // Every word still required; a 2-letter word ("de") stays on LIKE.
    expect(off.twoWords).toEqual(['Le Fabuleux Destin d’Amélie Poulain']);
    expect(off.cafe).toEqual(['Café de Flore']);
    // The ticked types, the hidden categories, this account only.
    expect(sorted(off.withSeries)).toEqual(
        sorted([...moviesHere, 'Amélie la série'])
    );
    expect(sorted(off.noHidden)).toEqual(
        moviesHere.filter((title) => title !== 'Amélie Hidden')
    );
    expect(off.bare).not.toContain('Amélie Other Account');
    // « Français seulement »: the German category stays out on the FTS arm too.
    expect(sorted(on.bare)).toEqual(
        moviesHere.filter((title) => title !== 'Amélie (DE)')
    );
    expect(sorted(on.accented)).toEqual(sorted(on.bare));
    // Without the FTS table: LIKE alone, the accented spelling still finds
    // every accented title (the bare one only reaches its own spelling).
    expect(sorted(scan.accented)).toEqual(moviesHere);
    expect(scan.bare).toEqual(['Amelie Plain']);

    // Mistyped: the same titles, each marked, the longest name last.
    const marked = (titles: string[]) =>
        sorted(titles).map((title) => `~ ${title}`);
    expect(sorted(typo.found)).toEqual(marked(moviesHere));
    expect(typo.found[3]).toBe('~ Le Fabuleux Destin d’Amélie Poulain');
    expect(typo.notAsked).toEqual([]);
    expect(typo.asTyped).toEqual(off.bare);
    expect(sorted(typo.withSeries)).toEqual(marked(off.withSeries));
    expect(sorted(typo.noHidden)).toEqual(marked(off.noHidden));
    expect(sorted(typo.frenchOnly)).toEqual(marked(on.bare));
    expect(typo.nothing).toEqual([]);
    // Without its index, as before: nothing, and no failure.
    expect(typo.withoutIndex).toEqual([]);
});

// Window 1's measure, 30 Nov 2026 (R3-accents-noel): on the real catalogue,
// « noel » gave 50 « Noël » and none of its 26 « Noel » — the search has no
// order, and one query for both spellings let SQLite fill the places with the
// accented ones. The titles written as typed come first, then those found
// without their accents, each once.
it('keeps the titles written as typed ahead of those found without their accents, on SQLite', () => {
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
        // Every query the search sends to the titles is counted.
        let reads = 0;
        let ordered = 0;
        let everyTitle = 0;
        // … and how often the titles the indexes hold are read.
        let held = 0;
        // The rows of the longest read.
        let longest = 0;
        const prepare = sqlite.prepare.bind(sqlite);
        sqlite.prepare = (query) => {
            const statement = prepare(query);
            const all = statement.all.bind(statement);
            statement.all = (...values) => {
                const rows = all(...values);
                longest = Math.max(longest, rows.length);
                return rows;
            };
            return statement;
        };
        const logQuery = (query) => {
            if (/SELECT rowid AS id FROM content_title_fts|SELECT id FROM content WHERE title >=/.test(query)) held += 1;
            if (!query.includes('from "content"')) return;
            reads += 1;
            if (query.includes('order by')) ordered += 1;
            // Neither the ids an index gave, nor the index itself.
            if (!/"content"."id" IN \\(SELECT (value FROM json_each|rowid AS id FROM content_title_fts|id FROM content )/.test(query)) everyTitle += 1;
        };
        const db = drizzle(sqlite, { schema, logger: { logQuery } });
        db.insert(schema.playlists).values([{ id: 'synthetic-x', name: 'Synthetic Source', type: 'xtream' }]).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'synthetic-x', xtreamId: 101, name: 'VOD | Films', type: 'movies' },
        ]).run();
        // More accented titles than the 200 candidates, stored first.
        db.insert(schema.content).values(Array.from({ length: 240 }, (_, at) => (
            { id: 100 + at, categoryId: 1, xtreamId: 100 + at, title: 'Joyeux Noël ' + at, type: 'movie', added: String(1700000100 + at) }
        ))).run();
        db.insert(schema.content).values([
            { id: 1000, categoryId: 1, xtreamId: 1000, title: 'The Noel Diary', type: 'movie', added: '1700001000' },
            { id: 1001, categoryId: 1, xtreamId: 1001, title: 'Joyeux Noel', type: 'movie', added: '1700001001' },
            { id: 1002, categoryId: 1, xtreamId: 1002, title: 'Noelle', type: 'movie', added: '1700001002' },
            { id: 90, categoryId: 1, xtreamId: 90, title: 'Mon Diàry', type: 'movie', added: '1700000090' },
            { id: 1003, categoryId: 1, xtreamId: 1003, title: 'Best of A&E Stories', type: 'movie', added: '1700001003' },
            { id: 1004, categoryId: 1, xtreamId: 1004, title: 'Le Cœur des hommes', type: 'movie', added: '1700001004' },
            { id: 1005, categoryId: 1, xtreamId: 1005, title: 'KBS 서울', type: 'movie', added: '1700001005' },
            { id: 1006, categoryId: 1, xtreamId: 1006, title: "FR - L'Homme de Rio", type: 'movie', added: '1700001006' },
            { id: 1007, categoryId: 1, xtreamId: 1007, title: 'FR - L’Hôtel du Nord', type: 'movie', added: '1700001007' },
            { id: 1008, categoryId: 1, xtreamId: 1008, title: 'La Noéuse', type: 'movie', added: '1700001008' },
            { id: 1009, categoryId: 1, xtreamId: 1009, title: 'FR - La Rose', type: 'movie', added: '1700001009' },
            { id: 1010, categoryId: 1, xtreamId: 1010, title: 'LAT - Rosa', type: 'movie', added: '1700001010' },
            { id: 1011, categoryId: 1, xtreamId: 1011, title: 'FR - Jo', type: 'movie', added: '1700001011' },
            { id: 9000, categoryId: 1, xtreamId: 9000, title: 'FR - FRANCE 2', type: 'movie', added: '1700009000' },
            { id: 9001, categoryId: 1, xtreamId: 9001, title: 'France 24', type: 'movie', added: '1700009001' },
            { id: 9002, categoryId: 1, xtreamId: 9002, title: '|4K| RELAX', type: 'movie', added: '1700009002' },
        ]).run();
        const search = async (term) =>
            (await content.searchContent(db, 'synthetic-x', term, ['movie'])).map((row) => row.title ?? row.name);
        const off = { noel: await search('noel'), accented: await search('Noël'), two: await search('joyeux noel') };
        filter.setFrenchContentOnlyFilter(true);
        const on = await search('noel');
        filter.setFrenchContentOnlyFilter(false);
        const counted = async (term) => {
            reads = ordered = everyTitle = held = 0;
            const titles = await search(term);
            return { titles, reads, ordered, everyTitle, held };
        };
        const precise = await counted('diary');
        const many = await counted('noel');
        const joined = await counted('a&e stories');
        const twoLetters = await counted('kbs 서울');
        // Joined words, and terms without a word of 3 letters.
        const short = {};
        for (const term of ["l'homme", "l'ho", 'la ro', 'la œu']) short[term] = await counted(term);
        // A word of more titles than the index pass reads (2 500).
        sqlite.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2501) INSERT INTO content (id, category_id, xtream_id, title, type, added) SELECT 5000 + i, 1, 5000 + i, 'FR - Crowded ' || i, 'movie', '1700005000' FROM n");
        const crowded = await counted('crowded');
        const nothing = await counted('crowded diary');
        // Two letters: a whole word stored after 200 longer ones, and a label more titles have than are read.
        const jo = await counted('jo');
        longest = 0;
        const fr = await counted('fr');
        const frLongest = longest;
        const picture = await search('4k');
        const alone = await counted("l'");
        // More titles than are gathered (10 000), unless only the French ones are shown.
        sqlite.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10001) INSERT INTO content (id, category_id, xtream_id, title, type, added) SELECT 20000 + i, 1, 20000 + i, 'FR - Packed ' || i, 'movie', '1700020000' FROM n");
        const packed = await counted('packed');
        filter.setFrenchContentOnlyFilter(true);
        const packedFrench = await counted('packed');
        filter.setFrenchContentOnlyFilter(false);
        // The index as an open that could not rebuild it leaves it: the plain table, empty.
        sqlite.exec("DROP TABLE content_title_fts; CREATE VIRTUAL TABLE content_title_fts USING fts5(title, content='content_title_folded', content_rowid='id', tokenize='trigram')");
        const unbuilt = await search('diary');
        // As an open that could not fold the letters leaves it: full, the accents folded, but reading the raw titles …
        const rebuiltOn = (source) => sqlite.exec("DROP TABLE content_title_fts; CREATE VIRTUAL TABLE content_title_fts USING fts5(title, content='" + source + "', content_rowid='id', tokenize='trigram remove_diacritics 1'); INSERT INTO content_title_fts(content_title_fts) VALUES ('rebuild')");
        rebuiltOn('content');
        const rawLetters = await search('cœur des hommes');
        // … or reading a view whose table of letters did not have « œ » yet.
        sqlite.exec("DROP VIEW content_title_folded; CREATE VIEW content_title_folded AS SELECT id, replace(title, 'ł', 'l') AS title FROM content");
        rebuiltOn('content_title_folded');
        const olderLetters = await search('cœur des hommes');
        console.log(JSON.stringify({ off, on, precise, many, joined, twoLetters, short, crowded, nothing, jo, fr, frLongest, picture, alone, packed, packedFrench, unbuilt, rawLetters, olderLetters }));
        sqlite.close();
    `;
    const {
        off,
        on,
        precise,
        many,
        joined,
        twoLetters,
        short,
        crowded,
        nothing,
        jo,
        fr,
        frLongest,
        picture,
        alone,
        packed,
        packedFrench,
        unbuilt,
        rawLetters,
        olderLetters,
    } = JSON.parse(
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
    const asTyped = ['Joyeux Noel', 'Noelle', 'The Noel Diary'];
    const accentedOnly = (titles: string[]) =>
        titles.every((title) => /^Joyeux Noël \d+$/.test(title));

    for (const titles of [off.noel, on]) {
        // The 50 places: the three written as typed first, then the others.
        expect(titles).toHaveLength(50);
        expect([...titles.slice(0, 3)].sort()).toEqual(asTyped);
        expect(accentedOnly(titles.slice(3))).toBe(true);
        expect(new Set(titles).size).toBe(titles.length);
    }
    // Two words: the typed one first too.
    expect(off.two[0]).toBe('Joyeux Noel');
    expect(accentedOnly(off.two.slice(1))).toBe(true);
    // Typed with its accent, its LIKE reaches both spellings, as before.
    expect(off.accented).toHaveLength(50);
    expect(new Set(off.accented).size).toBe(50);
    // 5-RECHERCHE-FILTRES-F3 (22 Dec 2026): one query, through the index,
    // instead of a read of every title and then the index — with the title
    // written as typed still first, though it is stored last.
    const once = { reads: 1, ordered: 1, everyTitle: 0, held: 1 };
    expect(precise).toEqual({
        titles: ['The Noel Diary', 'Mon Diàry'],
        ...once,
    });
    // Even when the index gives more titles than one answer holds.
    expect(many).toEqual({ titles: off.noel, ...once });
    // A joined word (« a&e ») is asked intact too, among the titles that hold
    // the other word …
    expect(joined).toEqual({ titles: ['Best of A&E Stories'], ...once });
    // … as is « 서울 », two letters or six once decomposed: the index is asked
    // for the six only.
    expect(twoLetters).toEqual({ titles: ['KBS 서울'], ...once });
    // 23 Dec 2026: « l'homme » by its own word of 3 letters; without any, the
    // titles that start with the first word, and those that hold it after a
    // label, intact or with the other apostrophe.
    const sorted = ({ titles, ...reading }: typeof joined) => ({
        titles: [...titles].sort(),
        ...reading,
    });
    expect(sorted(short["l'homme"])).toEqual({
        titles: ["FR - L'Homme de Rio", 'Le Cœur des hommes'],
        ...once,
    });
    expect(sorted(short["l'ho"])).toEqual({
        titles: [
            "FR - L'Homme de Rio",
            'FR - L’Hôtel du Nord',
            'Le Cœur des hommes',
        ],
        ...once,
    });
    expect(sorted(short['la ro'])).toEqual({
        titles: ['FR - La Rose', 'LAT - Rosa'],
        ...once,
    });
    expect(short['la œu']).toEqual({ titles: ['La Noéuse'], ...once });
    // Too many titles to read them all: the typed pass, over those the index
    // gives, which stops at its places. No title in the index: none is read.
    // The index is read once for them (24 Dec 2026), not three times: looked
    // at, counted, then read again by the pass.
    expect(crowded).toMatchObject({
        reads: 1,
        ordered: 0,
        everyTitle: 0,
        held: 1,
    });
    expect(crowded.titles).toHaveLength(50);
    expect(nothing).toEqual({
        titles: [],
        reads: 0,
        ordered: 0,
        everyTitle: 0,
        held: 1,
    });
    // Idea 117: two letters find the names that start with them, the very
    // word first, and never by the label the cards do not show.
    // Two reads: the titles, then the whole rows of the places alone.
    const ranked = { ...once, reads: 2 };
    expect(jo).toMatchObject(ranked);
    expect(jo.titles).toHaveLength(50);
    expect(jo.titles[0]).toBe('FR - Jo');
    expect(fr).toEqual({ titles: ['FR - FRANCE 2', 'France 24'], ...ranked });
    // … whose 2 501 titles are not even read.
    expect(frLongest).toBe(2);
    expect(picture).toEqual(['|4K| RELAX']);
    // One letter, on the way to « l'homme »: nothing is read.
    expect(alone).toEqual({
        titles: [],
        reads: 0,
        ordered: 0,
        everyTitle: 0,
        held: 0,
    });
    // 24 Dec 2026: 10 001 titles cost more to gather than every title to read …
    expect(packed).toMatchObject({ everyTitle: 1, held: 1 });
    expect(packed.titles).toHaveLength(50);
    // … except when only the French ones are shown.
    expect(packedFrench).toMatchObject({ everyTitle: 0, held: 1 });
    expect(packedFrench.titles).toHaveLength(50);
    // An index that is not whole is not trusted: every title is read.
    expect(unbuilt).toEqual(['The Noel Diary']);
    expect(rawLetters).toEqual(['Le Cœur des hommes']);
    expect(olderLetters).toEqual(['Le Cœur des hommes']);
});

// 3R-RECHERCHE-PC-OE-I-SANS-POINT-F5 (window 5, 12 Dec 2026; Hugo, 9 Dec:
// « si je mets pas d'accent … il ne trouve pas »): the letters no accent
// comes off — 3 989 of a real catalogue's 154 200 titles hold one. The index
// reads the titles folded, the search folds its words: each spelling finds
// the title, through the app's own search.
it('finds « Cœur », « Białystok », « weiße » or « ᴿᴬᵂ » typed either way, on SQLite', () => {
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
        db.insert(schema.content).values([
            ['Le Cœur des hommes', 1], ['UEFA | Białystok vs Lillestrøm', 2], ['Mia und der weiße Löwe', 3],
            ["FR - L'ÉQUIPE LIVE FOOT ᴿᴬᵂ", 4], ['PL - Łowcy skarbów', 5], ['Kafalar Karışık', 6], ['Coeur de pirate', 7],
        ].map(([title, id]) => ({ id, categoryId: 1, xtreamId: id, title, type: 'movie', added: String(1700000000 + id) }))).run();
        const search = async (term) =>
            (await content.searchContent(db, 'synthetic-x', term, ['movie'])).map((row) => row.title ?? row.name).sort();
        const found = {};
        for (const term of ['coeur', 'cœur', 'CŒUR', 'coeur des hommes', 'bialystok', 'Białystok', 'lillestrom',
            'weisse', 'weiße', 'raw', 'equipe live foot raw', 'lowcy', 'karisik', 'ışık']) {
            found[term] = await search(term);
        }
        console.log(JSON.stringify(found));
        sqlite.close();
    `;
    const found = JSON.parse(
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
    const hearts = ['Coeur de pirate', 'Le Cœur des hommes'];

    expect(found).toEqual({
        coeur: hearts,
        cœur: hearts,
        CŒUR: hearts,
        'coeur des hommes': ['Le Cœur des hommes'],
        bialystok: ['UEFA | Białystok vs Lillestrøm'],
        Białystok: ['UEFA | Białystok vs Lillestrøm'],
        lillestrom: ['UEFA | Białystok vs Lillestrøm'],
        weisse: ['Mia und der weiße Löwe'],
        weiße: ['Mia und der weiße Löwe'],
        raw: ["FR - L'ÉQUIPE LIVE FOOT ᴿᴬᵂ"],
        'equipe live foot raw': ["FR - L'ÉQUIPE LIVE FOOT ᴿᴬᵂ"],
        lowcy: ['PL - Łowcy skarbów'],
        karisik: ['Kafalar Karışık'],
        ışık: ['Kafalar Karışık'],
    });
});
