/**
 * Runs the search helpers' output through a real SQLite instance with the
 * same trigram FTS tokenizer the content index uses, so the case-folding
 * contract is checked against SQLite's own LIKE/GLOB/MATCH semantics rather
 * than against a string assertion (issue #609). Each SQL arm of the account's
 * search is reproduced from the same pattern builders the operation consumes;
 * the AND/OR composition mirrors `buildContentTitleSearchConditions` in
 * `content.operations.ts`. (The search across every account, with its
 * title-index, FTS and M3U payload arms, left the app: R3, C215 a.)
 */
import Database from 'better-sqlite3';
import {
    buildCompoundLikePatterns,
    buildContentTitleFtsTokenMatchQuery,
    buildLabelledTitleFtsMatchQuery,
    buildLabelledTitleLikePatterns,
    buildLikePatterns,
    getSearchWordPlans,
    getSqlSearchTokenGroups,
    isShortSearchTokenGroup,
    scoreSearchTextMatch,
} from './content-search.util';

const TITLES = [
    'İnşaat Kanalı',
    'inşaat dünyası',
    'İşte Benim Stilim',
    'Ünlü Şef',
    'Çanakkale',
    'Şan Ve Şeref',
    'Первый канал HD',
    'ПЕРВЫЙ КАНАЛ',
    'Ёжик ТВ',
    'Йога для всех',
    'Матч ТВ',
    'Ελλάδα Σήμερα',
    'Amélie',
    'US: iş-tv',
    'FR - Up (2009)',
    'FR: M6 HD',
    'FR -Ma Loute (2016)',
    'FR - La Bataille de Gaulle (2026)',
    'Pop-Up Shop',
];

type Arm = 'fts' | 'like' | 'compound' | 'score';

function likeClauses(
    column: string,
    groups: string[][],
    build: (token: string, mode: 'contains' | 'prefix') => string[],
    buildLabelled: ((token: string) => string[]) | null = null,
    // null: the LIKE arm, with no FTS at all; a string (maybe ''): the FTS
    // arm, with the label match query of the short first word.
    labelledFtsMatch: string | null = null
): { where: string; params: string[] } {
    const clauses: string[] = [];
    const params: string[] = [];
    groups.forEach((tokens, index) => {
        const mode =
            index === 0 && isShortSearchTokenGroup(tokens)
                ? 'prefix'
                : 'contains';
        const patterns = tokens.flatMap((token) => [
            ...build(token, mode),
            ...(mode === 'prefix' && buildLabelled ? buildLabelled(token) : []),
        ]);
        const arms = patterns.map(() => `${column} LIKE ? ESCAPE '\\'`);
        params.push(...patterns);
        // The FTS arms: `content.id IN (SELECT rowid FROM content_title_fts
        // WHERE … MATCH …)` on the short first word behind a label, and on
        // each word of 3 letters or more (accents folded).
        const ftsMatch =
            mode === 'prefix'
                ? labelledFtsMatch
                : labelledFtsMatch !== null
                  ? buildContentTitleFtsTokenMatchQuery(tokens)
                  : '';
        if (ftsMatch) {
            arms.push('c.rowid IN (SELECT rowid FROM f WHERE f MATCH ?)');
            params.push(ftsMatch);
        }
        clauses.push(`(${arms.join(' OR ')})`);
    });
    return { where: clauses.join(' AND '), params };
}

describe('content-search.util against SQLite', () => {
    let db: Database.Database;

    beforeAll(() => {
        db = new Database(':memory:');
        db.exec(`
            CREATE TABLE c(title TEXT);
            CREATE VIRTUAL TABLE f USING fts5(
                title, content='c', content_rowid='rowid',
                tokenize='trigram remove_diacritics 1'
            );
        `);
        const insert = db.prepare('INSERT INTO c(title) VALUES (?)');
        for (const title of TITLES) {
            insert.run(title);
        }
        db.exec(`INSERT INTO f(f) VALUES ('rebuild')`);
    });

    afterAll(() => {
        db.close();
    });

    function titles(sql: string, params: string[]): string[] {
        return db
            .prepare(sql)
            .all(...params)
            .map((row) => (row as { title: string }).title)
            .sort();
    }

    function run(query: string): Partial<Record<Arm, string[]>> {
        const out: Partial<Record<Arm, string[]>> = {};
        const groups = getSqlSearchTokenGroups(query);

        // A plain short first word is also looked up right after a language
        // label, and each longer word without its accents: through the
        // trigram FTS where the table can be read (`arm: 'fts'`)…
        const labelledMatch = buildLabelledTitleFtsMatchQuery(query);
        const fts = likeClauses(
            'c.title',
            groups,
            buildLikePatterns,
            null,
            labelledMatch
        );
        out.fts = titles(
            `SELECT c.title FROM c WHERE ${fts.where}`,
            fts.params
        );

        // …or as LIKE patterns where it cannot (`arm: 'like'`), the label
        // spellings included.
        const like = likeClauses(
            'title',
            groups,
            buildLikePatterns,
            labelledMatch ? buildLabelledTitleLikePatterns : null
        );
        out.like = titles(
            `SELECT title FROM c WHERE ${like.where}`,
            like.params
        );

        // The compound arm of the prefix path: a punctuation-joined word is
        // looked up as an intact substring, because the prefix index only
        // sees titles starting with the short first token (issue #1161).
        const compoundWords = getSearchWordPlans(query).flatMap((plan) =>
            plan.compound ? [plan.compound] : []
        );
        if (compoundWords.length > 0) {
            const patterns = compoundWords.flatMap((word) =>
                buildCompoundLikePatterns(word)
            );
            out.compound = titles(
                `SELECT title FROM c WHERE ${patterns
                    .map(() => `title LIKE ? ESCAPE '\\'`)
                    .join(' OR ')}`,
                patterns
            );
        }

        out.score = TITLES.filter(
            (title) => scoreSearchTextMatch(title, query) !== null
        ).sort();
        return out;
    }

    it.each([
        ['İnş', 'inş', ['İnşaat Kanalı', 'inşaat dünyası']],
        // "US: iş-tv" starts with "iş" once its "US: " label is read as a
        // label (window 5, 22 Nov 2026): leaving it out was the very defect
        // of a short first word behind a language label.
        ['İş', 'iş', ['İşte Benim Stilim', 'US: iş-tv']],
        ['Ünl', 'ünl', ['Ünlü Şef']],
        ['Çan', 'çan', ['Çanakkale']],
        ['Şan', 'şan', ['Şan Ve Şeref']],
    ])(
        'finds the same Turkish titles for %s and %s in every SQL arm',
        (upper, lower, expected) => {
            const upperResult = run(upper);
            const lowerResult = run(lower);

            expect(lowerResult).toEqual(upperResult);
            for (const arm of Object.keys(lowerResult) as Arm[]) {
                expect(lowerResult[arm]).toEqual([...expected].sort());
            }
        }
    );

    // "işt" is also the start of "iş-tv" read without its hyphen ("iştv"),
    // as "spiderman" finds "Spider-Man" (3R-RECHERCHE-SANS-ACCENTS-F5, window
    // 5, 12 Dec 2026): the ranking keeps it, and the folded pass finds it
    // (content-search-glued.sqlite.spec.ts); the typed arms reproduced here
    // read the word as typed and do not. Both cases still find the same.
    it('finds the same Turkish titles for İşt and işt, the ranking also iş-tv read glued', () => {
        const upperResult = run('İşt');
        const lowerResult = run('işt');

        expect(lowerResult).toEqual(upperResult);
        expect(lowerResult).toEqual({
            fts: ['İşte Benim Stilim'],
            like: ['İşte Benim Stilim'],
            score: ['US: iş-tv', 'İşte Benim Stilim'],
        });
    });

    it.each([
        ['Первый', 'первый', ['Первый канал HD', 'ПЕРВЫЙ КАНАЛ']],
        ['ПЕРВ', 'перв', ['Первый канал HD', 'ПЕРВЫЙ КАНАЛ']],
        ['Ёжик', 'ёжик', ['Ёжик ТВ']],
        ['Йога', 'йога', ['Йога для всех']],
        ['Ма', 'ма', ['Матч ТВ']],
        ['ΕΛΛ', 'ελλ', ['Ελλάδα Σήμερα']],
    ])(
        'keeps Cyrillic and Greek case pairs %s / %s equal and complete',
        (upper, lower, expected) => {
            const upperResult = run(upper);
            const lowerResult = run(lower);

            expect(lowerResult).toEqual(upperResult);
            for (const arm of Object.keys(lowerResult) as Arm[]) {
                expect(lowerResult[arm]).toEqual([...expected].sort());
            }
        }
    );

    it('reaches a lower-case compound title from the dotted capital İ spelling', () => {
        // "İş-TV" lower-cases to "i" + U+0307, which is not how the stored
        // "US: iş-tv" is spelled, and its short first token keeps the token
        // arm prefix-anchored — so the compound arm has to carry the
        // mark-free lower-case form.
        expect(run('İş-TV').compound).toEqual(['US: iş-tv']);
        expect(run('iş-tv').compound).toEqual(['US: iş-tv']);
        expect(run('İş-TV')).toEqual(run('iş-tv'));
    });

    it('matches a decomposed query against the precomposed stored title', () => {
        // The query normalizer composes first, so "Ame" + U+0301 + "lie"
        // produces the same tokens as the precomposed spelling.
        expect(run('Ame\u0301lie').like).toEqual(run('Amélie').like);
        expect(run('Ame\u0301lie').score).toEqual(['Amélie']);
    });

    it.each([
        ['Up', ['FR - Up (2009)']],
        ['up', ['FR - Up (2009)']],
        ['M6', ['FR: M6 HD']],
        ['Ma', ['FR -Ma Loute (2016)']],
        ['La Bataille de Gaulle', ['FR - La Bataille de Gaulle (2026)']],
        ['La B', ['FR - La Bataille de Gaulle (2026)']],
    ])(
        'finds %s right after a language label in every SQL arm (window 5, 22 Nov 2026)',
        (query, expected) => {
            const result = run(query);

            expect(result.score).toEqual(expected);
            for (const arm of Object.keys(result) as Arm[]) {
                expect(result[arm]).toEqual(expect.arrayContaining(expected));
            }
        }
    );

    it('keeps a short first word anchored to the start of the name', () => {
        // "Pop-Up Shop" reaches the SQL arms through "-up"; the scoring keeps
        // it out, because "up" starts neither the title nor a labelled name.
        expect(run('Up').like).toContain('Pop-Up Shop');
        expect(run('Up').score).toEqual(['FR - Up (2009)']);
    });

    it('finds an accented title from its spelling with or without accents (window 5, 30 Nov 2026)', () => {
        // LIKE folds only ASCII case: "amelie" never reaches "Amélie" there,
        // so the account's search finds it through the FTS arm, whose index
        // folds accents; the accented spelling still works on both arms.
        expect(run('Amélie').fts).toEqual(['Amélie']);
        expect(run('Amélie').like).toEqual(['Amélie']);
        expect(run('amelie').fts).toEqual(['Amélie']);
        expect(run('AMELIE').fts).toEqual(['Amélie']);
        expect(run('amelie').like).toEqual([]);
        expect(run('amelie').score).toEqual(['Amélie']);
    });

    it('keeps a word under 3 letters on its LIKE patterns, with no FTS arm', () => {
        expect(buildContentTitleFtsTokenMatchQuery(['de'])).toBe('');
        expect(buildContentTitleFtsTokenMatchQuery(['amélie', 'amelie'])).toBe(
            '("amélie" OR "amelie")'
        );
        expect(buildContentTitleFtsTokenMatchQuery(['and'])).toBe('"and"');
    });
});
